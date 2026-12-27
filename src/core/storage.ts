import type { InstrumentKind, PresetChoice } from './presets';

export interface AppSettings {
  referenceHz: number;
  toleranceCents: number;
  preferFlats: boolean;
  autoAdvance: boolean;
  strobe: boolean;
  keepScreenAwake: boolean;
  hapticFeedback: boolean;
  soundFeedback: boolean;
  reducedMeterMotion: boolean;
  largeText: boolean;
  onboardingCompleted: boolean;
}

export interface InstrumentProfile {
  id: string;
  name: string;
  presetId: string;
  referenceHz: number;
  scaleInches: string;
  gauges: string;
  notes: string;
  updatedAt: number;
}

export interface StoredAppData {
  version: 1;
  selectedPresetId: string;
  settings: AppSettings;
  favorites: string[];
  recents: string[];
  customChoices: PresetChoice[];
  profiles: InstrumentProfile[];
  historyCount: number;
}

const STORAGE_KEY = 'noctave-tuner-web:v1';

export function defaultData(): StoredAppData {
  return {
    version: 1,
    selectedPresetId: 'electric-guitar-6-e-standard',
    settings: {
      referenceHz: 440,
      toleranceCents: 3,
      preferFlats: false,
      autoAdvance: true,
      strobe: false,
      keepScreenAwake: true,
      hapticFeedback: true,
      soundFeedback: false,
      reducedMeterMotion: false,
      largeText: false,
      onboardingCompleted: false,
    },
    favorites: [],
    recents: ['electric-guitar-6-e-standard'],
    customChoices: [],
    profiles: [],
    historyCount: 0,
  };
}

export function loadData(): StoredAppData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw) as Partial<StoredAppData>;
    const base = defaultData();
    return {
      version: 1,
      selectedPresetId:
        typeof parsed.selectedPresetId === 'string' ? parsed.selectedPresetId : base.selectedPresetId,
      settings: {
        ...base.settings,
        ...(parsed.settings ?? {}),
        referenceHz: clampNum(parsed.settings?.referenceHz, 380, 500, 440),
        toleranceCents: clampNum(parsed.settings?.toleranceCents, 1, 10, 3),
      },
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.filter((s) => typeof s === 'string') : [],
      recents: Array.isArray(parsed.recents) ? parsed.recents.filter((s) => typeof s === 'string') : base.recents,
      customChoices: Array.isArray(parsed.customChoices)
        ? parsed.customChoices.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.targets))
        : [],
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      historyCount: typeof parsed.historyCount === 'number' && parsed.historyCount >= 0 ? parsed.historyCount : 0,
    };
  } catch {
    return defaultData();
  }
}

export function saveData(data: StoredAppData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode errors gracefully.
  }
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

export function inferInstrumentFromChoice(id: string): InstrumentKind {
  if (id.startsWith('acoustic-guitar-12')) return 'acoustic-guitar-12';
  if (id.startsWith('acoustic-guitar-6')) return 'acoustic-guitar-6';
  if (id.startsWith('classical-guitar-6')) return 'classical-guitar-6';
  if (id.startsWith('bass-4')) return 'bass-4';
  if (id.startsWith('ukulele')) return 'ukulele-concert';
  return 'electric-guitar-6';
}
