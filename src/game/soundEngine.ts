/**
 * Bộ tổng hợp âm thanh Web Audio 0-dependency cho InkAlive:
 * - Không cần file mp3/wav ngoài, tự khởi tạo an toàn sau thao tác người dùng.
 * - Lưu trạng thái Tắt/Bật tiếng vào localStorage.
 */

const STORAGE_KEY = 'inkalive:muted';

export class InkSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private muted: boolean;

  constructor() {
    let savedMuted = false;
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        savedMuted = window.localStorage.getItem(STORAGE_KEY) === '1';
      }
    } catch {
      savedMuted = false;
    }
    this.muted = savedMuted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      // Tắt tức thì cả các nốt đang phát dở (vd: arpeggio chiến thắng) khi người dùng bấm Mute
      this.masterGain.gain.setValueAtTime(muted ? 0 : 1, this.ctx.currentTime);
    }
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
      }
    } catch {
      // Bỏ qua lỗi quota / chế độ riêng tư
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      // Phát tiếng xác nhận ngay sau khi AudioContext mở khóa thành công (cả 'suspended' lẫn iOS 'interrupted')
      if (this.ctx && this.ctx.state !== 'running') {
        void this.ctx.resume().then(() => this.playScan()).catch(() => {});
      } else {
        this.playScan();
      }
    }
    return this.muted;
  }

  private initGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 1;
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          this.compressor = this.ctx.createDynamicsCompressor();
          this.masterGain.connect(this.compressor);
          this.compressor.connect(this.ctx.destination);
        } else {
          this.masterGain.connect(this.ctx.destination);
        }
      } catch {
        this.ctx = null;
        this.masterGain = null;
        this.compressor = null;
        return null;
      }
    }
    return this.ctx;
  }

  public unlock(): void {
    if (this.muted) return;
    const ctx = this.initGraph();
    if (ctx && ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
    }
  }

  public dispose(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
  }

  private ensureContext(): { ctx: AudioContext; out: AudioNode } | null {
    if (this.muted) return null;
    const ctx = this.initGraph();
    if (!ctx || !this.masterGain) return null;
    // Xử lý cả 'suspended' lẫn 'interrupted' trên iOS Safari
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      return null;
    }
    return { ctx, out: this.masterGain };
  }

  private attachAndClean(osc: OscillatorNode, gain: GainNode, out: AudioNode): void {
    osc.connect(gain);
    gain.connect(out);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
  }

  public playJump(isAirJump = false): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const startFreq = isAirJump ? 340 : 240;
    const endFreq = isAirJump ? 680 : 520;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.11);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playImpact(intensity: number): void {
    const audio = this.ensureContext();
    if (!audio || intensity < 0.15) return;
    const { ctx, out } = audio;
    const clamped = Math.min(1, intensity);
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115 + clamped * 55, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.085);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.04 + clamped * 0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playBounce(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.19);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playFlip(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.exponentialRampToValueAtTime(460, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playHazard(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.22);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public playWin(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6

    notes.forEach((freq, i) => {
      const start = now + i * 0.08;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      this.attachAndClean(osc, gain, out);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  public playScan(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playStarCollect(comboIdx = 0): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const base = 587.33 * Math.pow(1.12246, Math.min(6, comboIdx)); // D5 leo cao dần theo combo
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.5, now + 0.12);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playTurbo(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playNitro(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(360, now + 0.12);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    this.attachAndClean(osc, gain, out);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playFlipBonus(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    for (const [i, freq] of [523.25, 783.99, 1046.5].entries()) {
      const start = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      this.attachAndClean(osc, gain, out);
      osc.start(start);
      osc.stop(start + 0.19);
    }
  }

  public playPortalWarp(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(280, now);
    osc1.frequency.exponentialRampToValueAtTime(820, now + 0.2);
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.linearRampToValueAtTime(0.13, now + 0.025);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    this.attachAndClean(osc1, gain1, out);
    osc1.start(now);
    osc1.stop(now + 0.24);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(560, now);
    osc2.frequency.exponentialRampToValueAtTime(320, now + 0.2);
    gain2.gain.setValueAtTime(0.001, now);
    gain2.gain.linearRampToValueAtTime(0.075, now + 0.02);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    this.attachAndClean(osc2, gain2, out);
    osc2.start(now);
    osc2.stop(now + 0.24);
  }

  public playCampaignFanfare(): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    for (const [i, freq] of notes.entries()) {
      const start = now + i * 0.085;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === notes.length - 1 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + (i === notes.length - 1 ? 0.55 : 0.28));
      this.attachAndClean(osc, gain, out);
      osc.start(start);
      osc.stop(start + (i === notes.length - 1 ? 0.58 : 0.3));
    }
  }
}
