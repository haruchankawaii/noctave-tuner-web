import { midiToFrequency } from '../core/notes';
import { detectionProfile, type PresetChoice } from '../core/presets';
import type { PitchMeasurement } from '../core/pro';
import { type SessionReading, type StringState, TunerSession, type TunerStatus } from '../core/session';
import { acRms, YinDetector } from '../dsp/yin';
import { envelopeFromFrame, FrequencySmoother, SignalQualityGate } from '../dsp/quality';
import workletUrl from './pitch-worklet?worker&url';

export interface LiveSnapshot {
  running: boolean;
  signalLevel: number;
  reading: SessionReading | null;
  states: readonly StringState[];
  lockedTarget: number | null;
  measurement: PitchMeasurement | null;
  measuredPerString: (PitchMeasurement | null)[];
  error: string | null;
  source: string;
}

type WorkletMessage =
  | {
      kind: 'accepted';
      rawHz: number;
      smoothedHz: number;
      confidence: number;
      signalLevel: number;
      elapsedMs: number;
      resetHistory: boolean;
      newPluck: boolean;
    }
  | {
      kind: 'rejected';
      status: TunerStatus;
      signalLevel: number;
      elapsedMs: number;
    };

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private fallbackAnalyser: AnalyserNode | null = null;
  private fallbackRaf = 0;

  private choice: PresetChoice;
  private referenceHz = 440;
  private toleranceCents = 3;
  private autoAdvance = true;

  private session: TunerSession;
  private recent: { hz: number; conf: number }[] = [];
  private measuredPerString: (PitchMeasurement | null)[] = [];
  private interruptedMs = 0;
  private mutedUntil = 0;

  private running = false;
  private snapshot: LiveSnapshot;
  private readonly onUpdate: (snapshot: LiveSnapshot) => void;

  constructor(
    initialChoice: PresetChoice,
    referenceHz: number,
    toleranceCents: number,
    autoAdvance: boolean,
    onUpdate: (snapshot: LiveSnapshot) => void,
  ) {
    this.choice = initialChoice;
    this.referenceHz = referenceHz;
    this.toleranceCents = toleranceCents;
    this.autoAdvance = autoAdvance;
    this.onUpdate = onUpdate;
    this.session = this.createSession();
    this.measuredPerString = initialChoice.targets.map(() => null);
    this.snapshot = this.makeSnapshot(null, 0, null, null, 'Microphone off');
  }

  get currentSnapshot(): LiveSnapshot {
    return this.snapshot;
  }

  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  private computeBounds(): {
    minHz: number;
    maxHz: number;
    windowMs: number;
    confidenceThreshold: number;
    smoothingFactor: number;
  } {
    const profile = detectionProfile(this.choice.instrument);
    let minHz = profile.minHz;
    let maxHz = profile.maxHz;
    for (const target of this.choice.targets) {
      const hz = midiToFrequency(target.midi, this.referenceHz);
      minHz = Math.min(minHz, hz * 0.8);
      maxHz = Math.max(maxHz, hz * 2.2);
    }
    return {
      minHz: Math.max(16, minHz),
      maxHz: Math.min(5000, maxHz),
      windowMs: profile.windowMs,
      confidenceThreshold: profile.confidenceThreshold,
      smoothingFactor: profile.smoothingFactor,
    };
  }

  private createSession(): TunerSession {
    const profile = detectionProfile(this.choice.instrument);
    return new TunerSession(this.choice.targets, {
      referenceHz: this.referenceHz,
      toleranceCents: this.toleranceCents,
      confidenceThreshold: profile.confidenceThreshold,
      hysteresisCents: 15,
      tunedFrames: 3,
      autoAdvance: this.autoAdvance,
    });
  }

  configure(
    choice: PresetChoice,
    referenceHz: number,
    toleranceCents: number,
    autoAdvance: boolean,
    keepLock = false,
  ): void {
    const prevLock = keepLock ? this.session.lockedTargetIndex : null;
    this.choice = choice;
    this.referenceHz = referenceHz;
    this.toleranceCents = toleranceCents;
    this.autoAdvance = autoAdvance;
    this.session = this.createSession();
    if (prevLock !== null && prevLock < choice.targets.length) {
      this.session.selectTarget(prevLock);
    }
    this.recent = [];
    this.measuredPerString = choice.targets.map(() => null);
    this.interruptedMs = 0;

    if (this.workletNode) {
      const bounds = this.computeBounds();
      this.workletNode.port.postMessage({ type: 'config', ...bounds });
    }
    this.emit(this.makeSnapshot(null, 0, null, null, this.snapshot.source));
  }

  selectTarget(index: number | null): void {
    this.session.selectTarget(index);
    this.recent = [];
    this.interruptedMs = 0;
    this.workletNode?.port.postMessage({ type: 'reset' });
    this.emit(this.makeSnapshot(this.session.clearSignal('no-signal'), 0, null, null, this.snapshot.source));
  }

  resetProgress(): void {
    this.session.resetProgress();
    this.recent = [];
    this.measuredPerString = this.choice.targets.map(() => null);
    this.interruptedMs = 0;
    this.workletNode?.port.postMessage({ type: 'reset' });
    this.emit(this.makeSnapshot(null, 0, null, null, this.snapshot.source));
  }

  muteFor(ms: number): void {
    this.mutedUntil = performance.now() + ms;
    this.recent = [];
    this.workletNode?.port.postMessage({ type: 'mute', muteMs: ms });
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      const err = 'Microphone API unavailable. Open this page over HTTPS.';
      this.emit(this.makeSnapshot(null, 0, null, err, 'Unavailable'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 1 },
        },
        video: false,
      });

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = this.ctx ?? new AudioCtx({ latencyHint: 'interactive' });
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      this.ctx = ctx;
      this.stream = stream;

      const source = ctx.createMediaStreamSource(stream);
      this.sourceNode = source;

      const trackLabel = stream.getAudioTracks()[0]?.label || 'Microphone';
      const sourceDesc = `${trackLabel} · ${ctx.sampleRate} Hz · local only`;

      if (ctx.audioWorklet) {
        await ctx.audioWorklet.addModule(workletUrl);
        const worklet = new AudioWorkletNode(ctx, 'noctave-pitch-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        const silent = ctx.createGain();
        silent.gain.value = 0;
        source.connect(worklet);
        worklet.connect(silent);
        silent.connect(ctx.destination);
        this.workletNode = worklet;
        this.silentGain = silent;

        const bounds = this.computeBounds();
        worklet.port.postMessage({ type: 'config', ...bounds });
        worklet.port.onmessage = (ev: MessageEvent<WorkletMessage>) => {
          this.handlePitchMessage(ev.data, sourceDesc);
        };
      } else {
        this.startAnalyserFallback(ctx, source, sourceDesc);
      }

      this.running = true;
      this.emit(this.makeSnapshot(null, 0, null, null, sourceDesc));
    } catch (error) {
      this.stop();
      const name = error instanceof DOMException ? error.name : '';
      const message =
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Microphone permission denied. Allow microphone access in your browser site settings.'
          : name === 'NotFoundError'
            ? 'No microphone detected on this device.'
            : `Microphone error: ${error instanceof Error ? error.message : String(error)}`;
      this.emit(this.makeSnapshot(null, 0, null, message, 'Microphone off'));
    }
  }

  stop(): void {
    this.running = false;
    if (this.fallbackRaf) {
      cancelAnimationFrame(this.fallbackRaf);
      this.fallbackRaf = 0;
    }
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.fallbackAnalyser) {
      this.fallbackAnalyser.disconnect();
      this.fallbackAnalyser = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.recent = [];
    this.interruptedMs = 0;
    this.emit(this.makeSnapshot(this.session.clearSignal('no-signal'), 0, null, null, 'Microphone off'));
  }

  private startAnalyserFallback(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    sourceDesc: string,
  ): void {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);
    this.fallbackAnalyser = analyser;

    const buf = new Float32Array(analyser.fftSize);
    const bounds = this.computeBounds();
    const detector = new YinDetector(bounds.minHz, bounds.maxHz);
    detector.configure(bounds.minHz, bounds.maxHz, bounds.confidenceThreshold);
    const quality = new SignalQualityGate(bounds.confidenceThreshold);
    const smoother = new FrequencySmoother(bounds.smoothingFactor);
    let lastTs = performance.now();

    const tick = (now: number) => {
      if (!this.running || !this.fallbackAnalyser) return;
      const elapsedMs = Math.max(8, Math.min(60, now - lastTs));
      lastTs = now;
      if (now >= this.mutedUntil) {
        analyser.getFloatTimeDomainData(buf);
        const rms = acRms(buf);
        const signalLevel =
          rms > 5e-5 ? Math.max(0, Math.min(1, (20 * Math.log10(rms) + 66) / 60)) : 0;
        const pitch = detector.detect(buf, ctx.sampleRate);
        const env = envelopeFromFrame(buf);
        const hz = pitch.kind === 'detected' ? pitch.estimate.frequencyHz : null;
        const conf = pitch.kind === 'detected' ? pitch.estimate.confidence : 0;
        const dec = quality.observe(env, hz, conf, elapsedMs);
        if (dec.kind === 'accepted' && hz !== null) {
          if (dec.resetHistory) smoother.reset();
          const smoothedHz = smoother.update(hz) ?? hz;
          this.handlePitchMessage(
            {
              kind: 'accepted',
              rawHz: hz,
              smoothedHz,
              confidence: conf,
              signalLevel,
              elapsedMs,
              resetHistory: dec.resetHistory,
              newPluck: dec.newPluck,
            },
            sourceDesc,
          );
        } else {
          this.handlePitchMessage(
            { kind: 'rejected', status: dec.kind as TunerStatus, signalLevel, elapsedMs },
            sourceDesc,
          );
        }
      }
      this.fallbackRaf = requestAnimationFrame(tick);
    };
    this.fallbackRaf = requestAnimationFrame(tick);
  }

  private handlePitchMessage(msg: WorkletMessage, sourceDesc: string): void {
    if (!this.running) return;
    if (performance.now() < this.mutedUntil) return;

    if (msg.kind === 'accepted') {
      this.interruptedMs = 0;
      if (msg.resetHistory) this.recent = [];
      if (msg.newPluck && msg.resetHistory) {
        this.session.beginConfirmedNoteChange();
      } else if (msg.newPluck) {
        this.session.beginPluck();
      }
      if (this.recent.length >= 5) this.recent.shift();
      this.recent.push({ hz: msg.rawHz, conf: msg.confidence });
      const measurement = stableMeasurement(this.recent);
      const reading = this.session.observe(msg.smoothedHz, msg.confidence);
      const validMeas = reading.frequencyHz !== null ? measurement : null;
      if (
        reading.targetIndex !== null &&
        reading.cents !== null &&
        validMeas !== null &&
        Math.abs(reading.cents) <= 100
      ) {
        this.measuredPerString[reading.targetIndex] = validMeas;
      }
      this.emit(this.makeSnapshot(reading, msg.signalLevel, validMeas, null, sourceDesc));
      return;
    }

    this.recent = [];
    this.interruptedMs += msg.elapsedMs;
    const reading =
      msg.status === 'unstable' && this.interruptedMs <= 180
        ? this.session.interruptSignal(msg.status)
        : this.session.clearSignal(msg.status);
    this.emit(this.makeSnapshot(reading, msg.signalLevel, null, null, sourceDesc));
  }

  private makeSnapshot(
    reading: SessionReading | null,
    signalLevel: number,
    measurement: PitchMeasurement | null,
    error: string | null,
    source: string,
  ): LiveSnapshot {
    return {
      running: this.running,
      signalLevel,
      reading,
      states: [...this.session.stringStates],
      lockedTarget: this.session.lockedTargetIndex,
      measurement,
      measuredPerString: [...this.measuredPerString],
      error,
      source,
    };
  }

  private emit(snap: LiveSnapshot): void {
    this.snapshot = snap;
    this.onUpdate(snap);
  }
}

function stableMeasurement(recent: { hz: number; conf: number }[]): PitchMeasurement | null {
  if (recent.length < 5) return null;
  const hz = recent.map((r) => r.hz).sort((a, b) => a - b);
  const spread = 1200 * Math.log2(hz[4]! / hz[0]!);
  if (spread > 8) return null;
  const conf = Math.min(...recent.map((r) => r.conf));
  return {
    frequencyHz: hz[2]!,
    confidence: conf,
    uncertaintyCents: Math.max(1, spread / 2),
  };
}
