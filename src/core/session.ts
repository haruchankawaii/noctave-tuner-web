import { centsBetween, frequencyToNote, midiToFrequency } from './notes';
import type { TuningTarget } from './presets';

export type StringState = 'untouched' | 'active' | 'flat' | 'sharp' | 'tuned';
export type TunerStatus =
  | 'no-signal'
  | 'weak-signal'
  | 'too-noisy'
  | 'unstable'
  | 'flat'
  | 'sharp'
  | 'in-tune';

export interface SessionConfig {
  referenceHz: number;
  toleranceCents: number;
  confidenceThreshold: number;
  hysteresisCents: number;
  tunedFrames: number;
  autoAdvance: boolean;
}

export interface SessionReading {
  targetIndex: number | null;
  midi: number | null;
  frequencyHz: number | null;
  targetFrequencyHz: number | null;
  cents: number | null;
  confidence: number;
  status: TunerStatus;
  isComplete: boolean;
}

export class TunerSession {
  private targets: TuningTarget[];
  private config: SessionConfig;
  private states: StringState[];
  private activeTarget: number | null = null;
  private manualTarget: number | null = null;
  private guidedTarget: number | null = null;
  private awaitingFrom: number | null = null;
  private switchCandidate: { idx: number; frames: number } | null = null;
  private confirmedOnsetSwitch = false;
  private streak = 0;
  private chromaticMidi: number | null = null;

  constructor(targets: TuningTarget[], config: SessionConfig) {
    this.targets = targets;
    this.config = { ...config };
    this.states = targets.map(() => 'untouched');
  }

  get stringStates(): readonly StringState[] {
    return this.states;
  }

  get lockedTargetIndex(): number | null {
    return this.manualTarget;
  }

  isComplete(): boolean {
    return this.states.length > 0 && this.states.every((s) => s === 'tuned');
  }

  selectTarget(index: number | null): void {
    if (index !== null && (index < 0 || index >= this.targets.length)) return;
    this.manualTarget = index;
    this.guidedTarget = null;
    this.awaitingFrom = null;
    this.switchCandidate = null;
    this.confirmedOnsetSwitch = false;
    this.activeTarget = index;
    this.streak = 0;
    this.chromaticMidi = null;
  }

  resetProgress(): void {
    this.states.fill('untouched');
    this.activeTarget = this.manualTarget;
    this.guidedTarget = null;
    this.awaitingFrom = null;
    this.switchCandidate = null;
    this.confirmedOnsetSwitch = false;
    this.chromaticMidi = null;
    this.streak = 0;
  }

  beginPluck(): void {
    this.awaitingFrom = null;
    this.switchCandidate = null;
  }

  beginConfirmedNoteChange(): void {
    this.awaitingFrom = null;
    this.switchCandidate = null;
    this.confirmedOnsetSwitch = true;
  }

  clearSignal(status: TunerStatus): SessionReading {
    this.streak = 0;
    this.switchCandidate = null;
    this.confirmedOnsetSwitch = false;
    if (status === 'no-signal' || status === 'weak-signal') {
      this.awaitingFrom = null;
    }
    this.chromaticMidi = null;
    return this.emptyReading(status);
  }

  interruptSignal(status: TunerStatus): SessionReading {
    this.switchCandidate = null;
    return this.emptyReading(status);
  }

  private emptyReading(status: TunerStatus): SessionReading {
    return {
      targetIndex: this.manualTarget ?? this.activeTarget ?? this.guidedTarget,
      midi: null,
      frequencyHz: null,
      targetFrequencyHz: null,
      cents: null,
      confidence: 0,
      status,
      isComplete: this.isComplete(),
    };
  }

  observe(frequencyHz: number, confidence: number): SessionReading {
    if (!Number.isFinite(frequencyHz) || frequencyHz <= 0 || confidence < this.config.confidenceThreshold) {
      return this.clearSignal('too-noisy');
    }

    let targetIndex: number | null = null;
    let midi: number;
    let targetFrequencyHz: number;

    if (this.targets.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.targets.length; i++) {
        const hz = midiToFrequency(this.targets[i]!.midi, this.config.referenceHz);
        const dist = Math.abs(centsBetween(frequencyHz, hz));
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }

      if (this.manualTarget !== null) {
        targetIndex = this.manualTarget;
      } else if (this.guidedTarget !== null) {
        const guidedHz = midiToFrequency(this.targets[this.guidedTarget]!.midi, this.config.referenceHz);
        const guidedDist = Math.abs(centsBetween(frequencyHz, guidedHz));
        if (this.awaitingFrom !== null) {
          const prevHz = midiToFrequency(this.targets[this.awaitingFrom]!.midi, this.config.referenceHz);
          const prevDist = Math.abs(centsBetween(frequencyHz, prevHz));
          if (prevDist < 100 && prevDist <= guidedDist) {
            this.streak = 0;
            return this.emptyReading('no-signal');
          }
        }
        this.awaitingFrom = null;
        targetIndex = bestDist + this.config.hysteresisCents >= guidedDist ? this.guidedTarget : bestIdx;
      } else if (this.activeTarget !== null) {
        const prevHz = midiToFrequency(this.targets[this.activeTarget]!.midi, this.config.referenceHz);
        const prevDist = Math.abs(centsBetween(frequencyHz, prevHz));
        targetIndex = bestDist + this.config.hysteresisCents >= prevDist ? this.activeTarget : bestIdx;
      } else {
        targetIndex = bestIdx;
      }

      midi = this.targets[targetIndex]!.midi;
      targetFrequencyHz = midiToFrequency(midi, this.config.referenceHz);
    } else {
      const n = frequencyToNote(frequencyHz, this.config.referenceHz);
      if (this.chromaticMidi !== null) {
        const prevHz = midiToFrequency(this.chromaticMidi, this.config.referenceHz);
        midi =
          Math.abs(n.cents) + this.config.hysteresisCents >= Math.abs(centsBetween(frequencyHz, prevHz))
            ? this.chromaticMidi
            : n.midi;
      } else {
        midi = n.midi;
      }
      targetFrequencyHz = midiToFrequency(midi, this.config.referenceHz);
    }

    const fastSwitch = this.confirmedOnsetSwitch;
    this.confirmedOnsetSwitch = false;
    if (
      !fastSwitch &&
      this.manualTarget === null &&
      this.activeTarget !== null &&
      targetIndex !== null &&
      this.activeTarget !== targetIndex &&
      this.targets[this.activeTarget]!.midi !== this.targets[targetIndex]!.midi
    ) {
      const frames =
        this.switchCandidate && this.switchCandidate.idx === targetIndex
          ? this.switchCandidate.frames + 1
          : 1;
      this.switchCandidate = { idx: targetIndex, frames };
      if (frames < 3) {
        return this.emptyReading('unstable');
      }
    }
    this.switchCandidate = null;

    if (this.activeTarget !== targetIndex || (targetIndex === null && this.chromaticMidi !== midi)) {
      this.streak = 0;
    }
    this.activeTarget = targetIndex;
    this.chromaticMidi = midi;

    const cents = centsBetween(frequencyHz, targetFrequencyHz);
    let status: TunerStatus;
    if (Math.abs(cents) <= this.config.toleranceCents) {
      this.streak++;
      status = this.streak >= this.config.tunedFrames ? 'in-tune' : 'unstable';
    } else {
      this.streak = 0;
      status = cents < 0 ? 'flat' : 'sharp';
    }

    if (targetIndex !== null) {
      this.states[targetIndex] =
        status === 'in-tune'
          ? 'tuned'
          : status === 'flat'
            ? 'flat'
            : status === 'sharp'
              ? 'sharp'
              : 'active';
    }

    const reading: SessionReading = {
      targetIndex,
      midi,
      frequencyHz,
      targetFrequencyHz,
      cents,
      confidence,
      status,
      isComplete: this.isComplete(),
    };

    if (status === 'in-tune' && this.config.autoAdvance && this.manualTarget === null && targetIndex !== null) {
      const next = this.states.findIndex((s) => s !== 'tuned');
      this.guidedTarget = next >= 0 ? next : null;
      this.awaitingFrom =
        this.guidedTarget !== null &&
        this.targets[targetIndex]!.midi === this.targets[this.guidedTarget]!.midi
          ? targetIndex
          : null;
    }

    return reading;
  }
}
