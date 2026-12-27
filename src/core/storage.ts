import { isInstrumentKind, type InstrumentKind, type PresetChoice, type TuningTarget } from './presets';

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
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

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

export function parseStoredData(raw: string | null): StoredAppData {
  const base = defaultData();
  if (!raw || raw.length > 262_144) return base;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return base;
    const rawSettings = isPlainObject(parsed.settings) ? parsed.settings : {};

    return {
      version: 1,
      selectedPresetId: safeId(parsed.selectedPresetId) ?? base.selectedPresetId,
      settings: {
        referenceHz: clampNum(rawSettings.referenceHz, 380, 500, base.settings.referenceHz),
        toleranceCents: Math.round(clampNum(rawSettings.toleranceCents, 1, 10, base.settings.toleranceCents)),
        preferFlats: safeBool(rawSettings.preferFlats, base.settings.preferFlats),
        autoAdvance: safeBool(rawSettings.autoAdvance, base.settings.autoAdvance),
        strobe: safeBool(rawSettings.strobe, base.settings.strobe),
        keepScreenAwake: safeBool(rawSettings.keepScreenAwake, base.settings.keepScreenAwake),
        hapticFeedback: safeBool(rawSettings.hapticFeedback, base.settings.hapticFeedback),
        soundFeedback: safeBool(rawSettings.soundFeedback, base.settings.soundFeedback),
        reducedMeterMotion: safeBool(rawSettings.reducedMeterMotion, base.settings.reducedMeterMotion),
        largeText: safeBool(rawSettings.largeText, base.settings.largeText),
        onboardingCompleted: safeBool(rawSettings.onboardingCompleted, base.settings.onboardingCompleted),
      },
      favorites: sanitizeIdList(parsed.favorites, 128),
      recents: sanitizeIdList(parsed.recents, 12, base.recents),
      customChoices: sanitizeCustomChoices(parsed.customChoices),
      profiles: sanitizeProfiles(parsed.profiles),
      historyCount:
        typeof parsed.historyCount === 'number' &&
        Number.isFinite(parsed.historyCount) &&
        parsed.historyCount >= 0
          ? Math.min(1_000_000, Math.floor(parsed.historyCount))
          : 0,
    };
  } catch {
    return base;
  }
}

export function loadData(): StoredAppData {
  try {
    return parseStoredData(localStorage.getItem(STORAGE_KEY));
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

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function safeBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function safeStr(v: unknown, maxLen: number): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function safeId(v: unknown): string | null {
  return typeof v === 'string' && SAFE_ID_RE.test(v) ? v : null;
}

function sanitizeIdList(v: unknown, maxItems: number, fallback: string[] = []): string[] {
  if (!Array.isArray(v)) return [...fallback];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    const id = safeId(item);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function sanitizeCustomChoices(v: unknown): PresetChoice[] {
  if (!Array.isArray(v)) return [];
  const out: PresetChoice[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!isPlainObject(item)) continue;
    const id = safeId(item.id);
    const title = safeStr(item.title, 60);
    if (!id || !title || seen.has(id) || !Array.isArray(item.targets)) continue;
    const instrument: InstrumentKind = isInstrumentKind(item.instrument)
      ? item.instrument
      : 'electric-guitar-6';
    const targets: TuningTarget[] = [];
    for (const t of item.targets) {
      if (!isPlainObject(t)) continue;
      if (typeof t.midi !== 'number' || !Number.isInteger(t.midi) || t.midi < 12 || t.midi > 108) {
        continue;
      }
      const label = safeStr(t.label, 16) || String(targets.length + 1);
      targets.push({ label, midi: t.midi });
      if (targets.length >= 16) break;
    }
    if (targets.length === 0) continue;
    seen.add(id);
    out.push({
      id,
      title,
      instrument,
      instrumentShort: 'Custom',
      category: 'Custom',
      targets,
      custom: true,
    });
    if (out.length >= 64) break;
  }
  return out;
}

function sanitizeProfiles(v: unknown): InstrumentProfile[] {
  if (!Array.isArray(v)) return [];
  const out: InstrumentProfile[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!isPlainObject(item)) continue;
    const id = safeId(item.id);
    const name = safeStr(item.name, 60);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      presetId: safeId(item.presetId) ?? 'electric-guitar-6-e-standard',
      referenceHz: clampNum(item.referenceHz, 380, 500, 440),
      scaleInches: safeStr(item.scaleInches, 16) || '25.5',
      gauges: safeStr(item.gauges, 48),
      notes: safeStr(item.notes, 240),
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0
          ? Math.floor(item.updatedAt)
          : 0,
    });
    if (out.length >= 64) break;
  }
  return out;
}

export function inferInstrumentFromChoice(id: string): InstrumentKind {
  if (id.startsWith('acoustic-guitar-12')) return 'acoustic-guitar-12';
  if (id.startsWith('acoustic-guitar-6')) return 'acoustic-guitar-6';
  if (id.startsWith('classical-guitar-6')) return 'classical-guitar-6';
  if (id.startsWith('bass-4')) return 'bass-4';
  if (id.startsWith('ukulele')) return 'ukulele-concert';
  return 'electric-guitar-6';
}
