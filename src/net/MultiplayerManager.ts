import {
  get,
  onChildAdded,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  runTransaction,
  set,
  update,
  type Unsubscribe,
} from 'firebase/database';
import { resolvePlatformChoice, RULES } from '../core/constants';
import { createRandomSeed } from '../core/rng';
import type { DarkSpellKind, HazardLevel, PlatformChoice, TowerSnapshot } from '../core/types';
import { db, ensureSignedIn } from './firebase';
import {
  encodeCompactSnapshot,
  type MultiplayerMode,
  type RoomData,
  type RoomPlayer,
  type SpellEvent,
} from './types';

const MAX_PLAYERS = 4;
const PUBLISH_INTERVAL_MS = 110;
const COUNTDOWN_MS = 3200;
export const DEFAULT_TARGET_TROPHIES = 10;

/** 錦標賽模式輪換順序（每 4 場一循環） */
const ROTATION_SCHEDULE: readonly { mode: MultiplayerMode; raceTargetMeters: number }[] = [
  { mode: 'race', raceTargetMeters: 15 },
  { mode: 'survival', raceTargetMeters: 15 },
  { mode: 'puzzle', raceTargetMeters: 15 },
  { mode: 'race', raceTargetMeters: 25 },
];

export interface MultiplayerCallbacks {
  onRoomUpdate: (room: RoomData | null) => void;
  onSpellReceived?: (event: SpellEvent) => void;
  onError: (message: string) => void;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function nextHost(room: RoomData): string | null {
  return Object.values(room.players ?? {})
    .filter(player => player.uid !== room.hostId)
    .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid))[0]?.uid ?? null;
}

/**
 * Firebase Realtime Database 多人房間管理器。
 * 負責建立／加入房間、伺服器時間校正、節流同步高塔快照、斷線自動移除與勝負判定。
 */
export class MultiplayerManager {
  private readonly callbacks: MultiplayerCallbacks;
  private uid: string | null = null;
  private nickname = '建築師';
  private currentCode: string | null = null;
  private currentRoom: RoomData | null = null;
  private roomUnsub: Unsubscribe | null = null;
  private spellsUnsub: Unsubscribe | null = null;
  private seenSpellIds = new Set<string>();
  private disconnectSuccessor: string | null = null;
  private serverTimeOffset = 0;
  private lastPublishAt = 0;
  private lastPublishedStatus: string | null = null;
  private lastPublishedLives = -1;
  private lastPublishedRacePhase: 'crown' | 'sealed' | null = null;
  /** 房主本地鎖，避免在非同步寫入完成前對同一回合重複頒獎 */
  private localAwardedRoundId = -1;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
    // 訂閱 Firebase 伺服器時間偏移，讓全房 3-2-1 倒數毫秒級同步
    const offsetRef = ref(db, '.info/serverTimeOffset');
    onValue(offsetRef, (snap) => {
      const val = snap.val();
      if (typeof val === 'number' && Number.isFinite(val)) {
        this.serverTimeOffset = val;
      }
    });
  }

  getUid(): string | null {
    return this.uid;
  }

  getNickname(): string {
    return this.nickname;
  }

  getCurrentRoom(): RoomData | null {
    return this.currentRoom;
  }

  isInRoom(): boolean {
    return this.currentCode !== null;
  }

  isHost(): boolean {
    return this.currentRoom !== null && this.uid !== null && this.currentRoom.hostId === this.uid;
  }

  /** 取得校正後的目前伺服器時間（毫秒） */
  getServerNow(): number {
    return Date.now() + this.serverTimeOffset;
  }

  async createRoom(
    nickname: string,
    mode: MultiplayerMode,
    raceTargetMeters: number,
    hazardLevel: HazardLevel = 'normal',
    rotateModes = true,
    targetTrophies = DEFAULT_TARGET_TROPHIES,
    platformType: PlatformChoice = 'normal',
    magicEnabled = true
  ): Promise<boolean> {
    try {
      const user = await ensureSignedIn();
      await this.leaveRoom();
      this.uid = user.uid;
      this.nickname = this.sanitizeName(nickname);

      // 嘗試產生尚未被占用的 4 碼房號
      let code = generateRoomCode();
      for (let i = 0; i < 6; i++) {
        const snap = await get(ref(db, `rooms/${code}`));
        if (!snap.exists()) break;
        code = generateRoomCode();
      }

      const player: RoomPlayer = {
        uid: user.uid,
        name: this.nickname,
        joinedAt: this.getServerNow(),
      };

      const room: RoomData = {
        code,
        hostId: user.uid,
        status: 'waiting',
        mode: rotateModes ? ROTATION_SCHEDULE[0].mode : mode,
        raceTargetMeters: rotateModes ? ROTATION_SCHEDULE[0].raceTargetMeters : raceTargetMeters,
        hazardLevel,
        platformType,
        magicEnabled,
        rotateModes,
        targetTrophies,
        seed: createRandomSeed(),
        startAt: 0,
        roundId: 0,
        awardedRoundId: 0,
        trophies: { [user.uid]: 0 },
        createdAt: this.getServerNow(),
        players: {
          [user.uid]: player,
        },
      };

      await set(ref(db, `rooms/${code}`), room);
      await this.attachToRoom(code);
      return true;
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '建立房間失敗'));
      return false;
    }
  }

  async joinRoom(rawCode: string, nickname: string): Promise<boolean> {
    const code = rawCode.trim().toUpperCase();
    if (code.length < 4) {
      this.callbacks.onError('請輸入 4 碼房號。');
      return false;
    }

    try {
      const user = await ensureSignedIn();
      await this.leaveRoom();
      this.uid = user.uid;
      this.nickname = this.sanitizeName(nickname);

      const roomSnap = await get(ref(db, `rooms/${code}`));
      if (!roomSnap.exists()) {
        this.callbacks.onError(`找不到房號「${code}」，請確認是否輸入正確。`);
        return false;
      }

      const room = roomSnap.val() as RoomData;
      const players = room.players ? Object.values(room.players) : [];
      if (!room.players?.[room.hostId]) {
        this.callbacks.onError('房主已離線，請確認新房號後再加入。');
        return false;
      }
      const alreadyIn = Boolean(room.players && room.players[user.uid]);

      if (!alreadyIn && players.length >= MAX_PLAYERS) {
        this.callbacks.onError(`房間「${code}」已滿（最多 ${MAX_PLAYERS} 人）。`);
        return false;
      }
      if (!alreadyIn && room.status === 'playing') {
        this.callbacks.onError(`房間「${code}」正在對戰中，請等本局結束後再加入。`);
        return false;
      }

      const player: RoomPlayer = {
        uid: user.uid,
        name: this.nickname,
        joinedAt: this.getServerNow(),
      };

      await set(ref(db, `rooms/${code}/players/${user.uid}`), player);
      await this.attachToRoom(code);
      return true;
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '加入房間失敗'));
      return false;
    }
  }

  async updateRoomConfig(
    mode: MultiplayerMode,
    raceTargetMeters: number,
    hazardLevel?: HazardLevel,
    rotateModes?: boolean,
    targetTrophies?: number,
    platformType?: PlatformChoice,
    magicEnabled?: boolean
  ): Promise<void> {
    if (!this.isHost() || !this.currentCode) return;
    if (this.currentRoom?.status !== 'waiting') return;
    try {
      const payload: Record<string, unknown> = {
        mode,
        raceTargetMeters,
      };
      if (hazardLevel !== undefined) payload.hazardLevel = hazardLevel;
      if (rotateModes !== undefined) payload.rotateModes = rotateModes;
      if (targetTrophies !== undefined) payload.targetTrophies = targetTrophies;
      if (platformType !== undefined) payload.platformType = platformType;
      if (magicEnabled !== undefined) payload.magicEnabled = magicEnabled;
      await update(ref(db, `rooms/${this.currentCode}`), payload);
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '更新房間模式失敗'));
    }
  }

  /**
   * 開始新的一回合。
   * @param resetTournament 若為 true 則將所有人的獎盃歸零，開啟全新錦標賽。
   */
  async startMatch(resetTournament = false): Promise<void> {
    if (!this.isHost() || !this.currentCode || !this.currentRoom) return;
    try {
      const room = this.currentRoom;
      const nextRoundId = (room.roundId || 0) + 1;
      const isFresh = resetTournament || Boolean(room.championId) || (room.roundId || 0) === 0;
      const rotate = room.rotateModes ?? true;

      let nextMode: MultiplayerMode = room.mode;
      let nextTarget = room.raceTargetMeters;
      if (rotate) {
        const slot = ROTATION_SCHEDULE[(nextRoundId - 1) % ROTATION_SCHEDULE.length];
        nextMode = slot.mode;
        nextTarget = slot.raceTargetMeters;
      }

      const nextTrophies: Record<string, number> = {};
      const playerIds = room.players ? Object.keys(room.players) : [];
      for (const id of playerIds) {
        nextTrophies[id] = isFresh ? 0 : room.trophies?.[id] ?? 0;
      }

      this.lastPublishAt = 0;
      this.lastPublishedStatus = null;
      this.lastPublishedLives = -1;
      this.lastPublishedRacePhase = null;

      const nextSeed = createRandomSeed();
      const nextPlatform = resolvePlatformChoice(
        room.platformType ?? 'normal',
        nextSeed,
        String(nextRoundId)
      );

      await update(ref(db, `rooms/${this.currentCode}`), {
        status: 'playing',
        mode: nextMode,
        raceTargetMeters: nextTarget,
        activePlatformType: nextPlatform,
        seed: nextSeed,
        startAt: this.getServerNow() + COUNTDOWN_MS,
        roundId: nextRoundId,
        raceHostResolves: nextMode === 'race' ? true : null,
        trophies: nextTrophies,
        winnerId: null,
        winnerName: null,
        lastAwarded: null,
        lastRoundOrder: null,
        championId: isFresh ? null : room.championId ?? null,
        championName: isFresh ? null : room.championName ?? null,
        snapshots: null,
        spells: null,
      });
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '開始對戰失敗'));
    }
  }

  async backToLobby(resetTournament = false): Promise<void> {
    if (!this.isHost() || !this.currentCode || !this.currentRoom) return;
    try {
      const room = this.currentRoom;
      const clearScores = resetTournament || Boolean(room.championId);
      const nextTrophies: Record<string, number> = {};
      const playerIds = room.players ? Object.keys(room.players) : [];
      for (const id of playerIds) {
        nextTrophies[id] = clearScores ? 0 : room.trophies?.[id] ?? 0;
      }

      await update(ref(db, `rooms/${this.currentCode}`), {
        status: 'waiting',
        startAt: 0,
        activePlatformType: null,
        trophies: nextTrophies,
        winnerId: null,
        winnerName: null,
        lastAwarded: null,
        lastRoundOrder: null,
        championId: null,
        championName: null,
        snapshots: null,
        spells: null,
      });
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '返回房間失敗'));
    }
  }

  /** 節流推送自己的高塔快照（重要狀態改變時會立即推送） */
  publishSnapshot(snapshot: TowerSnapshot, force = false): void {
    if (!this.currentCode || !this.uid) return;
    const room = this.currentRoom;
    if (room?.status !== 'playing') return;

    const now = performance.now();
    const statusChanged = snapshot.status !== this.lastPublishedStatus;
    const livesChanged = snapshot.lives !== this.lastPublishedLives;
    const racePhase = snapshot.raceHoldSeconds > 0 ? 'sealed' : snapshot.active?.crown ? 'crown' : null;
    const racePhaseChanged = racePhase !== this.lastPublishedRacePhase;

    if (!force && !statusChanged && !livesChanged && !racePhaseChanged && now - this.lastPublishAt < PUBLISH_INTERVAL_MS) {
      return;
    }

    this.lastPublishAt = now;
    this.lastPublishedStatus = snapshot.status;
    this.lastPublishedLives = snapshot.lives;
    this.lastPublishedRacePhase = racePhase;

    const compact = { ...encodeCompactSnapshot(snapshot), r: room.roundId, t: this.getServerNow() };
    void set(ref(db, `rooms/${this.currentCode}/snapshots/${this.uid}`), compact).catch(() => {
      // 忽略單次網路抖動錯誤
    });
  }

  /** 朝目前領先（且尚未淘汰）的對手施放黑魔法；無有效對手時回傳 null */
  sendDarkSpell(spell: DarkSpellKind): { targetUid: string; targetName: string } | null {
    if (!this.currentCode || !this.uid || !this.currentRoom) return null;
    const room = this.currentRoom;
    if (room.status !== 'playing' || room.mode === 'puzzle') return null;
    if (room.magicEnabled === false) return null;

    const players = room.players ? Object.values(room.players) : [];
    const snaps = room.snapshots || {};
    const opponents = players.filter((p) => {
      if (p.uid === this.uid) return false;
      const s = snaps[p.uid];
      return !s || s.st !== 2;
    });
    if (opponents.length === 0) return null;

    opponents.sort((a, b) => {
      const sa = snaps[a.uid];
      const sb = snaps[b.uid];
      if (room.mode === 'race') {
        const ra = sa?.rh ?? 0;
        const rb = sb?.rh ?? 0;
        if (ra !== rb) return rb - ra;
      }
      const ha = sa?.h ?? 0;
      const hb = sb?.h ?? 0;
      if (ha !== hb) return hb - ha;
      return (sb?.l ?? 0) - (sa?.l ?? 0);
    });

    const target = opponents[0];
    const event: SpellEvent = {
      from: this.uid,
      fromName: this.nickname,
      to: target.uid,
      spell,
      roundId: room.roundId || 0,
      t: this.getServerNow(),
    };
    const spellRef = push(ref(db, `rooms/${this.currentCode}/spells`));
    void set(spellRef, event).catch(() => {
      // 忽略單次網路抖動錯誤
    });
    return { targetUid: target.uid, targetName: target.name };
  }

  /** 新房間由房主依封頂快照結算。舊房間仍同步寫入勝負與快照。 */
  async claimVictory(snapshot: TowerSnapshot): Promise<void> {
    const { currentCode: code, currentRoom: room, uid, nickname } = this;
    if (!code || !uid || room?.status !== 'playing' || snapshot.mode !== 'race' || snapshot.status !== 'won') return;
    const compact = { ...encodeCompactSnapshot(snapshot), r: room.roundId, t: this.getServerNow() };
    try {
      if (room.winnerId || (room.raceHostResolves && room.players?.[room.hostId])) {
        await set(ref(db, `rooms/${code}/snapshots/${uid}`), compact);
      } else {
        await update(ref(db, `rooms/${code}`), {
          winnerId: uid,
          winnerName: nickname,
          [`snapshots/${uid}`]: compact,
        });
      }
    } catch (err) {
      const current = this.currentRoom;
      if (this.currentCode !== code || current?.roundId !== room.roundId || current.status !== 'playing') return;
      // 若另一名玩家已先獲勝，仍送出自己的完成快照。
      if (current.winnerId && current.winnerId !== uid) this.publishSnapshot(snapshot, true);
      else this.callbacks.onError(this.formatError(err, '同步競速結算失敗'));
    }
  }

  async leaveRoom(): Promise<void> {
    const code = this.currentCode;
    const uid = this.uid;
    const room = this.currentRoom;

    if (this.roomUnsub) {
      this.roomUnsub();
      this.roomUnsub = null;
    }
    if (this.spellsUnsub) {
      this.spellsUnsub();
      this.spellsUnsub = null;
    }
    this.seenSpellIds.clear();
    this.currentCode = null;
    this.currentRoom = null;
    this.lastPublishAt = 0;
    this.lastPublishedStatus = null;
    this.lastPublishedLives = -1;
    this.lastPublishedRacePhase = null;
    this.localAwardedRoundId = -1;

    if (code && uid) {
      try {
        const playerRef = ref(db, `rooms/${code}/players/${uid}`);
        const roomRef = ref(db, `rooms/${code}`);
        if (room?.hostId === uid) {
          // 交接時若有人同時進出，以最新名單重新選擇，避免誤刪房間。
          await runTransaction(roomRef, (current: RoomData | null) => {
            if (!current) return null;
            if (current.hostId !== uid) return;
            const successor = nextHost(current);
            if (!successor) return null;
            const players = { ...current.players };
            delete players[uid];
            return { ...current, players, hostId: successor };
          }, { applyLocally: false });
        } else {
          await remove(playerRef);
        }
        await onDisconnect(roomRef).cancel();
      } catch {
        // 忽略離開時的清理錯誤
      }
    }
  }

  private async attachToRoom(code: string): Promise<void> {
    if (!this.uid) return;
    this.currentCode = code;
    this.disconnectSuccessor = null;

    const playerRef = ref(db, `rooms/${code}/players/${this.uid}`);
    await onDisconnect(playerRef).remove();

    const roomRef = ref(db, `rooms/${code}`);
    this.roomUnsub = onValue(
      roomRef,
      (snap) => {
        if (!snap.exists() || !this.uid || !snap.child('players').hasChild(this.uid)) {
          this.currentRoom = null;
          this.currentCode = null;
          if (this.roomUnsub) {
            this.roomUnsub();
            this.roomUnsub = null;
          }
          if (this.spellsUnsub) {
            this.spellsUnsub();
            this.spellsUnsub = null;
          }
          this.seenSpellIds.clear();
          this.callbacks.onRoomUpdate(null);
          return;
        }
        const room = snap.val() as RoomData;
        // 過濾跨回合延遲送達的快照，保留未帶回合編號的舊版資料。
        for (const [id, snapshot] of Object.entries(room.snapshots ?? {})) {
          if (snapshot.r != null && snapshot.r !== room.roundId) delete room.snapshots?.[id];
        }
        this.currentRoom = room;
        if (this.isHost()) {
          const successor = nextHost(room);
          if (successor !== this.disconnectSuccessor) {
            this.disconnectSuccessor = successor;
            // 同一筆斷線操作移除房主並交接。
            const task = successor
              ? onDisconnect(roomRef).update({ [`players/${room.hostId}`]: null, hostId: successor })
              : onDisconnect(ref(db, `rooms/${code}/hostId`)).cancel();
            void task.catch(err => {
              if (this.currentCode !== code || this.disconnectSuccessor !== successor) return;
              this.disconnectSuccessor = null;
              this.callbacks.onError(this.formatError(err, '設定斷線交接失敗'));
            });
          }
        }
        this.checkHostRoundResolution(room);
        if (this.currentRoom === room) this.callbacks.onRoomUpdate(room);
      },
      (err) => {
        this.callbacks.onError(this.formatError(err, '房間連線中斷'));
      }
    );

    // 監聽房內黑魔法攻擊事件流
    const spellsRef = ref(db, `rooms/${code}/spells`);
    this.seenSpellIds.clear();
    this.spellsUnsub = onChildAdded(spellsRef, (snap) => {
      const id = snap.key;
      if (!id || this.seenSpellIds.has(id)) return;
      this.seenSpellIds.add(id);
      const event = snap.val() as SpellEvent | null;
      if (!event || !this.uid || !this.currentRoom) return;
      if (event.to !== this.uid) return;
      if (this.currentRoom.status !== 'playing') return;
      if (event.roundId !== (this.currentRoom.roundId || 0)) return;
      this.callbacks.onSpellReceived?.(event);
    });
  }

  /** 房主判定回合勝負，再一起寫入名次、獎盃與總冠軍。 */
  private checkHostRoundResolution(room: RoomData): void {
    if (!this.isHost() || room.status !== 'playing') return;

    const players = room.players ? Object.values(room.players) : [];
    if (players.length === 0) return;
    const snaps = room.snapshots || {};

    let winnerId = room.winnerId;
    let winnerName = room.winnerName;

    if (!winnerId && room.mode === 'race' && room.raceHostResolves) {
      const finishers = players.flatMap(player => {
        const snapshot = snaps[player.uid];
        return snapshot?.st === 1 && snapshot.r === room.roundId ? [{ player, time: snapshot.t }] : [];
      });
      finishers.sort((a, b) => a.time - b.time || a.player.uid.localeCompare(b.player.uid));
      if (finishers.length) {
        winnerId = finishers[0].player.uid;
        winnerName = finishers[0].player.name;
      }
    }

    // 生存與益智模式尚未分出勝負時，由房主判定。
    if (!winnerId && (room.mode === 'survival' || room.mode === 'puzzle')) {
      const lostIds = new Set<string>();
      const alive: RoomPlayer[] = [];
      for (const p of players) {
        const s = snaps[p.uid];
        if (s && s.st === 2) lostIds.add(p.uid);
        else alive.push(p);
      }

      if (room.mode === 'puzzle') {
        if (alive.length === 0) {
          let best = players[0];
          let bestScore = -1;
          for (const p of players) {
            const sc = snaps[p.uid]?.sc ?? 0;
            if (sc > bestScore) {
              bestScore = sc;
              best = p;
            }
          }
          winnerId = best.uid;
          winnerName = best.name;
        }
      } else {
        // 生存模式
        if (players.length >= 2 && alive.length === 1 && lostIds.size >= 1) {
          winnerId = alive[0].uid;
          winnerName = alive[0].name;
        } else if (alive.length === 0) {
          let best = players[0];
          let bestH = -1;
          for (const p of players) {
            const h = snaps[p.uid]?.bh ?? 0;
            if (h > bestH) {
              bestH = h;
              best = p;
            }
          }
          winnerId = best.uid;
          winnerName = best.name;
        }
      }
    }

    if (!winnerId) return;

    // 2. 尚未為本回合頒發獎盃時，計算名次並原子寫入獎盃與總冠軍
    if (room.awardedRoundId === room.roundId || this.localAwardedRoundId === room.roundId) {
      return;
    }
    this.localAwardedRoundId = room.roundId;

    const ranked = [...players].sort((a, b) => {
      if (a.uid === winnerId) return -1;
      if (b.uid === winnerId) return 1;
      const sa = snaps[a.uid];
      const sb = snaps[b.uid];
      if (room.mode === 'puzzle') {
        return (sb?.sc ?? 0) - (sa?.sc ?? 0);
      }
      if (room.mode === 'survival') {
        const la = sa?.st === 2 ? -1 : sa?.l ?? RULES.survivalLives;
        const lb = sb?.st === 2 ? -1 : sb?.l ?? RULES.survivalLives;
        if (la !== lb) return lb - la;
      }
      return (sb?.bh ?? sb?.h ?? 0) - (sa?.bh ?? sa?.h ?? 0);
    });

    const nextTrophies: Record<string, number> = { ...(room.trophies || {}) };
    const lastAwarded: Record<string, number> = {};
    const lastRoundOrder: string[] = [];

    ranked.forEach((p, idx) => {
      // 第一名 +3、第二名 +2、第三名 +1、第四名 +0
      const award = Math.max(0, 3 - idx);
      lastAwarded[p.uid] = award;
      lastRoundOrder.push(p.uid);
      nextTrophies[p.uid] = (nextTrophies[p.uid] ?? 0) + award;
    });

    const target = room.targetTrophies ?? DEFAULT_TARGET_TROPHIES;
    let championId: string | null = null;
    let championName: string | null = null;

    // 檢查是否有人達到目標獎盃數（同分以本回合名次較前者勝出）
    let bestTrophy = target - 1;
    for (const p of ranked) {
      const total = nextTrophies[p.uid] ?? 0;
      if (total >= target && total > bestTrophy) {
        bestTrophy = total;
        championId = p.uid;
        championName = p.name;
      }
    }

    const finalWinnerName =
      winnerName || players.find((p) => p.uid === winnerId)?.name || '玩家';

    void update(ref(db, `rooms/${room.code}`), {
      winnerId,
      winnerName: finalWinnerName,
      awardedRoundId: room.roundId,
      trophies: nextTrophies,
      lastAwarded,
      lastRoundOrder,
      championId,
      championName,
    }).catch(() => {
      this.localAwardedRoundId = -1;
    });
  }

  private sanitizeName(raw: string): string {
    const trimmed = raw.trim().slice(0, 12);
    if (trimmed.length > 0) return trimmed;
    return `建築師#${Math.floor(100 + Math.random() * 900)}`;
  }

  private formatError(err: unknown, fallback: string): string {
    if (err instanceof Error && err.message) {
      return `${fallback}：${err.message}`;
    }
    return fallback;
  }
}
