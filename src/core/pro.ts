import { centsBetween } from './notes';

export interface PitchMeasurement {
  frequencyHz: number;
  confidence: number;
  uncertaintyCents: number;
}

export interface IntonationResult {
  deviationCents: number;
  uncertaintyCents: number;
  action: 'in-tune' | 'lengthen' | 'shorten' | 'retry';
  headline: string;
  guidance: string;
}

export function compareIntonation(
  open: PitchMeasurement,
  fretted12: PitchMeasurement,
  toleranceCents: number,
): IntonationResult {
  const expectedOctave = open.frequencyHz * 2;
  const deviationCents = centsBetween(fretted12.frequencyHz, expectedOctave);
  const uncertaintyCents = Math.hypot(open.uncertaintyCents, fretted12.uncertaintyCents);
  if (Math.abs(deviationCents) > 200 || uncertaintyCents > 6) {
    return {
      deviationCents,
      uncertaintyCents,
      action: 'retry',
      headline: 'Uncertain reading · measure again',
      guidance: 'Play the open string and the 12th fret cleanly at moderate pick strength.',
    };
  }
  if (Math.abs(deviationCents) <= toleranceCents) {
    return {
      deviationCents,
      uncertaintyCents,
      action: 'in-tune',
      headline: '✓ Intonation within tolerance',
      guidance: '12th fret matches the open octave.',
    };
  }
  if (deviationCents > 0) {
    return {
      deviationCents,
      uncertaintyCents,
      action: 'lengthen',
      headline: '→ Lengthen saddle',
      guidance: '12th fret is sharp. Move the saddle away from the nut, retune open, and recheck.',
    };
  }
  return {
    deviationCents,
    uncertaintyCents,
    action: 'shorten',
    headline: '← Shorten saddle',
    guidance: '12th fret is flat. Move the saddle toward the nut, retune open, and recheck.',
  };
}

export interface TensionResult {
  newtons: number;
  poundsForce: number;
}

export function calculateTension(
  scaleInches: number,
  frequencyHz: number,
  rawWeight: number,
  imperialLbPerIn: boolean,
): TensionResult | string {
  if (!Number.isFinite(scaleInches) || scaleInches <= 5 || scaleInches > 60) {
    return 'Scale length must be between 5 and 60 inches.';
  }
  if (!Number.isFinite(frequencyHz) || frequencyHz < 16 || frequencyHz > 5000) {
    return 'Frequency must be between 16 and 5000 Hz.';
  }
  if (!Number.isFinite(rawWeight) || rawWeight <= 0 || rawWeight > 1) {
    return 'Unit weight must be a positive number.';
  }
  const scaleM = scaleInches * 0.0254;
  // 1 lb/in = 0.45359237 kg / 0.0254 m = 17.8579673 kg/m
  const linearMassKgPerM = imperialLbPerIn ? rawWeight * 17.8579673228 : rawWeight;
  const newtons = linearMassKgPerM * Math.pow(2 * scaleM * frequencyHz, 2);
  const poundsForce = newtons / 4.4482216153;
  return { newtons, poundsForce };
}
