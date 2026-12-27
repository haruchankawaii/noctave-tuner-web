/**
 * Streaming integer-factor decimation with a symmetric Hamming-windowed sinc FIR.
 * Zero heap allocation inside `push()`.
 */
export class FirDecimator {
  readonly outputSampleRate: number;
  private readonly factor: number;
  private readonly coefficients: Float32Array;
  private readonly history: Float32Array;
  private next = 0;
  private phase = 0;

  constructor(inputRate: number, minOutputRate: number) {
    const sr = inputRate >= 4000 && inputRate <= 384000 ? Math.round(inputRate) : 48000;
    const minRate = minOutputRate > 0 ? Math.max(4000, Math.round(minOutputRate)) : 16000;
    const maxFactor = Math.max(1, Math.floor(sr / minRate));
    let divisor = 1;
    for (let f = maxFactor; f >= 1; f--) {
      if (sr % f === 0) {
        divisor = f;
        break;
      }
    }
    this.factor = divisor;
    this.outputSampleRate = Math.floor(sr / divisor);

    if (divisor === 1) {
      this.coefficients = new Float32Array([1]);
    } else {
      const taps = 48 * divisor + 1;
      const centre = (taps - 1) / 2;
      const cutoff = 0.45 / divisor;
      const coeffs = new Float64Array(taps);
      let gain = 0;
      for (let i = 0; i < taps; i++) {
        const d = i - centre;
        const sinc = d === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * d) / (Math.PI * d);
        const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1));
        const val = sinc * win;
        coeffs[i] = val;
        gain += val;
      }
      this.coefficients = new Float32Array(taps);
      for (let i = 0; i < taps; i++) {
        this.coefficients[i] = coeffs[i]! / gain;
      }
    }
    this.history = new Float32Array(this.coefficients.length);
  }

  push(sample: number): number | null {
    const s = Number.isFinite(sample) ? sample : 0;
    if (this.factor === 1) return s;

    this.history[this.next] = s;
    this.next++;
    if (this.next === this.history.length) this.next = 0;

    this.phase++;
    if (this.phase !== this.factor) return null;
    this.phase = 0;

    let out = 0;
    const len = this.history.length;
    let cIdx = 0;
    for (let i = this.next; i < len; i++, cIdx++) {
      out += this.history[i]! * this.coefficients[cIdx]!;
    }
    for (let i = 0; i < this.next; i++, cIdx++) {
      out += this.history[i]! * this.coefficients[cIdx]!;
    }
    return Number.isFinite(out) ? out : 0;
  }

  reset(): void {
    this.history.fill(0);
    this.next = 0;
    this.phase = 0;
  }
}
