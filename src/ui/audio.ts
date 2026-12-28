/** 纯 WebAudio 合成音效：不依赖外部音频文件，无网络也能发声。 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  public volume = 0.6;
  public muted = false;

  private ensure(): AudioContext | null {
    if (this.muted || this.volume <= 0) return null;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
  }

  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctor) this.ctx = new Ctor();
      }
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      // 忽略音频不可用
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, delay = 0, slideTo?: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(30, freq), now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), now + dur);
      const peak = Math.max(0.0001, gain * this.volume);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    } catch {
      // 忽略
    }
  }

  private noise(dur: number, gain: number, delay = 0, filterFreq = 900): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const frames = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = filterFreq;
      const g = ctx.createGain();
      const peak = Math.max(0.0001, gain * this.volume);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.03);
    } catch {
      // 忽略
    }
  }

  play(name: string): void {
    switch (name) {
      case "click":
        this.tone(520, 0.05, "triangle", 0.12);
        break;
      case "open":
        this.tone(440, 0.07, "triangle", 0.12);
        this.tone(620, 0.09, "triangle", 0.1, 0.05);
        break;
      case "close":
        this.tone(420, 0.07, "triangle", 0.1);
        this.tone(300, 0.09, "triangle", 0.08, 0.05);
        break;
      case "send":
        this.tone(660, 0.07, "sine", 0.12);
        this.tone(880, 0.1, "sine", 0.1, 0.06);
        break;
      case "cook":
        this.tone(392, 0.08, "triangle", 0.16);
        this.tone(523, 0.1, "triangle", 0.14, 0.08);
        this.tone(659, 0.14, "triangle", 0.12, 0.16);
        break;
      case "eat":
        this.tone(260, 0.05, "square", 0.07);
        this.tone(210, 0.06, "square", 0.06, 0.08);
        break;
      case "sleep":
        this.tone(440, 0.3, "sine", 0.1, 0, 220);
        this.tone(330, 0.36, "sine", 0.08, 0.22, 160);
        break;
      case "work":
        this.tone(180, 0.05, "square", 0.07);
        this.tone(160, 0.05, "square", 0.06, 0.09);
        break;
      case "prep":
        this.tone(330, 0.07, "triangle", 0.13);
        this.tone(392, 0.08, "triangle", 0.12, 0.07);
        break;
      case "shoo":
        this.noise(0.18, 0.12, 0, 1400);
        break;
      case "complete":
        this.tone(523, 0.12, "triangle", 0.15);
        this.tone(659, 0.12, "triangle", 0.14, 0.1);
        this.tone(784, 0.16, "triangle", 0.14, 0.2);
        this.tone(1046, 0.26, "triangle", 0.12, 0.32);
        break;
      case "alarm":
        this.tone(740, 0.16, "square", 0.1);
        this.tone(560, 0.16, "square", 0.1, 0.2);
        this.tone(740, 0.16, "square", 0.1, 0.4);
        break;
      case "disaster":
        this.noise(0.9, 0.24, 0, 220);
        this.tone(84, 0.8, "sawtooth", 0.14, 0, 46);
        break;
      case "recover":
        this.tone(392, 0.18, "sine", 0.12);
        this.tone(523, 0.2, "sine", 0.12, 0.14);
        this.tone(659, 0.28, "sine", 0.11, 0.3);
        break;
      case "omen":
        this.tone(1046, 0.2, "sine", 0.07);
        this.tone(1318, 0.32, "sine", 0.06, 0.13);
        this.tone(1568, 0.4, "sine", 0.04, 0.28);
        break;
      case "error":
        this.tone(220, 0.1, "square", 0.08);
        this.tone(180, 0.14, "square", 0.07, 0.1);
        break;
      default:
        this.tone(440, 0.05, "triangle", 0.08);
    }
  }
}