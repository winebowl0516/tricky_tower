/**
 * 輕量 Web Audio API 程式合成音效引擎。
 * 無需額外下載音檔，適合純靜態部署於 GitHub Pages。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private lastVoiceIndex = -1;

  constructor(private enabled = true) {}

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.masterGain) this.masterGain.gain.value = this.enabled ? 1.65 : 0;
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      // 主音量匯流排 + 動態壓縮限幅器，確保音效響亮飽滿又不破音
      const gain = this.ctx.createGain();
      gain.gain.value = 1.65;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 8;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      gain.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = gain;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private out(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  playMove(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 460, 520, 0.035, 'triangle', 0.045);
  }

  playRotate(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 380, 620, 0.065, 'sine', 0.07);
  }

  /** 放下方塊：紮實石磚敲擊聲 ＋ 靈感源自原版小法師的可愛隨機合成短語音 */
  playLand(hard: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // 1. 石磚落地悶響
    const baseFreq = hard ? 140 : 180;
    this.tone(ctx, baseFreq, 56, hard ? 0.14 : 0.095, 'triangle', hard ? 0.34 : 0.22);

    // 2. 可愛小法師擬聲短語音（共振峰濾波 + 俏皮音高滑音，隨機 6 種不連續重複）
    this.playCuteVoice(ctx, hard);
  }

  /** 6 種俏皮可愛的小精靈／小法師擬聲短音節（類似 Bo-pi! / Hup! / Mii~ / Eya!） */
  private playCuteVoice(ctx: AudioContext, excited: boolean): void {
    const now = ctx.currentTime + 0.015;
    const pitchBoost = excited ? 1.12 : 1.0;

    let idx = Math.floor(Math.random() * 6);
    if (idx === this.lastVoiceIndex) idx = (idx + 1) % 6;
    this.lastVoiceIndex = idx;

    const syllables: Array<
      Array<{ delay: number; f0: number; f1: number; dur: number; formant: number; vol: number }>
    > = [
      // 0: 「Hup!」輕快上揚
      [{ delay: 0, f0: 420, f1: 720, dur: 0.13, formant: 1150, vol: 0.68 }],
      // 1: 「Bo-pi!」可愛雙音
      [
        { delay: 0, f0: 360, f1: 440, dur: 0.08, formant: 880, vol: 0.62 },
        { delay: 0.078, f0: 540, f1: 780, dur: 0.12, formant: 1650, vol: 0.68 },
      ],
      // 2: 「Mii~」軟萌微高音
      [{ delay: 0, f0: 520, f1: 680, dur: 0.15, formant: 1900, vol: 0.62 }],
      // 3: 「Pop!」圓潤彈跳
      [{ delay: 0, f0: 340, f1: 620, dur: 0.105, formant: 950, vol: 0.68 }],
      // 4: 「E-ya!」元氣感
      [
        { delay: 0, f0: 460, f1: 520, dur: 0.075, formant: 1500, vol: 0.6 },
        { delay: 0.074, f0: 600, f1: 490, dur: 0.13, formant: 1250, vol: 0.68 },
      ],
      // 5: 「Doo-la!」俏皮小跳躍
      [
        { delay: 0, f0: 390, f1: 460, dur: 0.078, formant: 780, vol: 0.62 },
        { delay: 0.076, f0: 490, f1: 690, dur: 0.125, formant: 1380, vol: 0.68 },
      ],
    ];

    const dest = this.out(ctx);
    const pattern = syllables[idx];
    for (const s of pattern) {
      const t0 = now + s.delay;
      const sustainEnd = t0 + s.dur * 0.6;
      const osc = ctx.createOscillator();
      const bodyOsc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const bodyGain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(s.f0 * pitchBoost, t0);
      osc.frequency.exponentialRampToValueAtTime(s.f1 * pitchBoost, t0 + s.dur);

      // 使用 peaking 共振峰增益（+10dB）取代 bandpass，保留完整響度同時維持可愛人聲質感
      filter.type = 'peaking';
      filter.frequency.setValueAtTime(s.formant, t0);
      filter.Q.setValueAtTime(2.5, t0);
      filter.gain.setValueAtTime(10, t0);

      // 先維持高音量到 60% 時長再柔和收尾，大幅提升人耳聽到的清晰度
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(s.vol * 0.45, t0 + 0.01);
      gain.gain.setValueAtTime(s.vol * 0.45, sustainEnd);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + s.dur);

      // 疊一層響亮圓潤的三角波基頻
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(s.f0 * pitchBoost, t0);
      bodyOsc.frequency.exponentialRampToValueAtTime(s.f1 * pitchBoost, t0 + s.dur);
      bodyGain.gain.setValueAtTime(0.0001, t0);
      bodyGain.gain.linearRampToValueAtTime(s.vol * 0.72, t0 + 0.01);
      bodyGain.gain.setValueAtTime(s.vol * 0.72, sustainEnd);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, t0 + s.dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(dest);

      osc.start(t0);
      osc.stop(t0 + s.dur + 0.02);
      bodyOsc.start(t0);
      bodyOsc.stop(t0 + s.dur + 0.02);
    }
  }

  playDrop(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 320, 120, 0.24, 'sine', 0.11);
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
    if (!ctx) return;
    this.tone(ctx, 880, 988, 0.08, 'sine', 0.08);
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
      gain.gain.linearRampToValueAtTime(0.11, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.out(ctx));
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  playGameOver(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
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
      osc.type = 'square';
      osc.frequency.setValueAtTime(740, now + offset);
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
    gain.gain.setValueAtTime(0.28, ctx.currentTime);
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
      gain.gain.linearRampToValueAtTime(0.08, t + 0.015);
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
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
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
    this.tone(ctx, 320, 130, 0.3, 'sawtooth', 0.075);
  }

  /** 遭到對手黑魔法命中 */
  playDarkSpellHit(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [220, 155].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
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
    if (!ctx) return;
    this.tone(ctx, 140, 95, 0.09, 'square', 0.045);
  }

  /** 白魔法「岩石」落地重擊鎮壓音效 */
  playRockSlam(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 125, 38, 0.34, 'triangle', 0.32);
    this.tone(ctx, 88, 30, 0.42, 'sine', 0.28);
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
