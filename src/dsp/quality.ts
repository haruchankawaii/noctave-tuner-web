import { acRms } from './yin';

export interface SignalEnvelope {
  rms: number;
  headRms: number;
  tailRms: number;
  clippingRatio: number;
  valid: boolean;
}

export function envelopeFromFrame(samples: Float32Array, length = samples.length): SignalEnvelope {
  if (length < 16) {
    return { rms: 0, headRms: 0, tailRms: 0, clippingRatio: 0, valid: false };
  }
  const half = length >> 1;
  let clipped = 0;
  for (let i = 0; i < length; i++) {
    const v = samples[i]!;
    if (!Number.isFinite(v)) {
      return { rms: 0, headRms: 0, tailRms: 0, clippingRatio: 0, valid: false };
    }
    if (Math.abs(v) >= 0.995) clipped++;
  }
  const head = samples.subarray(0, half);
  const tail = samples.subarray(half, length);
  return {
    rms: acRms(samples, length),
    headRms: acRms(head, head.length),
    tailRms: acRms(tail, tail.length),
    clippingRatio: clipped / length,
    valid: true,
  };
}

export type SignalDecision =
  | { kind: 'accepted'; resetHistory: boolean; newPluck: boolean }
  | { kind: 'no-signal' }
  | { kind: 'weak-signal' }
  | { kind: 'too-noisy' }
  | { kind: 'unstable' };

interface Agreement {
  logHz: number;
  elapsedMs: number;
  count: number;
}

function agreementMatches(a: Agreement, logHz: number): boolean {
  return Math.abs((logHz - a.logHz) * 1200) <= 25;
}

function agreementSettled(a: Agreement): boolean {
  return a.count >= 2 && a.elapsedMs >= 28;
}

function agreementSettledOnset(a: Agreement, anchor: number): boolean {
  const change = Math.abs((a.logHz - anchor) * 1200);
  return change <= 60 ? a.count >= 2 && a.elapsedMs >= 28 : a.count >= 3 && a.elapsedMs >= 45;
}

/**
 * Allocation-free adaptive room-noise, attack, decay, and agreement gate.
 */
export class SignalQualityGate {
  private confidenceThreshold: number;
  private noiseFloor = 0.00015;
  private pluckPeak = 0;
  private previousTail = 0;
  private silentMs = 0;
  private rejectedMs = 0;
  private sinceOnsetMs = 1000;
  private ended = false;
  private endedLevel = 0;
  private acceptedLog: number | null = null;
  private decayAnchor: number | null = null;
  private acquisition: Agreement | null = null;
  private challenger: Agreement | null = null;
  private newEpoch = true;
  private onsetFloor: number | null = null;
  private onsetAnchor: number | null = null;

  constructor(confidenceThreshold = 0.83) {
    this.confidenceThreshold = Math.max(0.7, Math.min(0.99, confidenceThreshold));
  }

  setConfidenceThreshold(threshold: number): void {
    this.confidenceThreshold = Math.max(0.7, Math.min(0.99, threshold));
  }

  reset(): void {
    this.noiseFloor = 0.00015;
    this.pluckPeak = 0;
    this.previousTail = 0;
    this.silentMs = 0;
    this.rejectedMs = 0;
    this.sinceOnsetMs = 1000;
    this.ended = false;
    this.endedLevel = 0;
    this.acceptedLog = null;
    this.decayAnchor = null;
    this.acquisition = null;
    this.challenger = null;
    this.newEpoch = true;
    this.onsetFloor = null;
    this.onsetAnchor = null;
  }

  observe(
    envelope: SignalEnvelope,
    candidateHz: number | null,
    candidateConfidence: number,
    elapsedMsInput: number,
  ): SignalDecision {
    const elapsedMs = Math.max(1, elapsedMsInput);
    const elapsedSec = elapsedMs / 1000;
    this.sinceOnsetMs += elapsedMs;

    if (!envelope.valid) {
      return this.reject('unstable', elapsedMs);
    }

    const level = envelope.tailRms;
    if (envelope.rms < 0.00005) {
      this.silentMs += elapsedMs;
      this.previousTail = level;
      if (this.silentMs >= 180) this.beginEpoch(0);
      return this.reject('no-signal', elapsedMs);
    }
    this.silentMs = 0;

    const rise =
      this.previousTail > 0 && level > this.previousTail * 1.75 && level - this.previousTail > 0.00035;
    const attack = envelope.headRms > 0 && level > envelope.headRms * 1.5;
    const aboveEndedBg = !this.ended || level > this.endedLevel * 2.2;
    const onset = (rise || attack) && aboveEndedBg && this.sinceOnsetMs >= 120;

    if (this.pluckPeak === 0 || onset) {
      const prevLevel = this.previousTail;
      const observedOnset = this.pluckPeak > 0 && onset;
      const trackingAnchor = observedOnset && !this.ended ? this.acceptedLog : null;
      const decayAnchor = this.decayAnchor;
      this.beginEpoch(Math.max(envelope.headRms, level));
      if (observedOnset) this.onsetFloor = prevLevel * 1.5;
      if (trackingAnchor !== null) {
        this.acceptedLog = trackingAnchor;
        this.decayAnchor = decayAnchor;
        this.onsetAnchor = trackingAnchor;
        this.newEpoch = false;
      }
    }

    if (this.onsetFloor !== null && level < this.onsetFloor) {
      this.onsetFloor = null;
    }

    if (this.ended) {
      if (level < this.endedLevel) {
        this.endedLevel = level;
      } else {
        const alpha = 1 - Math.exp(-elapsedSec / 0.4);
        this.endedLevel += alpha * (level - this.endedLevel);
      }
    }

    this.previousTail = level;
    this.pluckPeak = Math.max(this.pluckPeak, envelope.headRms, level);

    if (envelope.clippingRatio > 0.18) {
      return this.reject('too-noisy', elapsedMs);
    }

    const hasCandidate =
      candidateHz !== null &&
      Number.isFinite(candidateHz) &&
      candidateHz > 0 &&
      Number.isFinite(candidateConfidence) &&
      candidateConfidence >= 0 &&
      candidateConfidence <= 1;

    if (attack) {
      if (
        this.onsetAnchor !== null &&
        hasCandidate &&
        candidateConfidence >= Math.max(this.confidenceThreshold, 0.93) &&
        Math.abs((Math.log2(candidateHz!) - this.onsetAnchor) * 1200) <= 60 &&
        level >= Math.max(0.00025, this.noiseFloor * 2.5) &&
        level >= this.pluckPeak * 0.06
      ) {
        this.qualifyOnset(Math.log2(candidateHz!), this.onsetAnchor, elapsedMs);
      }
      return this.reject('unstable', elapsedMs);
    }

    if (hasCandidate) {
      const residual = level * Math.sqrt(Math.max(0, 1 - candidateConfidence) * 0.5);
      if (candidateConfidence >= 0.85) {
        this.noiseFloor = Math.min(this.noiseFloor, Math.max(residual, 0.00002));
      } else {
        this.updateNoise(residual, elapsedSec, 0.5);
      }
    } else if (this.sinceOnsetMs >= 140 || level < this.noiseFloor) {
      this.updateNoise(Math.min(level, 0.03), elapsedSec, 0.7);
    }

    const tracking = this.acceptedLog !== null;
    const absFloor = tracking ? 0.0002 : 0.0003;
    const noiseMargin = tracking ? 1.8 : 2.2;
    const relFloor = tracking ? 0.08 : 0.1;
    const aboveNoise = level >= Math.max(absFloor, this.noiseFloor * noiseMargin);
    const decayed = level < this.pluckPeak * relFloor;
    const cleanContinuation =
      tracking &&
      hasCandidate &&
      candidateConfidence >= 0.92 &&
      this.decayAnchor !== null &&
      Math.abs((Math.log2(candidateHz!) - this.decayAnchor) * 1200) <= 8;

    if (!aboveNoise || (decayed && !cleanContinuation) || this.ended) {
      if (tracking || level < this.pluckPeak * 0.08) {
        if (!this.ended) this.endedLevel = level;
        this.ended = true;
      }
      return this.reject('weak-signal', elapsedMs);
    }

    if (!hasCandidate) {
      return this.reject('too-noisy', elapsedMs);
    }

    const relativeLevel = level / Math.max(this.pluckPeak, 1e-12);
    const requiredConfidence =
      relativeLevel < 0.25
        ? Math.max(this.confidenceThreshold, 0.94)
        : !tracking
          ? Math.max(this.confidenceThreshold, 0.88)
          : this.confidenceThreshold;

    if (candidateConfidence < requiredConfidence) {
      return this.reject('too-noisy', elapsedMs);
    }

    const logHz = Math.log2(candidateHz!);

    if (this.onsetAnchor !== null) {
      if (this.qualifyOnset(logHz, this.onsetAnchor, elapsedMs)) {
        const changed = Math.abs((logHz - this.onsetAnchor) * 1200) > 60;
        return this.accept(logHz, changed, relativeLevel);
      }
      return this.reject('unstable', elapsedMs);
    }

    if (this.acceptedLog !== null) {
      const allowance = 14 + 240 * elapsedSec;
      if (Math.abs((logHz - this.acceptedLog) * 1200) <= allowance) {
        this.challenger = null;
        return this.accept(logHz, false, relativeLevel);
      }
      if (this.challenge(logHz, elapsedMs)) {
        return this.accept(logHz, true, relativeLevel);
      }
      return this.reject('unstable', elapsedMs);
    }

    if (this.acquisition && agreementMatches(this.acquisition, logHz)) {
      this.acquisition.logHz = logHz;
      this.acquisition.elapsedMs += elapsedMs;
      this.acquisition.count++;
      if (agreementSettled(this.acquisition)) {
        return this.accept(logHz, true, relativeLevel);
      }
      this.challenger = null;
    } else if (!this.acquisition) {
      this.acquisition = { logHz, elapsedMs, count: 1 };
    } else if (this.challenge(logHz, elapsedMs)) {
      return this.accept(logHz, true, relativeLevel);
    }

    return this.reject('unstable', elapsedMs);
  }

  private beginEpoch(peak: number): void {
    this.pluckPeak = peak;
    this.ended = false;
    this.endedLevel = 0;
    this.acceptedLog = null;
    this.decayAnchor = null;
    this.acquisition = null;
    this.challenger = null;
    this.rejectedMs = 0;
    this.sinceOnsetMs = 0;
    this.newEpoch = true;
    this.onsetFloor = null;
    this.onsetAnchor = null;
  }

  private updateNoise(noise: number, elapsedSec: number, tau: number): void {
    const alpha = 1 - Math.exp(-elapsedSec / tau);
    this.noiseFloor += alpha * (Math.max(noise, 0.00002) - this.noiseFloor);
  }

  private challenge(logHz: number, elapsedMs: number): boolean {
    if (this.challenger && agreementMatches(this.challenger, logHz)) {
      this.challenger.logHz = logHz;
      this.challenger.elapsedMs += elapsedMs;
      this.challenger.count++;
    } else {
      this.challenger = { logHz, elapsedMs, count: 1 };
    }
    return agreementSettled(this.challenger);
  }

  private qualifyOnset(logHz: number, anchor: number, elapsedMs: number): boolean {
    if (this.acquisition && agreementMatches(this.acquisition, logHz)) {
      this.acquisition.logHz = logHz;
      this.acquisition.elapsedMs += elapsedMs;
      this.acquisition.count++;
      this.challenger = null;
      return agreementSettledOnset(this.acquisition, anchor);
    }
    if (!this.acquisition) {
      this.acquisition = { logHz, elapsedMs, count: 1 };
      return false;
    }
    if (this.challenger && agreementMatches(this.challenger, logHz)) {
      this.challenger.logHz = logHz;
      this.challenger.elapsedMs += elapsedMs;
      this.challenger.count++;
    } else {
      this.challenger = { logHz, elapsedMs, count: 1 };
    }
    return agreementSettledOnset(this.challenger, anchor);
  }

  private accept(logHz: number, reset: boolean, relativeLevel: number): SignalDecision {
    this.acceptedLog = logHz;
    if (relativeLevel >= 0.25) this.decayAnchor = logHz;
    this.acquisition = null;
    this.challenger = null;
    this.onsetAnchor = null;
    this.rejectedMs = 0;
    const resetHistory = reset || this.newEpoch;
    this.newEpoch = false;
    const newPluck = this.onsetFloor !== null;
    this.onsetFloor = null;
    return { kind: 'accepted', resetHistory, newPluck };
  }

  private reject(
    kind: 'no-signal' | 'weak-signal' | 'too-noisy' | 'unstable',
    elapsedMs: number,
  ): SignalDecision {
    this.rejectedMs += elapsedMs;
    if (this.rejectedMs >= 240 && (this.acceptedLog !== null || kind !== 'unstable')) {
      this.acceptedLog = null;
      this.acquisition = null;
      this.challenger = null;
      this.newEpoch = true;
      this.onsetFloor = null;
      this.onsetAnchor = null;
    }
    return { kind };
  }
}

/**
 * 5-frame rolling median + velocity-adaptive log-Hz EMA smoother.
 * Rejects lone/double-frame beat glitches while tracking fast peg turns and
 * holding calm during sustain at 60 Hz.
 */
export class FrequencySmoother {
  private readonly values = new Float64Array(5);
  private readonly sorted = new Float64Array(5);
  private length = 0;
  private next = 0;
  private alpha: number;
  private smoothedLog: number | null = null;

  constructor(alpha = 0.24) {
    this.alpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0.24;
  }

  setAlpha(alpha: number): void {
    this.alpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0.24;
  }

  update(frequencyHz: number): number | null {
    if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) return null;
    this.values[this.next] = Math.log2(frequencyHz);
    this.next = (this.next + 1) % 5;
    if (this.length < 5) this.length++;

    for (let i = 0; i < this.length; i++) this.sorted[i] = this.values[i]!;
    // Insertion sort on <= 5 elements (zero allocation)
    for (let i = 1; i < this.length; i++) {
      const key = this.sorted[i]!;
      let j = i - 1;
      while (j >= 0 && this.sorted[j]! > key) {
        this.sorted[j + 1] = this.sorted[j]!;
        j--;
      }
      this.sorted[j + 1] = key;
    }

    const median =
      this.length % 2 === 0
        ? (this.sorted[this.length / 2 - 1]! + this.sorted[this.length / 2]!) * 0.5
        : this.sorted[(this.length - 1) >> 1]!;

    let nextLog: number;
    if (this.smoothedLog === null) {
      nextLog = median;
    } else {
      const deltaCents = Math.abs((median - this.smoothedLog) * 1200);
      if (deltaCents >= 35) {
        nextLog = median;
      } else {
        const adaptiveAlpha =
          deltaCents >= 10
            ? Math.max(this.alpha, 0.48)
            : deltaCents >= 3
              ? Math.max(0.18, Math.min(0.3, this.alpha))
              : Math.min(this.alpha, 0.12);
        nextLog = this.smoothedLog + adaptiveAlpha * (median - this.smoothedLog);
      }
    }
    this.smoothedLog = nextLog;
    return Math.pow(2, nextLog);
  }

  reset(): void {
    this.length = 0;
    this.next = 0;
    this.smoothedLog = null;
  }
}
