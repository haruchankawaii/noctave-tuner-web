// Clean pitch-calibrated Meta Steel Guitar (CC0-1.0) open-string reference player.
// Lazy-loads the 6 tiny MP3s on demand and pitch-shifts cleanly via Web Audio API.

const GUITAR_BANK: readonly { baseHz: number; url: string }[] = [
  { baseHz: 82.40689, url: '/assets/audio/guitar_e2.mp3' },
  { baseHz: 110.0, url: '/assets/audio/guitar_a2.mp3' },
  { baseHz: 146.83238, url: '/assets/audio/guitar_d3.mp3' },
  { baseHz: 195.99772, url: '/assets/audio/guitar_g3.mp3' },
  { baseHz: 246.94165, url: '/assets/audio/guitar_b3.mp3' },
  { baseHz: 329.62756, url: '/assets/audio/guitar_e4.mp3' },
];

export class ReferencePlayer {
  private ctx: AudioContext | null = null;
  private cache = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;

  private ensureContext(sharedCtx?: AudioContext | null): AudioContext {
    if (sharedCtx) {
      this.ctx = sharedCtx;
      return sharedCtx;
    }
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  private async loadBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    const cached = this.cache.get(url);
    if (cached) return cached;
    let pending = this.loading.get(url);
    if (!pending) {
      pending = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((ab) => ctx.decodeAudioData(ab))
        .then((decoded) => {
          this.cache.set(url, decoded);
          return decoded;
        })
        .catch(() => null);
      this.loading.set(url, pending);
    }
    return pending;
  }

  private stopActive(ctx: AudioContext): void {
    const prevSource = this.activeSource;
    const prevGain = this.activeGain;
    this.activeSource = null;
    this.activeGain = null;
    if (prevGain && prevSource) {
      const now = ctx.currentTime;
      try {
        prevGain.gain.cancelScheduledValues(now);
        prevGain.gain.setValueAtTime(prevGain.gain.value, now);
        prevGain.gain.linearRampToValueAtTime(0.0001, now + 0.012);
        prevSource.stop(now + 0.015);
      } catch {
        // Already stopped
      }
    }
  }

  async playGuitarNote(frequencyHz: number, sharedCtx?: AudioContext | null): Promise<number> {
    if (!Number.isFinite(frequencyHz) || frequencyHz < 20 || frequencyHz > 4000) return 0;
    const ctx = this.ensureContext(sharedCtx);
    if (ctx.state === 'suspended') await ctx.resume();

    const targetLog = Math.log2(frequencyHz);
    let nearest = GUITAR_BANK[0]!;
    let bestDist = Infinity;
    for (const item of GUITAR_BANK) {
      const d = Math.abs(Math.log2(item.baseHz) - targetLog);
      if (d < bestDist) {
        bestDist = d;
        nearest = item;
      }
    }

    const buffer = await this.loadBuffer(ctx, nearest.url);
    this.stopActive(ctx);

    if (!buffer) {
      this.playFallbackPluck(ctx, frequencyHz);
      return 850;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = frequencyHz / nearest.baseHz;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.85, now + 0.004);

    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);

    this.activeSource = src;
    this.activeGain = gain;
    const durationMs = Math.min(950, (buffer.duration / src.playbackRate.value) * 1000);
    return durationMs;
  }

  playInTuneChime(sharedCtx?: AudioContext | null): void {
    const ctx = this.ensureContext(sharedCtx);
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    gain.connect(ctx.destination);

    for (const freq of [880, 1318.51]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.25);
    }
  }

  private playFallbackPluck(ctx: AudioContext, hz: number): void {
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.92);
  }
}
