/**
 * 輕量 Web Audio API 程式合成音效引擎。
 * 操作聲即時合成，招牌歡呼使用預載的短音檔。
 */
type Cheer = 'cheer' | 'mage' | 'fae';
export class SoundEngine {
  private cheer: Cheer = 'cheer';
  private preview?: AudioBufferSourceNode;
  private previewId = 0;
  private readonly calls = new Map<Cheer | 'fall' | 'cast', Promise<AudioBuffer | null>>();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly lastPlayed = new Map<string, number>();
  /** 壓縮前提高約 6 dB，讓輕聲操作更清楚，重擊仍由壓縮器控制。 */
  private static readonly fullVolume = 1.7;
  private level: number = SoundEngine.fullVolume;

  private ready(ctx: AudioContext, key: string, gap: number): boolean {
    if (ctx.currentTime - (this.lastPlayed.get(key) ?? -Infinity) < gap) return false;
    this.lastPlayed.set(key, ctx.currentTime);
    return true;
  }

  constructor(private enabled = true) {}

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    this.applyVolume();
    return this.enabled;
  }

  setVolume(percent: number): void {
    this.level = SoundEngine.fullVolume * percent / 100;
    this.applyVolume();
  }

  private applyVolume(): void {
    if (this.masterGain && this.ctx) {
      const volume = this.masterGain.gain;
      volume.cancelScheduledValues(this.ctx.currentTime);
      volume.setTargetAtTime(this.enabled ? this.level : 0, this.ctx.currentTime, 0.008);
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      // 預留多個音效同時播放的空間，柔和壓低突出的峰值
      const gain = this.ctx.createGain();
      gain.gain.value = this.level;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      gain.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = gain;
      const context = this.ctx;
      const load = (url: URL) => fetch(url)
        .then(response => response.arrayBuffer())
        .then(bytes => context.decodeAudioData(bytes))
        .catch(() => null);
      this.calls.set('cheer', load(new URL('./hoo-chee.wav', import.meta.url)));
      this.calls.set('mage', load(new URL('./mage.wav', import.meta.url)));
      this.calls.set('fae', load(new URL('./fae.wav', import.meta.url)));
      this.calls.set('cast', load(new URL('./hey-shoo.wav', import.meta.url)));
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private out(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  setCheer(value: string | null, preview = false): Cheer {
    this.previewId++;
    this.preview?.stop();
    this.cheer = value === 'mage' || value === 'fae' ? value : 'cheer';
    if (preview) this.playCheer(false, true);
    return this.cheer;
  }

  /** 側塞短促俏皮，封頂稍微拉長，讓起音避開落地聲。 */
  playCheer(sealed: boolean, preview = false): void {
    const rate = this.cheer === 'cheer' ? (sealed ? 0.94 : 1.08) : 1;
    this.playCall(this.cheer, rate, sealed ? 0.39 : 0.31, sealed ? 0.09 : 0.045, preview);
  }

  playSpellCall(dark: boolean): void {
    this.playCall('cast', dark ? 0.96 : 1.09, 0.33, 0.015);
  }

  private playCall(key: Cheer | 'fall' | 'cast', rate: number, volume: number, delay: number, preview = false): void {
    const ctx = this.ensureContext();
    if (!ctx || (key === 'fall' && !this.ready(ctx, 'fallCall', 1.4))) return;
    const id = this.previewId;
    const start = ctx.currentTime + delay;
    void this.calls.get(key)?.then(buffer => {
      if (!buffer || !this.enabled || (preview ? id !== this.previewId : ctx.currentTime > start + 0.15)) return;
      const source = ctx.createBufferSource();
      if (preview) this.preview = source;
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(this.out(ctx));
      source.start(Math.max(start, ctx.currentTime));
    });
  }

  playMove(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'move', 0.09)) return;
    this.tone(ctx, 280, 210, 0.05, 'sine', 0.034);
  }

  playRotate(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'rotate', 0.07)) return;
    this.tone(ctx, 325, 405, 0.075, 'sine', 0.05);
  }

  /** 落地聲由低沉的磚身共鳴及短促的接觸聲組成。 */
  playLand(hard: boolean, softDrop = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const weight = hard ? 1 : softDrop ? 0.55 : 0.25;
    const pitch = 1 + (Math.random() - 0.5) * 0.08;
    this.tone(ctx, (165 - weight * 38) * pitch, 87, 0.12 + weight * 0.07, 'sine', 0.11 + weight * 0.09);
    this.tone(ctx, 302 * pitch, 215, 0.078, 'triangle', 0.047 + weight * 0.033);
    this.tone(ctx, 615 * pitch, 450, 0.04, 'sine', 0.018 + weight * 0.016);
  }

  /** 清脆自然的「噗通！」水花落水聲（入水泡泡回彈＋清脆水花噴濺＋尾韻小水珠） */
  playDrop(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'drop', 0.14)) return;
    const now = ctx.currentTime;
    const pitch = 0.93 + Math.random() * 0.14;

    // 1. 入水瞬間「噗」的低頻水窩下壓
    const dipOsc = ctx.createOscillator();
    const dipGain = ctx.createGain();
    dipOsc.type = 'sine';
    dipOsc.frequency.setValueAtTime(245 * pitch, now);
    dipOsc.frequency.exponentialRampToValueAtTime(138 * pitch, now + 0.048);
    dipGain.gain.setValueAtTime(0.0001, now);
    dipGain.gain.linearRampToValueAtTime(0.11, now + 0.008);
    dipGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    dipOsc.connect(dipGain);
    dipGain.connect(this.out(ctx));
    dipOsc.start(now);
    dipOsc.stop(now + 0.06);

    // 2. 水泡彈起「通！」（經典清脆落水音核心）
    const plopStart = now + 0.032;
    const plopOsc = ctx.createOscillator();
    const plopGain = ctx.createGain();
    plopOsc.type = 'sine';
    plopOsc.frequency.setValueAtTime(185 * pitch, plopStart);
    plopOsc.frequency.exponentialRampToValueAtTime(560 * pitch, plopStart + 0.095);
    plopGain.gain.setValueAtTime(0.0001, plopStart);
    plopGain.gain.linearRampToValueAtTime(0.125, plopStart + 0.012);
    plopGain.gain.exponentialRampToValueAtTime(0.0001, plopStart + 0.11);
    plopOsc.connect(plopGain);
    plopGain.connect(this.out(ctx));
    plopOsc.start(plopStart);
    plopOsc.stop(plopStart + 0.12);

    // 3. 清脆水花噴濺（帶通濾波白噪音）
    const splashDur = 0.2;
    const bufLen = Math.floor(ctx.sampleRate * splashDur);
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufLen, 1.8);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(1550 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(620 * pitch, now + splashDur);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.14, now + 0.014);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + splashDur);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.out(ctx));
    noise.start(now);

    // 4. 尾韻小水珠（輕巧點綴）
    const bubStart = now + 0.078;
    const bubOsc = ctx.createOscillator();
    const bubGain = ctx.createGain();
    bubOsc.type = 'sine';
    bubOsc.frequency.setValueAtTime(430 * pitch, bubStart);
    bubOsc.frequency.exponentialRampToValueAtTime(780 * pitch, bubStart + 0.06);
    bubGain.gain.setValueAtTime(0.0001, bubStart);
    bubGain.gain.linearRampToValueAtTime(0.048, bubStart + 0.008);
    bubGain.gain.exponentialRampToValueAtTime(0.0001, bubStart + 0.068);
    bubOsc.connect(bubGain);
    bubGain.connect(this.out(ctx));
    bubOsc.start(bubStart);
    bubOsc.stop(bubStart + 0.075);
  }

  playNewBest(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      gain.gain.setValueAtTime(0.0001, now + i * 0.06);
      gain.gain.linearRampToValueAtTime(0.06, now + i * 0.06 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.06 + 0.18);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.2);
    });
  }

  playHoldTick(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'tick', 0.36)) return;
    this.tone(ctx, 540, 505, 0.105, 'sine', 0.06);
  }

  playVictory(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.085;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.078, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  playGameOver(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'over', 0.85)) return;
    const now = ctx.currentTime;
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.11;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.055, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  playWindWarning(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 260, 420, 0.32, 'sine', 0.06);
  }

  playLightningWarning(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [0, 0.14].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(650, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.04, now + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.08);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(now + offset);
      osc.stop(now + offset + 0.09);
    });
  }

  playThunder(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const duration = 0.55;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 1.4);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(90, ctx.currentTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.out(ctx));
    noise.start();
  }

  playFogWarning(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 210, 165, 0.45, 'triangle', 0.07);
  }

  /** 魔法充能完成提示音 */
  playMagicReady(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.059, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  /** 施放白魔法（明亮豎琴感） */
  playLightSpell(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.33, 880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.12, t + 0.26);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.067, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  /** 施放黑魔法（低沉神祕） */
  playDarkSpellCast(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 320, 130, 0.3, 'triangle', 0.075);
  }

  /** 遭到對手黑魔法命中 */
  playDarkSpellHit(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [220, 155].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + 0.22);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  /** 鎖定旋轉時按下旋轉鍵的鈍響 */
  playRotateBlocked(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'rotate', 0.15)) return;
    this.tone(ctx, 140, 95, 0.09, 'sine', 0.045);
  }

  /** 連續安全放置里程碑提示音（依段位微微升調） */
  playStreakChime(tier: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'streak', 0.2)) return;
    const base = 523.25 * Math.pow(1.06, Math.min(6, Math.max(0, tier - 1)));
    const now = ctx.currentTime;
    [base, base * 1.25].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.055, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  /** 多人快捷表情泡泡輕巧啵聲 */
  playEmotePop(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.ready(ctx, 'emote', 0.18)) return;
    this.tone(ctx, 420, 680, 0.075, 'sine', 0.05);
  }

  /** 白魔法「岩石」落地重擊鎮壓音效 */
  playRockSlam(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 145, 68, 0.24, 'triangle', 0.085);
    this.tone(ctx, 94, 54, 0.33, 'sine', 0.085);
  }

  private tone(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.out(ctx));
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}
