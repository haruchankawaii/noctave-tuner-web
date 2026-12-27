import { parseNoteToMidi } from './notes';

export const INSTRUMENT_KINDS = [
  'electric-guitar-6',
  'electric-guitar-7',
  'electric-guitar-8',
  'electric-guitar-9',
  'acoustic-guitar-6',
  'classical-guitar-6',
  'acoustic-guitar-12',
  'bass-4',
  'bass-5',
  'bass-6',
  'ukulele-soprano',
  'ukulele-concert',
  'ukulele-tenor',
  'ukulele-baritone',
  'violin',
  'viola',
  'cello',
  'double-bass',
  'mandolin',
  'banjo',
  'chromatic',
] as const;

export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

const INSTRUMENT_SET: ReadonlySet<string> = new Set(INSTRUMENT_KINDS);

export function isInstrumentKind(value: unknown): value is InstrumentKind {
  return typeof value === 'string' && INSTRUMENT_SET.has(value);
}

export interface DetectionProfile {
  minHz: number;
  maxHz: number;
  windowMs: number;
  confidenceThreshold: number;
  smoothingFactor: number;
}

export interface TuningTarget {
  label: string;
  midi: number;
}

export interface PresetChoice {
  id: string;
  title: string;
  instrument: InstrumentKind;
  instrumentShort: string;
  category: 'Guitar' | 'Bass' | 'Ukulele' | 'Other' | 'Custom';
  targets: TuningTarget[]; // empty for chromatic
  custom?: boolean;
}

export function shortInstrumentName(kind: InstrumentKind): string {
  const map: Record<InstrumentKind, string> = {
    'electric-guitar-6': 'Electric 6',
    'electric-guitar-7': 'Electric 7',
    'electric-guitar-8': 'Electric 8',
    'electric-guitar-9': 'Electric 9',
    'acoustic-guitar-6': 'Acoustic',
    'classical-guitar-6': 'Classical',
    'acoustic-guitar-12': '12-String',
    'bass-4': 'Bass 4',
    'bass-5': 'Bass 5',
    'bass-6': 'Bass 6',
    'ukulele-soprano': 'Uke Soprano',
    'ukulele-concert': 'Uke Concert',
    'ukulele-tenor': 'Uke Tenor',
    'ukulele-baritone': 'Uke Baritone',
    violin: 'Violin',
    viola: 'Viola',
    cello: 'Cello',
    'double-bass': 'Double Bass',
    mandolin: 'Mandolin',
    banjo: 'Banjo',
    chromatic: 'Chromatic',
  };
  return map[kind];
}

export function headstockVisualId(kind: InstrumentKind): string | null {
  switch (kind) {
    case 'ukulele-soprano':
    case 'ukulele-baritone':
      return 'ukulele-concert';
    case 'viola':
    case 'cello':
    case 'double-bass':
      return 'violin';
    case 'mandolin':
    case 'banjo':
    case 'chromatic':
      return null;
    default:
      return kind;
  }
}

export function isStripHeadstock(visualId: string | null): boolean {
  return (
    visualId === 'electric-guitar-6' ||
    visualId === 'electric-guitar-7' ||
    visualId === 'electric-guitar-8' ||
    visualId === 'electric-guitar-9' ||
    visualId === 'acoustic-guitar-12'
  );
}

export function detectionProfile(kind: InstrumentKind): DetectionProfile {
  const base: DetectionProfile = {
    minHz: 55,
    maxHz: 1400,
    windowMs: 80,
    confidenceThreshold: 0.83,
    smoothingFactor: 0.24,
  };
  switch (kind) {
    case 'electric-guitar-7':
      return { ...base, minHz: 38, windowMs: 96 };
    case 'electric-guitar-8':
      return { ...base, minHz: 28, windowMs: 128 };
    case 'electric-guitar-9':
      return { ...base, minHz: 22, windowMs: 148 };
    case 'acoustic-guitar-6':
    case 'acoustic-guitar-12':
    case 'classical-guitar-6':
      return { ...base, windowMs: 88, confidenceThreshold: 0.81, smoothingFactor: 0.22 };
    case 'bass-4':
    case 'bass-5':
    case 'bass-6':
    case 'double-bass':
      return {
        minHz: 25,
        maxHz: 600,
        windowMs: 144,
        confidenceThreshold: 0.83,
        smoothingFactor: 0.22,
      };
    case 'ukulele-soprano':
    case 'ukulele-concert':
    case 'ukulele-tenor':
      return { ...base, minHz: 150, maxHz: 1600, windowMs: 56, smoothingFactor: 0.26 };
    case 'ukulele-baritone':
      return { ...base, minHz: 100, windowMs: 64 };
    case 'violin':
    case 'mandolin':
      return { ...base, minHz: 150, maxHz: 2500, windowMs: 56, smoothingFactor: 0.28 };
    case 'viola':
      return { ...base, minHz: 110, maxHz: 2000, windowMs: 64, smoothingFactor: 0.26 };
    case 'cello':
      return { ...base, minHz: 50, maxHz: 1200, windowMs: 96 };
    case 'banjo':
      return { ...base, minHz: 100, maxHz: 2000, windowMs: 64 };
    case 'chromatic':
      return {
        minHz: 25,
        maxHz: 3500,
        windowMs: 128,
        confidenceThreshold: 0.83,
        smoothingFactor: 0.25,
      };
    default:
      return base;
  }
}

function categoryFor(kind: InstrumentKind): PresetChoice['category'] {
  if (kind.includes('guitar')) return 'Guitar';
  if (kind.startsWith('bass')) return 'Bass';
  if (kind.startsWith('ukulele')) return 'Ukulele';
  return 'Other';
}

function makePreset(kind: InstrumentKind, slug: string, title: string, midis: number[]): PresetChoice {
  return {
    id: `${kind}-${slug}`,
    title,
    instrument: kind,
    instrumentShort: shortInstrumentName(kind),
    category: categoryFor(kind),
    targets: midis.map((midi, i) => ({ label: String(midis.length - i), midi })),
  };
}

function makeShifted(
  kind: InstrumentKind,
  slug: string,
  title: string,
  base: number[],
  shift: number,
): PresetChoice {
  return makePreset(
    kind,
    slug,
    title,
    base.map((m) => m + shift),
  );
}

function makeCourses(
  kind: InstrumentKind,
  slug: string,
  title: string,
  pairs: [number, number][],
): PresetChoice {
  const targets: TuningTarget[] = [];
  pairs.forEach((pair, idx) => {
    const course = pairs.length - idx;
    pair.forEach((midi, sIdx) => {
      const label =
        pair[0] !== pair[1]
          ? midi === Math.max(pair[0], pair[1])
            ? `${course} · oct`
            : `${course} · main`
          : `${course} · ${sIdx + 1}`;
      targets.push({ label, midi });
    });
  });
  return {
    id: `${kind}-${slug}`,
    title,
    instrument: kind,
    instrumentShort: shortInstrumentName(kind),
    category: categoryFor(kind),
    targets,
  };
}

export function builtInChoices(): PresetChoice[] {
  const out: PresetChoice[] = [
    {
      id: 'chromatic',
      title: 'Chromatic',
      instrument: 'chromatic',
      instrumentShort: 'Chromatic',
      category: 'Other',
      targets: [],
    },
  ];

  const g6 = [40, 45, 50, 55, 59, 64];
  const dropD = [38, 45, 50, 55, 59, 64];
  for (const [slug, name, shift] of [
    ['e-standard', 'E Standard', 0],
    ['eb-standard', 'Eb Standard', -1],
    ['d-standard', 'D Standard', -2],
    ['c-sharp-standard', 'C# Standard', -3],
    ['c-standard', 'C Standard', -4],
  ] as const) {
    out.push(makeShifted('electric-guitar-6', slug, name, g6, shift));
  }
  for (const [slug, name, shift] of [
    ['drop-d', 'Drop D', 0],
    ['drop-c-sharp', 'Drop C#', -1],
    ['drop-c', 'Drop C', -2],
    ['drop-b', 'Drop B', -3],
    ['drop-a', 'Drop A', -5],
  ] as const) {
    out.push(makeShifted('electric-guitar-6', slug, name, dropD, shift));
  }
  for (const [slug, name, notes] of [
    ['dadgad', 'DADGAD', [38, 45, 50, 55, 57, 62]],
    ['open-d', 'Open D', [38, 45, 50, 54, 57, 62]],
    ['open-e', 'Open E', [40, 47, 52, 56, 59, 64]],
    ['open-g', 'Open G', [38, 43, 50, 55, 59, 62]],
    ['open-c', 'Open C', [36, 43, 48, 55, 60, 64]],
  ] as [string, string, number[]][]) {
    out.push(makePreset('electric-guitar-6', slug, name, notes));
  }

  const g7 = [35, 40, 45, 50, 55, 59, 64];
  for (const [slug, name, shift] of [
    ['b-standard', 'B Standard', 0],
    ['bb-standard', 'Bb Standard', -1],
    ['a-standard', 'A Standard', -2],
  ] as const) {
    out.push(makeShifted('electric-guitar-7', slug, name, g7, shift));
  }
  const dropA7 = [33, 40, 45, 50, 55, 59, 64];
  for (const [slug, name, shift] of [
    ['drop-a', 'Drop A', 0],
    ['drop-g-sharp', 'Drop G#', -1],
    ['drop-g', 'Drop G', -2],
    ['drop-f-sharp', 'Drop F#', -3],
  ] as const) {
    out.push(makeShifted('electric-guitar-7', slug, name, dropA7, shift));
  }

  const g8 = [30, 35, 40, 45, 50, 55, 59, 64];
  out.push(makePreset('electric-guitar-8', 'f-sharp-standard', 'F# Standard', g8));
  out.push(makeShifted('electric-guitar-8', 'e-standard', 'E Standard', g8, -2));
  const dropE8 = [28, 35, 40, 45, 50, 55, 59, 64];
  for (const [slug, name, shift] of [
    ['drop-e', 'Drop E', 0],
    ['drop-d-sharp', 'Drop D#', -1],
    ['drop-d', 'Drop D', -2],
  ] as const) {
    out.push(makeShifted('electric-guitar-8', slug, name, dropE8, shift));
  }

  const g9 = [25, 30, 35, 40, 45, 50, 55, 59, 64];
  out.push(makePreset('electric-guitar-9', 'c-sharp-standard', 'C# Standard', g9));
  out.push(makeShifted('electric-guitar-9', 'b-standard', 'B Standard', g9, -2));
  out.push(makePreset('electric-guitar-9', 'drop-b', 'Drop B', [23, 30, 35, 40, 45, 50, 55, 59, 64]));
  out.push(
    makeShifted('electric-guitar-9', 'drop-a', 'Drop A', [23, 30, 35, 40, 45, 50, 55, 59, 64], -2),
  );

  for (const [slug, name, notes] of [
    ['e-standard', 'E Standard', g6],
    ['eb-standard', 'Eb Standard', [39, 44, 49, 54, 58, 63]],
    ['d-standard', 'D Standard', [38, 43, 48, 53, 57, 62]],
    ['drop-d', 'Drop D', dropD],
    ['drop-c', 'Drop C', [36, 43, 48, 53, 57, 62]],
    ['dadgad', 'DADGAD', [38, 45, 50, 55, 57, 62]],
    ['open-d', 'Open D', [38, 45, 50, 54, 57, 62]],
    ['open-g', 'Open G', [38, 43, 50, 55, 59, 62]],
    ['open-c', 'Open C', [36, 43, 48, 55, 60, 64]],
  ] as [string, string, number[]][]) {
    out.push(makePreset('acoustic-guitar-6', slug, name, notes));
  }

  out.push(makePreset('classical-guitar-6', 'e-standard', 'E Standard', g6));
  out.push(makePreset('classical-guitar-6', 'drop-d', 'Drop D', dropD));

  out.push(
    makeCourses('acoustic-guitar-12', 'e-standard', 'E Standard · 6 courses', [
      [52, 40],
      [57, 45],
      [62, 50],
      [67, 55],
      [59, 59],
      [64, 64],
    ]),
  );
  out.push(
    makeCourses('acoustic-guitar-12', 'drop-d', 'Drop D · 6 courses', [
      [50, 38],
      [57, 45],
      [62, 50],
      [67, 55],
      [59, 59],
      [64, 64],
    ]),
  );

  const bass4 = [28, 33, 38, 43];
  for (const [slug, name, shift] of [
    ['e-standard', 'E Standard', 0],
    ['eb-standard', 'Eb Standard', -1],
    ['d-standard', 'D Standard', -2],
  ] as const) {
    out.push(makeShifted('bass-4', slug, name, bass4, shift));
  }
  const dropDBass = [26, 33, 38, 43];
  for (const [slug, name, shift] of [
    ['drop-d', 'Drop D', 0],
    ['drop-c', 'Drop C', -2],
    ['drop-b', 'Drop B', -3],
  ] as const) {
    out.push(makeShifted('bass-4', slug, name, dropDBass, shift));
  }
  out.push(makePreset('bass-5', 'b-standard', 'B Standard', [23, 28, 33, 38, 43]));
  out.push(makePreset('bass-5', 'drop-a', 'Drop A', [21, 28, 33, 38, 43]));
  out.push(makePreset('bass-6', 'b-standard', 'B Standard', [23, 28, 33, 38, 43, 48]));
  out.push(makePreset('bass-6', 'drop-a', 'Drop A', [21, 28, 33, 38, 43, 48]));

  for (const kind of ['ukulele-soprano', 'ukulele-concert', 'ukulele-tenor'] as const) {
    out.push(makePreset(kind, 'gcea', 'Standard · high G', [67, 60, 64, 69]));
    out.push(makePreset(kind, 'low-g', 'Low G', [55, 60, 64, 69]));
  }
  out.push(makePreset('ukulele-baritone', 'dgbe', 'D G B E', [50, 55, 59, 64]));

  out.push(makePreset('violin', 'standard', 'G D A E', [55, 62, 69, 76]));
  out.push(makePreset('viola', 'standard', 'C G D A', [48, 55, 62, 69]));
  out.push(makePreset('cello', 'standard', 'C G D A', [36, 43, 50, 57]));
  out.push(makePreset('double-bass', 'standard', 'E A D G', [28, 33, 38, 43]));
  out.push(
    makeCourses('mandolin', 'standard', 'G D A E · 4 courses', [
      [55, 55],
      [62, 62],
      [69, 69],
      [76, 76],
    ]),
  );
  out.push(makePreset('banjo', 'open-g', 'Open G', [67, 50, 55, 59, 62]));
  out.push(makePreset('banjo', 'double-c', 'Double C', [67, 48, 55, 60, 62]));
  out.push(makePreset('banjo', 'sawmill', 'Sawmill', [67, 50, 55, 60, 62]));

  return out;
}

export function buildCustomChoice(
  id: string,
  name: string,
  notesText: string,
  instrument: InstrumentKind,
): PresetChoice | string {
  const cleanName = name.trim();
  if (!cleanName) return 'Enter a tuning name.';
  if (cleanName.length > 60) return 'Tuning name must be 60 characters or fewer.';
  const safeInstrument: InstrumentKind = isInstrumentKind(instrument)
    ? instrument
    : 'electric-guitar-6';
  const tokens = notesText.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 16) {
    return 'Enter 1 to 16 notes (e.g. D2 A2 D3 G3 B3 E4).';
  }
  const midis: number[] = [];
  for (const token of tokens) {
    const midi = parseNoteToMidi(token);
    if (midi === null || midi < 12 || midi > 108) {
      return `Invalid note "${token}". Use e.g. E2, F#3, Bb2.`;
    }
    midis.push(midi);
  }
  return {
    id: id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `custom-${Date.now()}`,
    title: cleanName,
    instrument: safeInstrument,
    instrumentShort: 'Custom',
    category: 'Custom',
    targets: midis.map((midi, i) => ({ label: String(midis.length - i), midi })),
    custom: true,
  };
}
