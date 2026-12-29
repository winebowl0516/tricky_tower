import { onValue, ref, runTransaction } from 'firebase/database';
import { auth, db } from './firebase';
import { difference, newProfile, replay, type Change, type Entry, type Profile } from './profile';
import { useCareer } from '../career';

function decode(value: unknown): Profile {
  if (value == null) return newProfile();
  const data = JSON.parse(String(value));
  if (!data.stats?.solo || !data.stats.rounds || !data.stats.wins || !Array.isArray(data.stats.recent)
    || !data.records?.raceBestSeconds || !data.applied || !data.imported) throw Error('存檔格式錯誤');
  return { ...newProfile(), ...data };
}

export class CloudSave {
  private readonly path;
  private readonly key;
  private device = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  private pending: Entry[] = [];
  private base = newProfile();
  profile = newProfile();
  private stops: (() => void)[] = [];
  private busy = false;
  private connected = false;
  private loaded = false;
  private closed = false;
  private failed = false;
  private cached = true;
  private timer?: number;

  constructor(private uid: string, private refresh: () => void) {
    this.key = 'tower_profile_v1_' + uid;
    this.path = ref(db, 'playerProfiles/' + uid);
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) {
        const cache = JSON.parse(raw);
        this.device = cache.device;
        this.base = decode(JSON.stringify(cache.base));
        this.pending = cache.pending;
        this.profile = replay(this.base, this.device, this.pending);
      }
    } catch { this.cached = false; }
    useCareer({
      read: () => this.profile.stats,
      save: stats => this.add({ stats: difference(this.profile.stats, stats) }),
    });
  }

  get status(): string {
    if (this.failed) return '同步失敗，重新連線時再試';
    if (!this.connected) return this.cached ? '等待連線 · 使用本機快取' : '離線 · 關閉頁面前請先連線';
    if (!this.loaded || this.pending.length) return '正在同步 Google 帳號…';
    return '已同步 Google 帳號';
  }

  get canImport(): boolean { return !this.profile.imported[this.device]; }

  start(): void {
    this.persist();
    this.stops.push(onValue(ref(db, '.info/connected'), snap => {
      this.connected = snap.val() === true;
      if (this.connected) this.flush();
      this.refresh();
    }));
    this.stops.push(onValue(this.path, snap => {
      if (this.closed) return;
      try {
        this.accept(decode(snap.val()));
        this.loaded = true;
        this.flush();
      } catch { this.failed = true; }
      this.refresh();
    }, () => { this.failed = true; if (!this.closed) this.refresh(); }));
  }

  stop(): void {
    this.closed = true;
    this.stops.forEach(stop => stop());
    clearTimeout(this.timer);
    useCareer(null);
  }

  private persist(): void {
    try {
      localStorage.setItem(this.key, JSON.stringify({ device: this.device, base: this.base, pending: this.pending }));
      this.cached = true;
    } catch { this.cached = false; }
  }

  // 讀回同瀏覽器其他分頁尚未送出的變更，避免共用裝置序號時覆蓋進度。
  private readPending(): void {
    if (!this.cached) return;
    try {
      const cache = JSON.parse(localStorage.getItem(this.key) ?? 'null');
      if (!cache || cache.device !== this.device) return;
      const latest = cache.pending.at(-1)?.seq ?? cache.base.applied[this.device] ?? 0;
      if (latest <= (this.profile.applied[this.device] ?? 0)) return;
      this.base = decode(JSON.stringify(cache.base));
      this.pending = cache.pending;
      this.profile = replay(this.base, this.device, this.pending);
    } catch { this.cached = false; }
  }

  private accept(base: Profile): void {
    this.readPending();
    const ack = base.applied[this.device] ?? 0;
    if (ack < (this.base.applied[this.device] ?? 0)) return;
    this.base = base;
    this.pending = this.pending.filter(entry => entry.seq > ack);
    this.profile = replay(base, this.device, this.pending);
    this.failed = false;
    this.persist();
  }

  importGuest(change: Change): void {
    if (this.canImport) this.add({ ...change, importId: this.device });
  }

  add(change: Change): void {
    this.readPending();
    const seq = (this.profile.applied[this.device] ?? 0) + 1;
    const entry = { seq, change: structuredClone(change) };
    this.pending.push(entry);
    this.profile = replay(this.profile, this.device, [entry]);
    this.persist();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), 350);
  }

  private flush(): void {
    if (this.closed || this.busy || !this.connected || !this.loaded || !this.pending.length ||
        auth.currentUser?.uid !== this.uid) return;
    this.busy = true;
    const batch = this.pending.slice();
    // 交易重試與離線重送都以裝置序號去重，避免重複累加勝場。
    void runTransaction(this.path, value => {
      if (this.closed || auth.currentUser?.uid !== this.uid) return;
      return JSON.stringify(replay(decode(value), this.device, batch));
    }, { applyLocally: false }).then(result => {
      if (!this.closed && result.committed) this.accept(decode(result.snapshot.val()));
    }).catch(() => { this.failed = true; }).finally(() => {
      this.busy = false;
      if (this.closed) return;
      this.refresh();
      if (this.failed) this.timer = window.setTimeout(() => this.flush(), 15000);
      else this.flush();
    });
  }
}
