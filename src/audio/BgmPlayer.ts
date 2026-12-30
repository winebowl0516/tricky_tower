/**
 * 輕量 Web Audio API 程式合成奇幻風循環背景音樂（BGM）。
 * 採用 look-ahead 排程，支援一般／緊張（衝刺、殘血、狂暴天氣）動態節奏切換，
 * 零外部音檔依賴，不影響首屏載入速度。
 */
export class BgmPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private timer: number | null = null;

  private enabled = true;
  private masterEnabled = true;
  private active = false;
  private tense = false;
  private volumePercent = 45;

  private step = 0;
  private nextNoteTime = 0;

  // 8 小節奇幻城堡圓舞曲風格（每小節 8 步，共 64 步，0 代表休止符）
  // 旋律（MIDI 音高）
  private static readonly MELODY: readonly number[] = [
    // Cmaj7
    72, 0, 76, 79, 76, 0, 74, 72,
    // Am7
    69, 0, 72, 76, 74, 0, 72, 0,
    // Fmaj7
    65, 0, 69, 72, 76, 0, 74, 72,
    // G7
    67, 0, 71, 74, 79, 0, 74, 0,
    // Em7
    76, 0, 79, 83, 79, 0, 76, 74,
    // Am7
    72, 0, 76, 79, 76, 0, 72, 0,
    // Dm7
    69, 0, 74, 77, 76, 0, 74, 72,
    // G -> C 解決
    74, 0, 71, 74, 79, 0, 0, 0,
  ];

  // 柔和低音進行（每 2 步或每 4 步一拍）
  private static readonly BASS: readonly number[] = [
    48, 0, 0, 0, 55, 0, 0, 0,
    45, 0, 0, 0, 52, 0, 0, 0,
    41, 0, 0, 0, 48, 0, 0, 0,
    43, 0, 0, 0, 50, 0, 0, 0,
    40, 0, 0, 0, 47, 0, 0, 0,
    45, 0, 0, 0, 52, 0, 0, 0,
    50, 0, 0, 0, 57, 0, 0, 0,
    43, 0, 50, 0, 55, 0, 0, 0,
  ];

  // 緊張模式額外高音八音盒點綴
  private static readonly PULSE: readonly number[] = [
    84, 0, 79, 0, 84, 0, 79, 0,
    81, 0, 76, 0, 81, 0, 76, 0,
    81, 0, 77, 0, 81, 0, 77, 0,
    79, 0, 74, 0, 83, 0, 79, 0,
    83, 0, 79, 0, 83, 0, 79, 0,
    81, 0, 76, 0, 81, 0, 76, 0,
    81, 0, 77, 0, 81, 0, 77, 0,
    83, 0, 79, 0, 86, 0, 79, 0,
  ];

  isEnabled(): boolean {
    return this.enabled;
  }

  getVolume(): number {
    return this.volumePercent;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncPlayback();
  }

  /** 連動工具列總靜音按鈕 */
  setMasterEnabled(enabled: boolean): void {
    this.masterEnabled = enabled;
    this.syncPlayback();
  }

  setVolume(percent: number): void {
    this.volumePercent = Math.max(0, Math.min(100, Math.round(percent)));
    this.applyGain();
  }

  /** 控制是否正在進行遊戲（非遊玩或背景分頁時自動暫停） */
  setPlaying(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.syncPlayback();
  }

  /** 切換一般／緊張節奏（衝刺倒數、殘血、狂暴天氣等） */
  setTense(tense: boolean): void {
    if (this.tense === tense) return;
    this.tense = tense;
    if (this.filter && this.ctx) {
      this.filter.frequency.setTargetAtTime(tense ? 2400 : 1550, this.ctx.currentTime, 0.25);
    }
  }

  private shouldPlay(): boolean {
    return this.active && this.enabled && this.masterEnabled && this.volumePercent > 0;
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = this.tense ? 2400 : 1550;
      this.filter.Q.value = 0.7;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;

      this.filter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private targetGain(): number {
    // 保持背景音樂柔和克制，不干擾方塊落地與魔法提示音
    return this.shouldPlay() ? (this.volumePercent / 100) * 0.14 : 0.0001;
  }

  private applyGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(this.targetGain(), now, 0.06);
  }

  private syncPlayback(): void {
    if (this.shouldPlay()) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      this.applyGain();
      if (this.timer === null) {
        this.nextNoteTime = ctx.currentTime + 0.06;
        this.timer = window.setInterval(() => this.schedule(), 40);
      }
    } else {
      this.applyGain();
      if (this.timer !== null) {
        window.clearInterval(this.timer);
        this.timer = null;
      }
    }
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.filter || !this.shouldPlay()) return;
    const bpm = this.tense ? 132 : 112;
    const stepDur = 60 / bpm / 2; // 八分音符時長

    // 若分頁暫停導致時間落後太多，重新對齊避免連爆音符
    if (this.nextNoteTime < ctx.currentTime - 0.2) {
      this.nextNoteTime = ctx.currentTime + 0.05;
    }

    while (this.nextNoteTime < ctx.currentTime + 0.16) {
      this.playStep(ctx, this.filter, this.step, this.nextNoteTime, stepDur);
      this.nextNoteTime += stepDur;
      this.step = (this.step + 1) % BgmPlayer.MELODY.length;
    }
  }

  private playStep(
    ctx: AudioContext,
    dest: AudioNode,
    idx: number,
    time: number,
    stepDur: number
  ): void {
    const melody = BgmPlayer.MELODY[idx];
    if (melody > 0) {
      this.pluck(ctx, dest, midiToHz(melody), time, stepDur * 1.45, 'triangle', 0.34);
    }

    const bass = BgmPlayer.BASS[idx];
    if (bass > 0) {
      this.pluck(ctx, dest, midiToHz(bass), time, stepDur * 2.6, 'sine', 0.42);
    }

    if (this.tense) {
      const pulse = BgmPlayer.PULSE[idx];
      if (pulse > 0) {
        this.pluck(ctx, dest, midiToHz(pulse), time, stepDur * 0.7, 'sine', 0.12);
      }
    }
  }

  private pluck(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    time: number,
    duration: number,
    type: OscillatorType,
    peak: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
