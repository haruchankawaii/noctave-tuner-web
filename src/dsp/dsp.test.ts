import { describe, expect, it } from 'vitest';
import headersPolicy from '../../public/_headers?raw';
import { centsBetween, formatMidiNote, midiToFrequency, parseNoteToMidi } from '../core/notes';
import { buildCustomChoice, builtInChoices, detectionProfile } from '../core/presets';
import { calculateTension, compareIntonation } from '../core/pro';
import { TunerSession } from '../core/session';
import { parseStoredData } from '../core/storage';
import { FirDecimator } from './decimator';
import { envelopeFromFrame, FrequencySmoother, SignalQualityGate } from './quality';
import { YinDetector } from './yin';

function sine(hz: number, sr: number, durationSec: number, amp = 0.5): Float32Array {
  const len = Math.round(sr * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  }
  return out;
}

describe('YinDetector FFT-YIN', () => {
  it('tracks bass B0 through violin E6 within 3 cents across sample rates', () => {
    for (const sr of [16000, 44100, 48000]) {
      const yin = new YinDetector(25, 1500);
      yin.configure(25, 1500, 0.85);
      for (const hz of [30.8677, 41.2034, 82.4069, 110, 146.8324, 196, 246.9417, 329.6276, 440, 1318.51]) {
        const res = yin.detect(sine(hz, sr, 0.16), sr);
        expect(res.kind).toBe('detected');
        if (res.kind === 'detected') {
          expect(Math.abs(centsBetween(res.estimate.frequencyHz, hz))).toBeLessThan(3);
        }
      }
    }
  });

  it('recovers weak fundamental low-E without octave-up error', () => {
    const sr = 48000;
    const hz = 82.4069;
    const buf = new Float32Array(6000);
    for (let i = 0; i < buf.length; i++) {
      const p = (2 * Math.PI * hz * i) / sr;
      buf[i] = 0.12 * Math.sin(p) + 0.72 * Math.sin(p * 2);
    }
    const yin = new YinDetector(45, 1400);
    yin.configure(45, 1400, 0.83);
    const res = yin.detect(buf, sr);
    expect(res.kind).toBe('detected');
    if (res.kind === 'detected') {
      expect(Math.abs(centsBetween(res.estimate.frequencyHz, hz))).toBeLessThan(2.5);
    }
  });

  it('locks onto high E4 with +200c inharmonic resonance rather than jumping +200c', () => {
    const sr = 24000;
    const e4 = 329.6276;
    const resHz = e4 * Math.pow(2, 200 / 1200);
    const buf = new Float32Array(1920);
    for (let i = 0; i < buf.length; i++) {
      const t = i / sr;
      const p = 2 * Math.PI * e4 * t;
      buf[i] = 0.55 * Math.sin(p) + 0.35 * Math.sin(p * 2) + 0.2 * Math.sin(p * 3) + 0.24 * Math.sin(2 * Math.PI * resHz * t);
    }
    const yin = new YinDetector(55, 1400);
    yin.configure(55, 1400, 0.83);
    const res = yin.detect(buf, sr);
    expect(res.kind).toBe('detected');
    if (res.kind === 'detected') {
      expect(Math.abs(centsBetween(res.estimate.frequencyHz, e4))).toBeLessThan(15);
    }
  });

  it('rejects white noise and silence cleanly', () => {
    const yin = new YinDetector(55, 1400);
    expect(yin.detect(new Float32Array(2048), 48000).kind).toBe('no-signal');
    let seed = 1234567;
    const noise = new Float32Array(4096);
    for (let i = 0; i < noise.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noise[i] = ((seed >>> 8) / 8388607.5 - 1) * 0.25;
    }
    const r = yin.detect(noise, 48000);
    expect(r.kind).not.toBe('detected');
  });
});

describe('FirDecimator + QualityGate + Smoother 60Hz Pipeline', () => {
  it('decimates 48kHz to 16kHz cleanly without pitch drift', () => {
    const dec = new FirDecimator(48000, 16000);
    expect(dec.outputSampleRate).toBe(16000);
    const src = sine(82.4069, 48000, 0.2);
    const out: number[] = [];
    for (let i = 0; i < src.length; i++) {
      const s = dec.push(src[i]!);
      if (s !== null) out.push(s);
    }
    const yin = new YinDetector(45, 1400);
    const res = yin.detect(new Float32Array(out), 16000);
    expect(res.kind).toBe('detected');
    if (res.kind === 'detected') {
      expect(Math.abs(centsBetween(res.estimate.frequencyHz, 82.4069))).toBeLessThan(2);
    }
  });

  it('rejects lone octave glitches while tracking 60Hz peg turn smoothly', () => {
    const smoother = new FrequencySmoother(0.24);
    for (let i = 0; i < 5; i++) smoother.update(110);
    expect(Math.abs((smoother.update(220) ?? 0) - 110)).toBeLessThan(0.05);

    const gate = new SignalQualityGate(0.83);
    const sr = 16000;
    const frameLen = 1280;
    const hop = 266;
    const elapsedMs = (hop * 1000) / sr;
    const baseHz = 146.8324;
    const total = Math.round(sr * 1.1);
    const audio = new Float32Array(total);
    let phase = 0;
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const hz = baseHz * Math.pow(2, (-45 + 55 * t) / 1200);
      phase += (2 * Math.PI * hz) / sr;
      const env = (1 - Math.exp(-t / 0.01)) * Math.exp(-t / 1.4);
      audio[i] = env * (0.3 * Math.sin(phase) + 0.2 * Math.sin(phase * 2));
    }
    const yin = new YinDetector(55, 1400);
    yin.configure(55, 1400, 0.83);
    const s = new FrequencySmoother(0.24);
    let lastCents = -999;
    let live = 0;
    for (let start = 0; start + frameLen <= total; start += hop) {
      const frame = audio.subarray(start, start + frameLen);
      const p = yin.detect(frame, sr);
      const env = envelopeFromFrame(frame);
      const hz = p.kind === 'detected' ? p.estimate.frequencyHz : null;
      const conf = p.kind === 'detected' ? p.estimate.confidence : 0;
      const dec = gate.observe(env, hz, conf, elapsedMs);
      if (dec.kind === 'accepted' && hz !== null) {
        if (dec.resetHistory) s.reset();
        const sm = s.update(hz) ?? hz;
        lastCents = centsBetween(sm, baseHz);
        live++;
      }
    }
    expect(live).toBeGreaterThan(45);
    expect(lastCents).toBeGreaterThan(5);
  });
});

describe('Core Presets, Session & Setup Math', () => {
  it('provides 60+ valid built-in tunings covering every instrument range', () => {
    const choices = builtInChoices();
    expect(choices.length).toBeGreaterThan(60);
    const ids = new Set<string>();
    for (const c of choices) {
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      const prof = detectionProfile(c.instrument);
      for (const t of c.targets) {
        const hz = midiToFrequency(t.midi, 440);
        expect(hz).toBeGreaterThanOrEqual(prof.minHz);
        expect(hz).toBeLessThanOrEqual(prof.maxHz);
      }
    }
  });

  it('handles notes, session locks, intonation, and tension accurately', () => {
    expect(parseNoteToMidi('E2')).toBe(40);
    expect(parseNoteToMidi('F#3')).toBe(54);
    expect(formatMidiNote(46, true)).toBe('Bb2');

    const eStd = builtInChoices().find((c) => c.id === 'electric-guitar-6-e-standard')!;
    const session = new TunerSession(eStd.targets, {
      referenceHz: 440,
      toleranceCents: 3,
      confidenceThreshold: 0.83,
      hysteresisCents: 15,
      tunedFrames: 3,
      autoAdvance: true,
    });
    for (let i = 0; i < 3; i++) {
      session.observe(82.4069, 0.99);
    }
    expect(session.stringStates[0]).toBe('tuned');

    const inton = compareIntonation(
      { frequencyHz: 82.41, confidence: 0.99, uncertaintyCents: 1 },
      { frequencyHz: 165.6, confidence: 0.99, uncertaintyCents: 1 },
      3,
    );
    expect(inton.action).toBe('lengthen');

    const tens = calculateTension(25.5, 82.41, 0.006725, false);
    expect(typeof tens).not.toBe('string');
    if (typeof tens !== 'string') {
      expect(tens.poundsForce).toBeGreaterThan(15);
      expect(tens.poundsForce).toBeLessThan(20);
    }
  });
});

describe('Security Policy & Storage Sanitization', () => {
  it('fails closed on corrupted, oversized, or hostile localStorage payloads', () => {
    expect(parseStoredData('{not valid json').selectedPresetId).toBe('electric-guitar-6-e-standard');
    expect(parseStoredData('x'.repeat(300_000)).profiles).toEqual([]);

    const hostile = JSON.stringify({
      selectedPresetId: '<img src=x onerror=alert(1)>',
      settings: {
        referenceHz: 99999,
        toleranceCents: -5,
        preferFlats: 'yes',
        __proto__: { polluted: true },
      },
      favorites: ['valid-id', '../etc/passwd', '<script>'],
      customChoices: [
        {
          id: 'bad id with spaces',
          title: 'Drop C',
          instrument: 'electric-guitar-6',
          targets: [{ label: '1', midi: 40 }],
        },
        {
          id: 'custom-ok',
          title: '  Drop C  ',
          instrument: '../../evil',
          targets: [
            { label: '6', midi: 36 },
            { label: 'out', midi: 999 },
          ],
        },
      ],
      profiles: [
        { id: 'bad"id', name: 'Bad', presetId: 'x', referenceHz: 440 },
        { id: 'prof-1', name: 'Strat', presetId: 'bad<>id', referenceHz: 100, notes: 'x'.repeat(500) },
      ],
      historyCount: -42,
    });

    const parsed = parseStoredData(hostile);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parsed.selectedPresetId).toBe('electric-guitar-6-e-standard');
    expect(parsed.settings.referenceHz).toBe(500);
    expect(parsed.settings.toleranceCents).toBe(1);
    expect(parsed.settings.preferFlats).toBe(false);
    expect(parsed.favorites).toEqual(['valid-id']);
    expect(parsed.customChoices).toHaveLength(1);
    expect(parsed.customChoices[0]!.instrument).toBe('electric-guitar-6');
    expect(parsed.customChoices[0]!.targets).toEqual([{ label: '6', midi: 36 }]);
    expect(parsed.profiles).toHaveLength(1);
    expect(parsed.profiles[0]!.presetId).toBe('electric-guitar-6-e-standard');
    expect(parsed.profiles[0]!.referenceHz).toBe(380);
    expect(parsed.profiles[0]!.notes.length).toBe(240);
    expect(parsed.historyCount).toBe(0);
  });

  it('rejects malformed custom tuning inputs cleanly', () => {
    expect(typeof buildCustomChoice('c1', '', 'E2 A2', 'electric-guitar-6')).toBe('string');
    expect(typeof buildCustomChoice('c2', 'a'.repeat(61), 'E2 A2', 'electric-guitar-6')).toBe('string');
    expect(typeof buildCustomChoice('c3', 'Too Many', 'E2 '.repeat(17), 'electric-guitar-6')).toBe('string');
    expect(typeof buildCustomChoice('c4', 'Out Range', 'C9', 'electric-guitar-6')).toBe('string');
    expect(typeof buildCustomChoice('c5', 'Bad Note', 'XYZ', 'electric-guitar-6')).toBe('string');
  });

  it('enforces strict CSP, COOP, CORP, and Permissions-Policy in public/_headers', () => {
    expect(headersPolicy).toContain("script-src 'self';");
    expect(headersPolicy).toContain("worker-src 'self';");
    expect(headersPolicy).toContain("object-src 'none';");
    expect(headersPolicy).toContain("frame-ancestors 'none';");
    expect(headersPolicy).toContain("connect-src 'self';");
    expect(headersPolicy).toContain('upgrade-insecure-requests');
    expect(headersPolicy).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(headersPolicy).toContain('Cross-Origin-Resource-Policy: same-origin');
    expect(headersPolicy).toContain('X-Content-Type-Options: nosniff');
    expect(headersPolicy).toContain('X-Frame-Options: DENY');
    expect(headersPolicy).toContain('Permissions-Policy: microphone=(self)');
    expect(headersPolicy).not.toContain('unsafe-eval');
    expect(headersPolicy).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(headersPolicy).not.toMatch(/script-src[^;]*blob:/);
  });
});
