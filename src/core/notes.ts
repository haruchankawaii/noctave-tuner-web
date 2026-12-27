const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const NOTE_LOOKUP: Record<string, number> = {
  C: 0,
  'C#': 1,
  DB: 1,
  D: 2,
  'D#': 3,
  EB: 3,
  E: 4,
  F: 5,
  'F#': 6,
  GB: 6,
  G: 7,
  'G#': 8,
  AB: 8,
  A: 9,
  'A#': 10,
  BB: 10,
  B: 11,
};

export function midiToFrequency(midi: number, referenceHz = 440): number {
  return referenceHz * Math.pow(2, (midi - 69) / 12);
}

export function centsBetween(measuredHz: number, targetHz: number): number {
  return 1200 * Math.log2(measuredHz / targetHz);
}

export function formatMidiNote(midi: number, preferFlats = false): string {
  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  return `${(preferFlats ? FLATS : SHARPS)[pc]}${octave}`;
}

export function frequencyToNote(
  hz: number,
  referenceHz = 440,
): { midi: number; cents: number; targetHz: number } {
  const exactMidi = 69 + 12 * Math.log2(hz / referenceHz);
  const midi = Math.round(exactMidi);
  const targetHz = midiToFrequency(midi, referenceHz);
  return { midi, cents: centsBetween(hz, targetHz), targetHz };
}

export function parseNoteToMidi(text: string): number | null {
  const trimmed = text.trim();
  const match = /^([A-Ga-g])([#bB]?)(-?\d)$/.exec(trimmed);
  if (!match) return null;
  const letter = match[1]!.toUpperCase();
  const accidental = match[2] ? match[2].toUpperCase() : '';
  const octave = Number.parseInt(match[3]!, 10);
  const pc = NOTE_LOOKUP[letter + accidental];
  if (pc === undefined || octave < -1 || octave > 9) return null;
  const midi = (octave + 1) * 12 + pc;
  return midi >= 0 && midi <= 127 ? midi : null;
}

export function compactTargetNumber(label: string): string {
  const sep = label.indexOf(' · ');
  if (sep !== -1) {
    const course = label.slice(0, sep);
    const suffix = label.slice(sep + 3);
    const short =
      suffix === 'oct'
        ? 'o'
        : suffix === 'main'
          ? 'm'
          : suffix === '1'
            ? 'a'
            : suffix === '2'
              ? 'b'
              : suffix;
    return `${course}${short}`;
  }
  return label;
}
