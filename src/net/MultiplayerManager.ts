import {
  get,
  onDisconnect,
  onValue,
  ref,
  remove,
  set,
  update,
  type Unsubscribe,
} from 'firebase/database';
import { createRandomSeed } from '../core/rng';
import type { HazardLevel, TowerSnapshot } from '../core/types';
import { db, ensureSignedIn } from './firebase';
import {
  encodeCompactSnapshot,
  type MultiplayerMode,
  type RoomData,
  type RoomPlayer,
} from './types';

const MAX_PLAYERS = 4;
const PUBLISH_INTERVAL_MS = 110;
const COUNTDOWN_MS = 3200;

export interface MultiplayerCallbacks {
  onRoomUpdate: (room: RoomData | null) => void;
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
  private serverTimeOffset = 0;
  private lastPublishAt = 0;
  private lastPublishedStatus: string | null = null;
  private lastPublishedLives = -1;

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
    hazardLevel: HazardLevel = 'normal'
  ): Promise<boolean> {
    try {
      const user = await ensureSignedIn();
      this.uid = user.uid;
      this.nickname = this.sanitizeName(nickname);

      await this.leaveRoom();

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
        mode,
        raceTargetMeters,
        hazardLevel,
        seed: createRandomSeed(),
        startAt: 0,
        roundId: 0,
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
      this.uid = user.uid;
      this.nickname = this.sanitizeName(nickname);

      await this.leaveRoom();

      const roomSnap = await get(ref(db, `rooms/${code}`));
      if (!roomSnap.exists()) {
        this.callbacks.onError(`找不到房號「${code}」，請確認是否輸入正確。`);
        return false;
      }

      const room = roomSnap.val() as RoomData;
      const players = room.players ? Object.values(room.players) : [];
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
    hazardLevel?: HazardLevel
  ): Promise<void> {
    if (!this.isHost() || !this.currentCode) return;
    if (this.currentRoom?.status !== 'waiting') return;
    try {
      const payload: { mode: MultiplayerMode; raceTargetMeters: number; hazardLevel?: HazardLevel } = {
        mode,
        raceTargetMeters,
      };
      if (hazardLevel) payload.hazardLevel = hazardLevel;
      await update(ref(db, `rooms/${this.currentCode}`), payload);
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '更新房間模式失敗'));
    }
  }

  async startMatch(): Promise<void> {
    if (!this.isHost() || !this.currentCode || !this.currentRoom) return;
    try {
      this.lastPublishAt = 0;
      this.lastPublishedStatus = null;
      this.lastPublishedLives = -1;

      await update(ref(db, `rooms/${this.currentCode}`), {
        status: 'playing',
        seed: createRandomSeed(),
        startAt: this.getServerNow() + COUNTDOWN_MS,
        roundId: (this.currentRoom.roundId || 0) + 1,
        winnerId: null,
        winnerName: null,
        snapshots: null,
      });
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '開始對戰失敗'));
    }
  }

  async backToLobby(): Promise<void> {
    if (!this.isHost() || !this.currentCode) return;
    try {
      await update(ref(db, `rooms/${this.currentCode}`), {
        status: 'waiting',
        startAt: 0,
        winnerId: null,
        winnerName: null,
        snapshots: null,
      });
    } catch (err) {
      this.callbacks.onError(this.formatError(err, '返回房間失敗'));
    }
  }

  /** 節流推送自己的高塔快照（重要狀態改變時會立即推送） */
  publishSnapshot(snapshot: TowerSnapshot, force = false): void {
    if (!this.currentCode || !this.uid) return;
    if (this.currentRoom?.status !== 'playing') return;

    const now = performance.now();
    const statusChanged = snapshot.status !== this.lastPublishedStatus;
    const livesChanged = snapshot.lives !== this.lastPublishedLives;

    if (!force && !statusChanged && !livesChanged && now - this.lastPublishAt < PUBLISH_INTERVAL_MS) {
      return;
    }

    this.lastPublishAt = now;
    this.lastPublishedStatus = snapshot.status;
    this.lastPublishedLives = snapshot.lives;

    const compact = encodeCompactSnapshot(snapshot);
    void set(ref(db, `rooms/${this.currentCode}/snapshots/${this.uid}`), compact).catch(() => {
      // 忽略單次網路抖動錯誤
    });
  }

  /** 宣告自己獲勝（安全規則會確保只有第一位寫入者生效） */
  async claimVictory(): Promise<void> {
    if (!this.currentCode || !this.uid || !this.currentRoom) return;
    if (this.currentRoom.winnerId) return;
    try {
      await set(ref(db, `rooms/${this.currentCode}/winnerId`), this.uid);
      await set(ref(db, `rooms/${this.currentCode}/winnerName`), this.nickname);
    } catch {
      // 若已被其他人搶先寫入則忽略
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
    this.currentCode = null;
    this.currentRoom = null;
    this.lastPublishAt = 0;
    this.lastPublishedStatus = null;
    this.lastPublishedLives = -1;

    if (code && uid) {
      try {
        const playerRef = ref(db, `rooms/${code}/players/${uid}`);
        await onDisconnect(playerRef).cancel();
        await remove(playerRef);

        // 若我是房主且房裡已無其他玩家，順手清理房間
        const remaining = room?.players
          ? Object.keys(room.players).filter((id) => id !== uid)
          : [];
        if (room?.hostId === uid && remaining.length === 0) {
          await remove(ref(db, `rooms/${code}`));
        }
      } catch {
        // 忽略離開時的清理錯誤
      }
    }
  }

  private async attachToRoom(code: string): Promise<void> {
    if (!this.uid) return;
    this.currentCode = code;

    const playerRef = ref(db, `rooms/${code}/players/${this.uid}`);
    await onDisconnect(playerRef).remove();

    const roomRef = ref(db, `rooms/${code}`);
    this.roomUnsub = onValue(
      roomRef,
      (snap) => {
        if (!snap.exists()) {
          this.currentRoom = null;
          this.currentCode = null;
          if (this.roomUnsub) {
            this.roomUnsub();
            this.roomUnsub = null;
          }
          this.callbacks.onRoomUpdate(null);
          return;
        }
        const room = snap.val() as RoomData;
        this.currentRoom = room;
        this.checkHostSurvivalWinner(room);
        this.callbacks.onRoomUpdate(room);
      },
      (err) => {
        this.callbacks.onError(this.formatError(err, '房間連線中斷'));
      }
    );
  }

  /** 生存／益智模式由房主負責檢查勝負並寫入冠軍 */
  private checkHostSurvivalWinner(room: RoomData): void {
    if (!this.isHost() || room.status !== 'playing') return;
    if (room.mode !== 'survival' && room.mode !== 'puzzle') return;
    if (room.winnerId) return;

    const players = room.players ? Object.values(room.players) : [];
    if (players.length === 0) return;

    const snaps = room.snapshots || {};
    const lostIds = new Set<string>();
    const alive: RoomPlayer[] = [];

    for (const p of players) {
      const s = snaps[p.uid];
      if (s && s.st === 2) lostIds.add(p.uid);
      else alive.push(p);
    }

    if (room.mode === 'puzzle') {
      // 益智模式：等全房所有玩家都鎖定結束後，比誰安全放入最多方塊
      if (alive.length > 0) return;
      let bestPlayer = players[0];
      let bestScore = -1;
      for (const p of players) {
        const sc = snaps[p.uid]?.sc ?? 0;
        if (sc > bestScore) {
          bestScore = sc;
          bestPlayer = p;
        }
      }
      void update(ref(db, `rooms/${room.code}`), {
        winnerId: bestPlayer.uid,
        winnerName: bestPlayer.name,
      });
      return;
    }

    // 生存模式：多人對戰時只剩 1 位生還者
    if (players.length >= 2 && alive.length === 1 && lostIds.size >= 1) {
      const winner = alive[0];
      void update(ref(db, `rooms/${room.code}`), {
        winnerId: winner.uid,
        winnerName: winner.name,
      });
      return;
    }

    // 全員都淘汰（含單人開房測試）：取最高高度者
    if (alive.length === 0) {
      let bestPlayer = players[0];
      let bestH = -1;
      for (const p of players) {
        const h = snaps[p.uid]?.bh ?? 0;
        if (h > bestH) {
          bestH = h;
          bestPlayer = p;
        }
      }
      void update(ref(db, `rooms/${room.code}`), {
        winnerId: bestPlayer.uid,
        winnerName: bestPlayer.name,
      });
    }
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
