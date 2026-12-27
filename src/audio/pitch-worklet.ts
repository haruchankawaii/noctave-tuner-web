import { FirDecimator } from '../dsp/decimator';
import { envelopeFromFrame, FrequencySmoother, SignalQualityGate } from '../dsp/quality';
import { acRms, YinDetector } from '../dsp/yin';

interface WorkletConfigMessage {
  type: 'config';
  minHz: number;
  maxHz: number;
  windowMs: number;
  confidenceThreshold: number;
  smoothingFactor: number;
}

interface WorkletControlMessage {
  type: 'reset' | 'mute';
  muteMs?: number;
}

type InboundMessage = WorkletConfigMessage | WorkletControlMessage;

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;

declare const sampleRate: number;

class NoctavePitchProcessor extends AudioWorkletProcessor {
  private minHz = 55;
  private maxHz = 1400;
  private windowMs = 80;
  private confidenceThreshold = 0.83;
  private smoothingFactor = 0.24;

  private decimator: FirDecimator;
  private detector: YinDetector;
  private quality: SignalQualityGate;
  private smoother: FrequencySmoother;

  private frame: Float32Array;
  private frameLen = 0;
  private required = 1280;
  private hop = 266;
  private muteSamplesRemaining = 0;

  constructor() {
    super();
    const minRate = Math.max(16000, Math.ceil(this.maxHz * 12));
    this.decimator = new FirDecimator(sampleRate, minRate);
    this.detector = new YinDetector(this.minHz, this.maxHz);
    this.detector.configure(this.minHz, this.maxHz, this.confidenceThreshold);
    this.quality = new SignalQualityGate(this.confidenceThreshold);
    this.smoother = new FrequencySmoother(this.smoothingFactor);
    this.recomputeWindow();
    this.frame = new Float32Array(this.required);

    this.port.onmessage = (event: MessageEvent<InboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'config') {
        this.minHz = msg.minHz;
        this.maxHz = msg.maxHz;
        this.windowMs = msg.windowMs;
        this.confidenceThreshold = msg.confidenceThreshold;
        this.smoothingFactor = msg.smoothingFactor;
        const rate = Math.max(16000, Math.ceil(this.maxHz * 12));
        this.decimator = new FirDecimator(sampleRate, rate);
        this.detector.configure(this.minHz, this.maxHz, this.confidenceThreshold);
        this.quality.setConfidenceThreshold(this.confidenceThreshold);
        this.smoother.setAlpha(this.smoothingFactor);
        this.recomputeWindow();
        if (this.frame.length < this.required) {
          this.frame = new Float32Array(this.required);
        }
        this.resetState();
      } else if (msg.type === 'reset') {
        this.resetState();
      } else if (msg.type === 'mute') {
        const ms = Math.max(0, msg.muteMs ?? 0);
        this.muteSamplesRemaining = Math.round((sampleRate * ms) / 1000);
        this.resetState();
      }
    };
  }

  private recomputeWindow(): void {
    const rate = this.decimator.outputSampleRate;
    const cycles = Math.floor((rate * 3) / this.minHz);
    const prof = Math.floor((rate * this.windowMs) / 1000);
    this.required = Math.max(512, cycles, prof);
    this.hop = Math.max(128, Math.min(this.required >> 1, Math.floor(rate / 60)));
  }

  private resetState(): void {
    this.decimator.reset();
    this.quality.reset();
    this.smoother.reset();
    this.frameLen = 0;
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) return true;

    if (this.muteSamplesRemaining > 0) {
      this.muteSamplesRemaining = Math.max(0, this.muteSamplesRemaining - channel.length);
      return true;
    }

    const analysisRate = this.decimator.outputSampleRate;
    for (let i = 0; i < channel.length; i++) {
      const decimated = this.decimator.push(channel[i]!);
      if (decimated !== null) {
        this.frame[this.frameLen++] = decimated;
        if (this.frameLen >= this.required) {
          this.analyzeFrame(analysisRate);
          // Slide analysis window forward with zero allocation
          this.frame.copyWithin(0, this.hop, this.required);
          this.frameLen = this.required - this.hop;
        }
      }
    }
    return true;
  }

  private analyzeFrame(analysisRate: number): void {
    const elapsedMs = (this.hop * 1000) / analysisRate;
    const rms = acRms(this.frame, this.required);
    const signalLevel =
      rms > 5e-5 ? Math.max(0, Math.min(1, (20 * Math.log10(rms) + 66) / 60)) : 0;

    const pitch = this.detector.detect(this.frame, analysisRate, this.required);
    const envelope = envelopeFromFrame(this.frame, this.required);
    const candHz = pitch.kind === 'detected' ? pitch.estimate.frequencyHz : null;
    const candConf = pitch.kind === 'detected' ? pitch.estimate.confidence : 0;
    const decision = this.quality.observe(envelope, candHz, candConf, elapsedMs);

    if (decision.kind === 'accepted' && candHz !== null) {
      if (decision.resetHistory) this.smoother.reset();
      const smoothed = this.smoother.update(candHz) ?? candHz;
      this.port.postMessage({
        kind: 'accepted',
        rawHz: candHz,
        smoothedHz: smoothed,
        confidence: candConf,
        signalLevel,
        elapsedMs,
        resetHistory: decision.resetHistory,
        newPluck: decision.newPluck,
      });
      return;
    }

    const status =
      decision.kind === 'too-noisy' && pitch.kind === 'unstable' ? 'unstable' : decision.kind;
    this.port.postMessage({
      kind: 'rejected',
      status,
      signalLevel,
      elapsedMs,
    });
  }
}

registerProcessor('noctave-pitch-processor', NoctavePitchProcessor);
