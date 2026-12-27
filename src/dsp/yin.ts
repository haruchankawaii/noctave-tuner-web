export interface PitchEstimate {
  frequencyHz: number;
  confidence: number;
}

export type PitchState =
  | { kind: 'no-signal' }
  | { kind: 'too-noisy' }
  | { kind: 'unstable' }
  | { kind: 'detected'; estimate: PitchEstimate };

export function acRms(samples: Float32Array, length = samples.length): number {
  if (length <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += samples[i]!;
  const mean = sum / length;
  let energy = 0;
  for (let i = 0; i < length; i++) {
    const d = samples[i]! - mean;
    energy += d * d;
  }
  return Math.sqrt(energy / length);
}

function interpolatedLag(diff: Float32Array, lag: number, len: number): number {
  if (lag <= 0 || lag + 1 >= len) return lag;
  const left = diff[lag - 1]!;
  const mid = diff[lag]!;
  const right = diff[lag + 1]!;
  const denom = left - 2 * mid + right;
  if (Math.abs(denom) < 1e-12) return lag;
  const shift = Math.max(-1, Math.min(1, (left - right) / (2 * denom)));
  return lag + shift;
}

function interpolatedDepth(diff: Float32Array, lag: number, len: number): number {
  if (lag <= 0 || lag + 1 >= len) return diff[lag]!;
  const left = diff[lag - 1]!;
  const mid = diff[lag]!;
  const right = diff[lag + 1]!;
  const curvature = left - 2 * mid + right;
  if (curvature <= 1e-12) return mid;
  const val = mid - ((left - right) * (left - right)) / (8 * curvature);
  return val > 0 ? val : 0;
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fftInPlace(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * Math.PI * 2) / len;
    const wCos = Math.cos(angle);
    const wSin = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const u = start + k;
        const v = u + half;
        const vr = re[v]! * wr - im[v]! * wi;
        const vi = re[v]! * wi + im[v]! * wr;
        re[v] = re[u]! - vr;
        im[v] = im[u]! - vi;
        re[u] = re[u]! + vr;
        im[u] = im[u]! + vi;
        const nextWr = wr * wCos - wi * wSin;
        wi = wr * wSin + wi * wCos;
        wr = nextWr;
      }
    }
  }
  if (inverse) {
    const scale = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] = re[i]! * scale;
      im[i] = im[i]! * scale;
    }
  }
}

/**
 * Zero-allocation O(N log N) FFT-YIN monophonic pitch detector with
 * 2-pass parabolic dip selection, half-lag subharmonic guard (prevents
 * high-E octave-down errors), and 0.20x weak-fundamental recovery.
 */
export class YinDetector {
  private minHz: number;
  private maxHz: number;
  private silenceThreshold = 0.00035;
  private confidenceThreshold = 0.83;

  private samples = new Float32Array(0);
  private difference = new Float32Array(0);
  private rawDifference = new Float32Array(0);
  private prefixEnergy = new Float64Array(0);
  private fftRe = new Float64Array(0);
  private fftIm = new Float64Array(0);

  constructor(minHz = 55, maxHz = 1400) {
    this.minHz = Number.isFinite(minHz) && minHz >= 10 ? minHz : 30;
    this.maxHz = Number.isFinite(maxHz) && maxHz > this.minHz && maxHz <= 20000 ? maxHz : 1400;
  }

  configure(minHz: number, maxHz: number, confidenceThreshold: number): void {
    this.minHz = Number.isFinite(minHz) && minHz >= 10 ? minHz : 30;
    this.maxHz = Number.isFinite(maxHz) && maxHz > this.minHz && maxHz <= 20000 ? maxHz : 1400;
    this.confidenceThreshold = Number.isFinite(confidenceThreshold)
      ? Math.max(0.7, Math.min(0.99, confidenceThreshold))
      : 0.83;
  }

  setSilenceThreshold(threshold: number): void {
    if (Number.isFinite(threshold) && threshold >= 0) {
      this.silenceThreshold = threshold;
    }
  }

  detect(input: Float32Array, sampleRate: number, inputLen = input.length): PitchState {
    if (inputLen < 16 || sampleRate < 4000 || sampleRate > 384000) {
      return { kind: 'no-signal' };
    }
    const maxFrame = Math.max(64, Math.ceil(sampleRate / this.minHz) * 4);
    const n = Math.min(inputLen, maxFrame);
    const offset = inputLen - n;

    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = input[offset + i]!;
      if (!Number.isFinite(v)) return { kind: 'unstable' };
      sum += v;
    }
    const mean = sum / n;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const d = input[offset + i]! - mean;
      energy += d * d;
    }
    const rms = Math.sqrt(energy / n);
    if (rms <= this.silenceThreshold) return { kind: 'no-signal' };

    if (this.samples.length < n) this.samples = new Float32Array(n);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const v = input[offset + i]! - mean;
      this.samples[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    if (peak <= 0) return { kind: 'unstable' };
    const invPeak = 1 / peak;
    for (let i = 0; i < n; i++) {
      this.samples[i] = this.samples[i]! * invPeak;
    }

    const wantedLag = Math.ceil(sampleRate / this.minHz) + 1;
    const maxLag = Math.min(wantedLag, (n - 1) >> 1);
    if (maxLag < 3) return { kind: 'unstable' };
    const W = n - maxLag;
    const diffLen = maxLag + 1;

    if (this.difference.length < diffLen) {
      this.difference = new Float32Array(diffLen);
      this.rawDifference = new Float32Array(diffLen);
    }
    this.difference[0] = 1;
    this.rawDifference[0] = 0;

    let accumulated = 0;
    if (maxLag * W <= 8192) {
      for (let lag = 1; lag <= maxLag; lag++) {
        let e = 0;
        for (let j = 0; j < W; j++) {
          const d = this.samples[j]! - this.samples[j + lag]!;
          e += d * d;
        }
        accumulated += e;
        this.rawDifference[lag] = e;
        this.difference[lag] = accumulated > 1e-15 ? (e * lag) / accumulated : 1;
      }
    } else {
      if (this.prefixEnergy.length < n + 1) this.prefixEnergy = new Float64Array(n + 1);
      this.prefixEnergy[0] = 0;
      for (let i = 0; i < n; i++) {
        const s = this.samples[i]!;
        this.prefixEnergy[i + 1] = this.prefixEnergy[i]! + s * s;
      }
      const e0 = this.prefixEnergy[W]!;

      const fftLen = nextPowerOfTwo(n);
      if (this.fftRe.length < fftLen) {
        this.fftRe = new Float64Array(fftLen);
        this.fftIm = new Float64Array(fftLen);
      }
      this.fftRe.fill(0, 0, fftLen);
      this.fftIm.fill(0, 0, fftLen);
      for (let i = 0; i < W; i++) this.fftRe[i] = this.samples[i]!;
      for (let i = 0; i < n; i++) this.fftIm[i] = this.samples[i]!;
      fftInPlace(this.fftRe, this.fftIm, fftLen, false);

      this.fftRe[0] = this.fftRe[0]! * this.fftIm[0]!;
      this.fftIm[0] = 0;
      const half = fftLen >> 1;
      if (half > 0) {
        this.fftRe[half] = this.fftRe[half]! * this.fftIm[half]!;
        this.fftIm[half] = 0;
      }
      for (let k = 1; k < half; k++) {
        const m = fftLen - k;
        const rk = this.fftRe[k]!;
        const ik = this.fftIm[k]!;
        const rm = this.fftRe[m]!;
        const im = this.fftIm[m]!;
        const ar = 0.5 * (rk + rm);
        const ai = 0.5 * (ik - im);
        const br = 0.5 * (ik + im);
        const bi = 0.5 * (rm - rk);
        const cr = ar * br + ai * bi;
        const ci = ar * bi - ai * br;
        this.fftRe[k] = cr;
        this.fftIm[k] = ci;
        this.fftRe[m] = cr;
        this.fftIm[m] = -ci;
      }
      fftInPlace(this.fftRe, this.fftIm, fftLen, true);

      for (let lag = 1; lag <= maxLag; lag++) {
        const shifted = this.prefixEnergy[lag + W]! - this.prefixEnergy[lag]!;
        const e = Math.max(0, e0 + shifted - 2 * this.fftRe[lag]!);
        accumulated += e;
        this.rawDifference[lag] = e;
        this.difference[lag] = accumulated > 1e-15 ? (e * lag) / accumulated : 1;
      }
    }

    const threshold = 1 - this.confidenceThreshold;
    const strictBar = Math.min(threshold, 0.15);
    let candidate = -1;

    for (let lag = 2; lag < maxLag; lag++) {
      if (
        this.difference[lag]! <= this.difference[lag - 1]! &&
        this.difference[lag]! <= this.difference[lag + 1]! &&
        interpolatedDepth(this.difference, lag, diffLen) <= strictBar
      ) {
        candidate = lag;
        break;
      }
    }

    if (candidate < 0) {
      let globalMin = Infinity;
      for (let lag = 2; lag < maxLag; lag++) {
        if (
          this.difference[lag]! <= this.difference[lag - 1]! &&
          this.difference[lag]! <= this.difference[lag + 1]!
        ) {
          const d = interpolatedDepth(this.difference, lag, diffLen);
          if (d < globalMin) globalMin = d;
        }
      }
      if (globalMin >= threshold) {
        let best = Infinity;
        for (let lag = 2; lag < maxLag; lag++) {
          if (this.difference[lag]! < best) best = this.difference[lag]!;
        }
        return best < 0.35 ? { kind: 'unstable' } : { kind: 'too-noisy' };
      }
      const adaptiveBar = Math.min(threshold, Math.max(globalMin * 1.45, globalMin + 0.035));
      for (let lag = 2; lag < maxLag; lag++) {
        if (
          this.difference[lag]! <= this.difference[lag - 1]! &&
          this.difference[lag]! <= this.difference[lag + 1]! &&
          interpolatedDepth(this.difference, lag, diffLen) <= adaptiveBar
        ) {
          candidate = lag;
          break;
        }
      }
    }

    if (candidate < 0) return { kind: 'unstable' };

    let candidateDepth = interpolatedDepth(this.difference, candidate, diffLen);
    let candidateRawDepth = interpolatedDepth(this.rawDifference, candidate, diffLen);

    // Half-lag subharmonic guard: prevents high-E attack body thump from locking at E3 (D3 +200c).
    if (candidate >= 6) {
      const half = candidate >> 1;
      const start = Math.max(2, half - 1);
      const end = Math.min(maxLag - 1, half + 1);
      let bestHalf = half;
      for (let l = start; l <= end; l++) {
        if (this.difference[l]! < this.difference[bestHalf]!) bestHalf = l;
      }
      if (
        this.difference[bestHalf]! <= this.difference[bestHalf - 1]! &&
        this.difference[bestHalf]! <= this.difference[bestHalf + 1]!
      ) {
        const halfDepth = interpolatedDepth(this.difference, bestHalf, diffLen);
        const halfBar = Math.max(candidateDepth * 1.65, candidateDepth + 0.04);
        if (halfDepth <= halfBar && halfDepth < 0.28) {
          if (halfDepth <= threshold) {
            candidate = bestHalf;
            candidateDepth = halfDepth;
            candidateRawDepth = interpolatedDepth(this.rawDifference, bestHalf, diffLen);
          } else {
            return { kind: 'unstable' };
          }
        }
      }
    }

    // Weak-fundamental harmonic recovery (requires 5x deeper true fundamental: < 0.20x).
    const initialCandidate = candidate;
    const minImprovement = 0.002 + 0.012 * Math.pow(24 / initialCandidate, 2);
    for (let multiple = 2; multiple <= 4; multiple++) {
      const expected = initialCandidate * multiple;
      if (expected + 1 >= maxLag) break;
      const radius = multiple + 1;
      const start = Math.max(2, expected - radius);
      const end = Math.min(maxLag - 1, expected + radius);
      let best = expected;
      for (let l = start; l <= end; l++) {
        if (this.difference[l]! < this.difference[best]!) best = l;
      }
      const depth = interpolatedDepth(this.difference, best, diffLen);
      const rawDepth = interpolatedDepth(this.rawDifference, best, diffLen);
      if (
        depth < candidateDepth * 0.2 &&
        candidateDepth - depth > minImprovement &&
        rawDepth < candidateRawDepth * 0.2
      ) {
        candidate = best;
        candidateDepth = depth;
        candidateRawDepth = rawDepth;
      }
    }

    const refinedLag = interpolatedLag(this.rawDifference, candidate, diffLen);
    const frequencyHz = sampleRate / refinedLag;
    const confidence = Math.max(0, Math.min(1, 1 - candidateDepth));
    if (!Number.isFinite(frequencyHz) || !Number.isFinite(confidence)) {
      return { kind: 'unstable' };
    }
    const boundaryTol = Math.pow(2, 2 / 1200);
    if (frequencyHz < this.minHz / boundaryTol || frequencyHz > this.maxHz * boundaryTol) {
      return { kind: 'unstable' };
    }
    return { kind: 'detected', estimate: { frequencyHz, confidence } };
  }
}
