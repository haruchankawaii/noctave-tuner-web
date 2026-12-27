import { AudioEngine, type LiveSnapshot } from '../audio/engine';
import { ReferencePlayer } from '../audio/reference-player';
import { centsBetween, formatMidiNote, midiToFrequency } from '../core/notes';
import {
  buildCustomChoice,
  builtInChoices,
  type InstrumentKind,
  type PresetChoice,
} from '../core/presets';
import { calculateTension, compareIntonation, type PitchMeasurement } from '../core/pro';
import {
  loadData,
  saveData,
  type InstrumentProfile,
  type StoredAppData,
} from '../core/storage';
import { HeadstockView } from './headstock';

const KOFI_URL = 'https://ko-fi.com/ibrakaslana';
const REPO_URL = 'https://github.com/haruchankawaii/noctave-tuner-web';

const ICONS = {
  chevronDown: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"><path d="M6 9l6 6 6-6"/></svg>`,
  micOn: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></svg>`,
  micOff: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M9 9v2a3 3 0 0 0 5.12 2.12M15 9.34V6a3 3 0 0 0-5.94-.6M19 11a7 7 0 0 1-.57 2.77M5 11a7 7 0 0 0 11.95 4.95M12 18v3M8 21h8M3 3l18 18"/></svg>`,
  speaker: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>`,
  navTuner: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3v7a5 5 0 0 0 10 0V3M12 15v6M9 21h6"/></svg>`,
  navTunings: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h10M4 12h10M4 18h6M18 4v12a2.5 2.5 0 1 1-2-2.45"/></svg>`,
  navSetup: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/></svg>`,
  navSettings: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>`,
};

const CATEGORIES = [
  { key: 'All', label: 'All' },
  { key: 'Favorites', label: '★' },
  { key: 'Guitar', label: 'Guitar' },
  { key: 'Bass', label: 'Bass' },
  { key: 'Ukulele', label: 'Uke' },
  { key: 'Other', label: 'Other' },
] as const;

const SETUP_TABS = ['Intonation', 'Stability', 'Tension', 'Profiles'] as const;

export class NoctaveWebApp {
  private root: HTMLElement;
  private data: StoredAppData;
  private builtIns: PresetChoice[];
  private engine: AudioEngine;
  private player = new ReferencePlayer();
  private headstock = new HeadstockView();

  private page = 0;
  private setupTab = 0;
  private libCategory = 'All';
  private libSearch = '';
  private drawerSearch = '';
  private customEditorOpen = false;
  private customInstrument: InstrumentKind = 'electric-guitar-6';
  private onboardingInstrument: InstrumentKind = 'electric-guitar-6';
  private userPaused = false;

  // Setup state
  private openCapture: PitchMeasurement | null = null;
  private intonationHeadline = '';
  private intonationResult = 'Open string → Fret 12';
  private captureSummary = '';
  private baselineScan: { label: string; pitch: PitchMeasurement }[] | null = null;
  private baselineChoiceId: string | null = null;
  private stabilityResult = 'Save baseline, play, then rescan.';
  private tensionImperial = false;
  private tensionResult = '—';

  // Live render cache & strobe animation
  private lastInTuneKey: string | null = null;
  private recordedComplete = false;
  private strobePhase = 0;
  private strobeRaf = 0;
  private lastStrobeTs = performance.now();
  private wakeLock: WakeLockSentinel | null = null;

  // Cached DOM refs for 60 Hz zero-allocation updates
  private shellEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private bannerTextEl!: HTMLElement;
  private pageViewportEl!: HTMLElement;
  private pageTrackEl!: HTMLElement;
  private pageEls!: HTMLElement[];
  private navIndicatorEl!: HTMLElement;
  private navBtns!: HTMLButtonElement[];
  private meterEl!: HTMLElement;
  private meterNoteEl!: HTMLElement;
  private meterCentsEl!: HTMLElement;
  private meterFreqEl!: HTMLElement;
  private needleEl!: HTMLElement;
  private needleWrapEl!: HTMLElement;
  private deflectEl!: HTMLElement;
  private inputBarEl!: HTMLElement;
  private strobeTapeEl!: HTMLElement;
  private warningEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private tuningTitleEl!: HTMLElement;
  private instrTitleEl!: HTMLElement;
  private calBtnEl!: HTMLButtonElement;
  private micBtnEl!: HTMLButtonElement;
  private autoBtnEl!: HTMLButtonElement;
  private utilStripEl!: HTMLElement;
  private setupMicBtnEl!: HTMLButtonElement;
  private setupLiveNoteEl!: HTMLElement;
  private setupLiveDetailEl!: HTMLElement;
  private setupLiveBarEl!: HTMLElement;

  // Overlays
  private drawerOverlay!: HTMLElement;
  private calOverlay!: HTMLElement;
  private privacyOverlay!: HTMLElement;
  private onboardingOverlay!: HTMLElement;

  constructor(mount: HTMLElement) {
    this.root = mount;
    this.data = loadData();
    this.builtIns = builtInChoices();
    const initial = this.activeChoice();

    this.engine = new AudioEngine(
      initial,
      this.data.settings.referenceHz,
      this.data.settings.toleranceCents,
      this.data.settings.autoAdvance,
      (snap) => this.handleAudioUpdate(snap),
    );

    this.buildDom();
    this.applySettingsClasses();
    this.syncStaticUi();
    this.handleAudioUpdate(this.engine.currentSnapshot);
    this.bindLifecycle();

    if (!this.data.settings.onboardingCompleted) {
      this.setOverlay(this.onboardingOverlay, true);
    }
  }

  private allChoices(): PresetChoice[] {
    return [...this.builtIns, ...this.data.customChoices];
  }

  private activeChoice(): PresetChoice {
    const all = this.allChoices();
    return (
      all.find((c) => c.id === this.data.selectedPresetId) ??
      all.find((c) => c.id === 'electric-guitar-6-e-standard') ??
      all[0]!
    );
  }

  private showBanner(msg: string): void {
    if (!msg) {
      this.bannerEl.hidden = true;
      return;
    }
    this.bannerTextEl.textContent = msg;
    this.bannerEl.hidden = false;
  }

  private buildDom(): void {
    const ticksHtml = Array.from({ length: 41 }, (_, i) => {
      const cls =
        i === 20
          ? 'v-tick center'
          : i === 0 || i === 10 || i === 30 || i === 40
            ? 'v-tick major'
            : i % 5 === 0
              ? 'v-tick mid'
              : 'v-tick';
      return `<span class="${cls}"></span>`;
    }).join('');

    this.root.innerHTML = `
      <div class="shell" id="shell">
        <div class="banner" id="banner" hidden>
          <span class="banner-text" id="banner-text"></span>
          <button type="button" class="banner-close" id="banner-close" aria-label="Dismiss">×</button>
        </div>

        <div class="page-viewport" id="page-viewport">
          <div class="page-track" id="page-track">
            <!-- PAGE 0: TUNER -->
            <section class="page is-active" data-page="0" aria-label="Tuner">
              <header class="tuner-header">
                <button type="button" class="instr-trigger" id="open-drawer" aria-label="Change tuning">
                  <span class="instr-title-row">
                    <span class="instr-tuning" id="tuning-title">E Standard</span>
                    ${ICONS.chevronDown}
                  </span>
                  <span class="instr-sub" id="instr-title">Electric 6</span>
                </button>
                <span class="vrule" style="height:22px"></span>
                <button type="button" class="cal-btn" id="cal-btn" aria-label="Reference pitch">440 Hz</button>
                <span class="vrule" style="height:22px"></span>
                <button type="button" class="mic-btn" id="mic-btn" aria-label="Toggle microphone">
                  <span id="mic-icon">${ICONS.micOff}</span>
                  <span class="mic-dot"></span>
                </button>
              </header>
              <div class="rule"></div>

              <div class="tuner-body">
                <div class="tuner-left">
                  <div class="meter" id="meter">
                    <div class="meter-telemetry">
                      <div class="meter-note" id="meter-note">E2</div>
                      <div class="meter-readout">
                        <div class="meter-cents" id="meter-cents">PAUSED</div>
                        <div class="meter-freq" id="meter-freq">TAP MIC</div>
                      </div>
                    </div>

                    <div class="vernier" aria-hidden="true">
                      <svg class="vernier-tri" viewBox="0 0 7 5"><polygon points="0,0 7,0 3.5,5"/></svg>
                      <div class="vernier-ticks">${ticksHtml}</div>
                      <div class="vernier-base"></div>
                      <div class="vernier-deflect" id="vernier-deflect"></div>
                      <div class="vernier-input-bar" id="vernier-input"></div>
                      <div class="vernier-needle-wrap" id="needle-wrap">
                        <div class="vernier-needle" id="needle"></div>
                      </div>
                      <div class="vernier-labels">
                        <span>-50</span>
                        <span class="lbl-mid">-10</span>
                        <span class="lbl-zero">0</span>
                        <span class="lbl-mid">+10</span>
                        <span>+50</span>
                      </div>
                    </div>

                    <div class="meter-slots">
                      <div class="strobe-slot"><div class="strobe-tape" id="strobe-tape"></div></div>
                      <div class="warning-slot" id="warning-slot"></div>
                    </div>
                  </div>
                  <div class="rule rule-mobile"></div>
                </div>

                <div class="tuner-right">
                  <div class="stage" id="stage"></div>
                  <div class="util-strip" id="util-strip">
                    <button type="button" class="util-btn" id="btn-auto">AUTO</button>
                    <span class="vrule"></span>
                    <button type="button" class="util-btn" id="btn-tone">${ICONS.speaker} TONE</button>
                    <span class="vrule"></span>
                    <button type="button" class="util-btn dim" id="btn-reset">RESET</button>
                  </div>
                </div>
              </div>
            </section>

            <!-- PAGE 1: TUNINGS -->
            <section class="page" data-page="1" aria-label="Tunings">
              <header class="page-header">
                <h1 class="page-title">Tunings</h1>
                <div style="display:flex;gap:8px;align-items:center">
                  <button type="button" class="s-btn compact" id="btn-fav" style="width:40px;padding:0" aria-label="Toggle favorite">☆</button>
                  <button type="button" class="s-btn compact primary" id="btn-new-custom">+ New</button>
                </div>
              </header>
              <div class="rule"></div>
              <div class="search-wrap">
                <input type="search" class="s-input" id="lib-search" placeholder="Search" autocomplete="off" maxlength="60" />
              </div>
              <div class="tab-strip cols-6" id="lib-cats">
                ${CATEGORIES.map(
                  (c, idx) =>
                    `<button type="button" class="tab-item${idx === 0 ? ' active' : ''}" data-cat="${c.key}">${c.label}</button>`,
                ).join('')}
                <div class="tab-indicator" id="cat-indicator" style="width:16.6667%"></div>
              </div>
              <div class="rule"></div>
              <div class="scroll-area" id="lib-scroll">
                <div id="custom-editor-slot"></div>
                <div id="lib-list"></div>
              </div>
            </section>

            <!-- PAGE 2: SETUP -->
            <section class="page" data-page="2" aria-label="Setup">
              <header class="page-header">
                <h1 class="page-title">Setup</h1>
                <button type="button" class="mic-pill" id="setup-mic-btn">MIC OFF</button>
              </header>
              <div class="rule"></div>
              <div class="tab-strip cols-4" id="setup-tabs">
                ${SETUP_TABS.map(
                  (t, idx) =>
                    `<button type="button" class="tab-item${idx === 0 ? ' active' : ''}" data-stab="${idx}">${t}</button>`,
                ).join('')}
                <div class="tab-indicator" id="setup-indicator" style="width:25%"></div>
              </div>
              <div class="rule"></div>
              <div class="setup-live-bar" id="setup-live-bar">
                <strong id="setup-live-note" style="font-size:18px">—</strong>
                <span id="setup-live-detail" style="font-size:13px;font-weight:600;color:var(--ink-mid)">Mic paused</span>
              </div>
              <div class="scroll-area" id="setup-content"></div>
            </section>

            <!-- PAGE 3: SETTINGS -->
            <section class="page" data-page="3" aria-label="Settings">
              <header class="page-header">
                <h1 class="page-title">Settings</h1>
              </header>
              <div class="rule"></div>
              <div class="scroll-area" id="settings-content"></div>
            </section>
          </div>
        </div>

        <nav class="bottom-nav" aria-label="Primary navigation">
          <div class="nav-indicator" id="nav-indicator"></div>
          <button type="button" class="nav-btn active" data-nav="0">${ICONS.navTuner}<span>Tuner</span></button>
          <button type="button" class="nav-btn" data-nav="1">${ICONS.navTunings}<span>Tunings</span></button>
          <button type="button" class="nav-btn" data-nav="2">${ICONS.navSetup}<span>Setup</span></button>
          <button type="button" class="nav-btn" data-nav="3">${ICONS.navSettings}<span>Settings</span></button>
        </nav>
      </div>

      <!-- A4 CALIBRATION POPOVER -->
      <div class="overlay" id="cal-overlay" aria-hidden="true">
        <div class="scrim" data-close="cal"></div>
        <div class="popover-card" role="dialog" aria-label="A4 Reference Pitch">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong style="font-size:15px">A4 Pitch</strong>
            <strong id="cal-pop-val" style="font-size:14px;color:var(--green)">440 Hz</strong>
          </div>
          <div class="seg-row" id="cal-pop-presets">
            ${[432, 440, 442, 444]
              .map((hz) => `<button type="button" class="seg-btn" data-ref="${hz}">${hz}</button>`)
              .join('')}
          </div>
          <div class="btn-row">
            <button type="button" class="s-btn compact" id="cal-minus">−1 Hz</button>
            <button type="button" class="s-btn compact" id="cal-plus">+1 Hz</button>
          </div>
        </div>
      </div>

      <!-- INSTRUMENTS DRAWER -->
      <div class="overlay" id="drawer-overlay" aria-hidden="true">
        <div class="scrim" data-close="drawer"></div>
        <aside class="drawer-panel" role="dialog" aria-label="Instruments">
          <div style="display:flex;align-items:center;justify-content:space-between;height:46px;flex-shrink:0">
            <strong style="font-size:20px;letter-spacing:-0.4px">Instruments</strong>
            <button type="button" data-close="drawer" style="width:36px;height:36px;font-size:22px;color:var(--ink)" aria-label="Close">×</button>
          </div>
          <div class="rule"></div>
          <div class="search-wrap">
            <input type="search" class="s-input" id="drawer-search" placeholder="Filter" autocomplete="off" maxlength="60" />
          </div>
          <button type="button" class="preset-row" id="drawer-chromatic" style="min-height:44px;flex-shrink:0">
            <span class="preset-title">Chromatic</span>
            <span class="preset-notes">All notes</span>
          </button>
          <div class="scroll-area" id="drawer-list"></div>
          <div class="drawer-footer">
            <span style="color:var(--ink-dim)">Noctave Web</span>
            <a class="kofi-link" href="${KOFI_URL}" target="_blank" rel="noopener noreferrer">Support on Ko-fi ↗</a>
          </div>
        </aside>
      </div>

      <!-- PRIVACY SHEET -->
      <div class="overlay" id="privacy-overlay" aria-hidden="true">
        <div class="scrim" data-close="privacy"></div>
        <div class="modal-card" role="dialog" aria-label="Privacy Policy">
          <strong style="font-size:18px">Privacy Policy</strong>
          <p style="margin:0;font-size:13px;color:var(--ink-mid)">
            Microphone audio is analyzed locally inside your browser AudioWorklet and is never recorded or uploaded. No account, ads, or third-party tracking scripts are used.
          </p>
          <button type="button" class="s-btn primary compact" data-close="privacy">Close</button>
        </div>
      </div>

      <!-- FIRST-RUN ONBOARDING -->
      <div class="overlay" id="onboarding-overlay" aria-hidden="true">
        <div class="scrim"></div>
        <div class="modal-card" role="dialog" aria-label="Welcome to Noctave">
          <div style="font-size:28px;font-weight:700;letter-spacing:-0.8px">Noctave</div>
          <span class="micro">Select instrument</span>
          <div class="btn-row" id="onb-options">
            ${(
              [
                ['electric-guitar-6', 'Electric'],
                ['acoustic-guitar-6', 'Acoustic'],
                ['classical-guitar-6', 'Classical'],
                ['bass-4', 'Bass'],
                ['ukulele-concert', 'Ukulele'],
                ['chromatic', 'Chromatic'],
              ] as const
            )
              .map(
                ([id, label]) =>
                  `<button type="button" class="s-btn compact${id === 'electric-guitar-6' ? ' primary' : ''}" data-onb="${id}">${label}</button>`,
              )
              .join('')}
          </div>
          <div class="rule"></div>
          <button type="button" class="s-btn primary" id="onb-start">Start tuning</button>
        </div>
      </div>
    `;

    // Bind cached DOM elements
    this.shellEl = this.q('#shell');
    this.bannerEl = this.q('#banner');
    this.bannerTextEl = this.q('#banner-text');
    this.pageViewportEl = this.q('#page-viewport');
    this.pageTrackEl = this.q('#page-track');
    this.pageEls = Array.from(this.root.querySelectorAll('.page'));
    this.pageEls.forEach((el, idx) => {
      el.inert = idx !== 0;
    });
    this.navIndicatorEl = this.q('#nav-indicator');
    this.navBtns = Array.from(this.root.querySelectorAll('.nav-btn'));
    this.meterEl = this.q('#meter');
    this.meterNoteEl = this.q('#meter-note');
    this.meterCentsEl = this.q('#meter-cents');
    this.meterFreqEl = this.q('#meter-freq');
    this.needleEl = this.q('#needle');
    this.needleWrapEl = this.q('#needle-wrap');
    this.deflectEl = this.q('#vernier-deflect');
    this.inputBarEl = this.q('#vernier-input');
    this.strobeTapeEl = this.q('#strobe-tape');
    this.warningEl = this.q('#warning-slot');
    this.stageEl = this.q('#stage');
    this.tuningTitleEl = this.q('#tuning-title');
    this.instrTitleEl = this.q('#instr-title');
    this.calBtnEl = this.q('#cal-btn');
    this.micBtnEl = this.q('#mic-btn');
    this.autoBtnEl = this.q('#btn-auto');
    this.utilStripEl = this.q('#util-strip');
    this.setupMicBtnEl = this.q('#setup-mic-btn');
    this.setupLiveNoteEl = this.q('#setup-live-note');
    this.setupLiveDetailEl = this.q('#setup-live-detail');
    this.setupLiveBarEl = this.q('#setup-live-bar');

    this.drawerOverlay = this.q('#drawer-overlay');
    this.calOverlay = this.q('#cal-overlay');
    this.privacyOverlay = this.q('#privacy-overlay');
    this.onboardingOverlay = this.q('#onboarding-overlay');

    this.bindEvents();
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) throw new Error(`Missing element ${selector}`);
    return el;
  }

  private bindEvents(): void {
    this.q('#banner-close').addEventListener('click', () => this.showBanner(''));

    // Bottom Navigation
    this.navBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = Number.parseInt(btn.dataset.nav ?? '0', 10);
        this.navigate(next);
      });
    });

    // Tuner controls
    this.q('#open-drawer').addEventListener('click', () => this.setOverlay(this.drawerOverlay, true));
    this.calBtnEl.addEventListener('click', () => {
      const opening = !this.calOverlay.classList.contains('open');
      this.setOverlay(this.calOverlay, opening);
    });
    this.micBtnEl.addEventListener('click', () => void this.toggleMic());
    this.setupMicBtnEl.addEventListener('click', () => void this.toggleMic());

    this.autoBtnEl.addEventListener('click', () => {
      this.engine.selectTarget(null);
    });
    this.q('#btn-tone').addEventListener('click', () => void this.playActiveReferenceTone());
    this.q('#btn-reset').addEventListener('click', () => {
      this.recordedComplete = false;
      this.engine.resetProgress();
    });

    // Close overlay triggers
    this.root.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const kind = (el as HTMLElement).dataset.close;
        if (kind === 'drawer') this.setOverlay(this.drawerOverlay, false);
        if (kind === 'cal') this.setOverlay(this.calOverlay, false);
        if (kind === 'privacy') this.setOverlay(this.privacyOverlay, false);
      });
    });

    // Escape closes active overlay
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.setOverlay(this.drawerOverlay, false);
        this.setOverlay(this.calOverlay, false);
        this.setOverlay(this.privacyOverlay, false);
      }
    });

    // Calibration popover
    this.q('#cal-pop-presets').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ref]');
      if (!btn) return;
      this.setReferenceHz(Number(btn.dataset.ref));
      this.setOverlay(this.calOverlay, false);
    });
    this.q('#cal-minus').addEventListener('click', () =>
      this.setReferenceHz(this.data.settings.referenceHz - 1),
    );
    this.q('#cal-plus').addEventListener('click', () =>
      this.setReferenceHz(this.data.settings.referenceHz + 1),
    );

    // Drawer search & chromatic
    this.q<HTMLInputElement>('#drawer-search').addEventListener('input', (e) => {
      this.drawerSearch = (e.target as HTMLInputElement).value;
      this.renderDrawerList();
    });
    this.q('#drawer-chromatic').addEventListener('click', () => {
      this.selectPreset('chromatic');
      this.setOverlay(this.drawerOverlay, false);
      this.navigate(0);
    });

    // Tunings page
    this.q('#btn-fav').addEventListener('click', () => this.toggleFavorite());
    this.q('#btn-new-custom').addEventListener('click', () => {
      this.customEditorOpen = !this.customEditorOpen;
      this.renderCustomEditor();
    });
    this.q<HTMLInputElement>('#lib-search').addEventListener('input', (e) => {
      this.libSearch = (e.target as HTMLInputElement).value;
      this.renderLibraryList();
    });
    this.q('#lib-cats').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-cat]');
      if (!btn) return;
      this.libCategory = btn.dataset.cat ?? 'All';
      this.renderCategoryTabs();
      this.renderLibraryList();
    });

    // Setup sub-tabs
    this.q('#setup-tabs').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-stab]');
      if (!btn) return;
      this.setupTab = Number.parseInt(btn.dataset.stab ?? '0', 10);
      this.renderSetupTabs();
      this.renderSetupContent();
    });

    // Onboarding
    this.q('#onb-options').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-onb]');
      if (!btn) return;
      this.onboardingInstrument = btn.dataset.onb as InstrumentKind;
      this.q('#onb-options')
        .querySelectorAll('button')
        .forEach((b) => b.classList.toggle('primary', b === btn));
    });
    this.q('#onb-start').addEventListener('click', () => {
      const firstMatch = this.allChoices().find((c) => c.instrument === this.onboardingInstrument);
      if (firstMatch) this.selectPreset(firstMatch.id);
      this.data.settings.onboardingCompleted = true;
      saveData(this.data);
      this.setOverlay(this.onboardingOverlay, false);
      this.userPaused = false;
      void this.startMicWithWakeLock();
    });
  }

  private bindLifecycle(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (this.engine.currentSnapshot.running) {
          this.engine.stop();
        }
        this.releaseWakeLock();
      }
    });
  }

  private setOverlay(el: HTMLElement, open: boolean): void {
    el.classList.toggle('open', open);
    el.setAttribute('aria-hidden', String(!open));
    if (el === this.calOverlay) {
      this.calBtnEl.classList.toggle('active', open);
    }
  }

  private navigate(nextPage: number): void {
    this.page = Math.max(0, Math.min(3, nextPage));
    this.pageViewportEl.scrollLeft = 0;
    this.pageTrackEl.style.transform = `translate3d(-${this.page * 25}%, 0, 0)`;
    this.navIndicatorEl.style.transform = `translate3d(${this.page * 100}%, 0, 0)`;
    this.pageEls.forEach((el, idx) => {
      const active = idx === this.page;
      el.classList.toggle('is-active', active);
      el.inert = !active;
    });
    this.navBtns.forEach((b, idx) => b.classList.toggle('active', idx === this.page));
    this.setOverlay(this.calOverlay, false);

    if (this.page === 0) {
      if (!this.userPaused && this.data.settings.onboardingCompleted && !this.engine.currentSnapshot.running) {
        void this.startMicWithWakeLock();
      }
    } else if (this.page === 1 || this.page === 3) {
      if (this.engine.currentSnapshot.running) {
        this.engine.stop();
        this.releaseWakeLock();
      }
    }
  }

  private async toggleMic(): Promise<void> {
    if (this.engine.currentSnapshot.running) {
      this.userPaused = true;
      this.engine.stop();
      this.releaseWakeLock();
    } else {
      this.userPaused = false;
      await this.startMicWithWakeLock();
    }
  }

  private async startMicWithWakeLock(): Promise<void> {
    await this.engine.start();
    if (this.engine.currentSnapshot.running && this.data.settings.keepScreenAwake) {
      void this.acquireWakeLock();
    }
  }

  private async acquireWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => {
          this.wakeLock = null;
        });
      }
    } catch {
      // Unsupported or tab hidden
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLock) {
      void this.wakeLock.release();
      this.wakeLock = null;
    }
  }

  private setReferenceHz(hz: number): void {
    const clamped = Math.max(380, Math.min(500, Math.round(hz * 10) / 10));
    this.data.settings.referenceHz = clamped;
    saveData(this.data);
    this.engine.configure(
      this.activeChoice(),
      clamped,
      this.data.settings.toleranceCents,
      this.data.settings.autoAdvance,
      true,
    );
    this.syncStaticUi();
  }

  private selectPreset(id: string): void {
    this.data.selectedPresetId = id;
    this.data.recents = [id, ...this.data.recents.filter((r) => r !== id)].slice(0, 12);
    saveData(this.data);
    this.recordedComplete = false;
    this.openCapture = null;
    this.baselineScan = null;
    this.baselineChoiceId = null;
    this.engine.configure(
      this.activeChoice(),
      this.data.settings.referenceHz,
      this.data.settings.toleranceCents,
      this.data.settings.autoAdvance,
      false,
    );
    this.syncStaticUi();
  }

  private toggleFavorite(): void {
    const id = this.activeChoice().id;
    const exists = this.data.favorites.includes(id);
    this.data.favorites = exists
      ? this.data.favorites.filter((f) => f !== id)
      : [id, ...this.data.favorites];
    saveData(this.data);
    this.syncStaticUi();
  }

  private async playActiveReferenceTone(targetIndex?: number): Promise<void> {
    const choice = this.activeChoice();
    const snap = this.engine.currentSnapshot;
    let hz = this.data.settings.referenceHz;
    if (choice.targets.length > 0) {
      const idx = targetIndex ?? snap.lockedTarget ?? snap.reading?.targetIndex ?? 0;
      const target = choice.targets[idx] ?? choice.targets[0]!;
      hz = midiToFrequency(target.midi, this.data.settings.referenceHz);
    }
    const durMs = await this.player.playGuitarNote(hz, this.engine.audioContext);
    if (durMs > 0) {
      this.engine.muteFor(Math.min(850, Math.round(durMs)));
    }
  }

  private applySettingsClasses(): void {
    const s = this.data.settings;
    this.shellEl.classList.toggle('large-note', s.largeText);
    this.meterEl.classList.toggle('strobe-on', s.strobe);
    if (s.strobe && !s.reducedMeterMotion) {
      this.ensureStrobeLoop();
    } else if (this.strobeRaf) {
      cancelAnimationFrame(this.strobeRaf);
      this.strobeRaf = 0;
      this.strobeTapeEl.style.transform = 'translate3d(0,0,0)';
    }
  }

  private ensureStrobeLoop(): void {
    if (this.strobeRaf) return;
    this.lastStrobeTs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastStrobeTs) / 1000);
      this.lastStrobeTs = now;
      const snap = this.engine.currentSnapshot;
      if (this.data.settings.strobe && !this.data.settings.reducedMeterMotion) {
        if (snap.running && snap.reading?.cents !== null && snap.reading?.cents !== undefined) {
          const speed = Math.max(-6, Math.min(6, snap.reading.cents * 0.14));
          this.strobePhase = (((this.strobePhase + speed * dt) % 1) + 1) % 1;
          this.strobeTapeEl.style.transform = `translate3d(${(-this.strobePhase * 30).toFixed(2)}px, 0, 0)`;
        }
        this.strobeRaf = requestAnimationFrame(step);
      } else {
        this.strobeRaf = 0;
      }
    };
    this.strobeRaf = requestAnimationFrame(step);
  }

  private syncStaticUi(): void {
    const choice = this.activeChoice();
    const refLabel = `${this.data.settings.referenceHz} Hz`;
    this.tuningTitleEl.textContent = choice.title;
    this.instrTitleEl.textContent = choice.instrumentShort;
    this.calBtnEl.textContent = refLabel;
    this.q('#cal-pop-val').textContent = refLabel;
    this.q('#cal-pop-presets')
      .querySelectorAll<HTMLButtonElement>('[data-ref]')
      .forEach((btn) =>
        btn.classList.toggle('active', Number(btn.dataset.ref) === this.data.settings.referenceHz),
      );

    const favBtn = this.q<HTMLButtonElement>('#btn-fav');
    const isFav = this.data.favorites.includes(choice.id);
    favBtn.textContent = isFav ? '★' : '☆';
    favBtn.style.borderColor = isFav ? 'var(--ink)' : 'var(--rule)';

    this.utilStripEl.style.display = choice.targets.length > 0 ? 'grid' : 'none';

    this.renderCategoryTabs();
    this.renderCustomEditor();
    this.renderLibraryList();
    this.renderDrawerList();
    this.renderSetupTabs();
    this.renderSetupContent();
    this.renderSettings();
  }

  private handleAudioUpdate(snap: LiveSnapshot): void {
    if (snap.error) this.showBanner(snap.error);

    const choice = this.activeChoice();
    const namingFlats = this.data.settings.preferFlats;
    const reading = snap.reading;
    const hasPitch = reading !== null && reading.frequencyHz !== null;
    const inTune = reading !== null && reading.status === 'in-tune';
    const cents = reading?.cents ?? 0;

    // Mic button & Setup mic pill
    this.micBtnEl.classList.toggle('listening', snap.running);
    const micIcon = this.q('#mic-icon');
    const desiredIcon = snap.running ? ICONS.micOn : ICONS.micOff;
    if (micIcon.innerHTML !== desiredIcon) micIcon.innerHTML = desiredIcon;
    this.setupMicBtnEl.classList.toggle('on', snap.running);
    this.setupMicBtnEl.textContent = snap.running ? 'MIC ON' : 'MIC OFF';

    // AUTO / UNLOCK button
    const locked = snap.lockedTarget !== null;
    this.autoBtnEl.textContent = locked ? 'UNLOCK' : 'AUTO';
    this.autoBtnEl.classList.toggle('inverted', locked);

    // Idle hint note
    const idleIdx = snap.lockedTarget ?? reading?.targetIndex ?? 0;
    const idleMidi = choice.targets[idleIdx]?.midi ?? 69;
    const idleNote = formatMidiNote(idleMidi, namingFlats);
    const displayNote =
      hasPitch && reading.midi !== null ? formatMidiNote(reading.midi, namingFlats) : idleNote;

    this.meterEl.classList.toggle('has-pitch', hasPitch);
    this.meterEl.classList.toggle('in-tune', inTune);
    this.meterEl.classList.toggle('listening', snap.running);

    if (this.meterNoteEl.textContent !== displayNote) {
      this.meterNoteEl.textContent = displayNote;
    }

    const centsStr = hasPitch
      ? `${cents >= 0 ? '+' : ''}${cents.toFixed(1)}¢`
      : snap.running
        ? '0.0¢'
        : 'PAUSED';
    if (this.meterCentsEl.textContent !== centsStr) {
      this.meterCentsEl.textContent = centsStr;
    }

    const freqStr = hasPitch
      ? `${reading.frequencyHz!.toFixed(2)} Hz`
      : snap.running
        ? 'READY'
        : 'TAP MIC';
    if (this.meterFreqEl.textContent !== freqStr) {
      this.meterFreqEl.textContent = freqStr;
    }

    // Direct 60/120 FPS GPU Vernier Positioning (Non-linear: +/-10c spans 50% width)
    if (hasPitch) {
      const clamped = Math.max(-50, Math.min(50, cents));
      const absC = Math.abs(clamped);
      const norm =
        (clamped < 0 ? -1 : 1) *
        (absC <= 10 ? (absC / 10) * 0.5 : 0.5 + ((absC - 10) / 40) * 0.5);
      const pos = (norm + 1) * 0.5; // 0..1
      const wrapWidth = this.needleWrapEl.clientWidth || 340;
      this.needleEl.style.transform = `translate3d(${(pos * wrapWidth).toFixed(2)}px, 0, 0)`;

      const leftPct = Math.min(50, pos * 100);
      const widthPct = Math.max(0.6, Math.abs(pos * 100 - 50));
      this.deflectEl.style.left = `${leftPct.toFixed(2)}%`;
      this.deflectEl.style.width = `${widthPct.toFixed(2)}%`;
    } else if (snap.running) {
      const scale = this.data.settings.reducedMeterMotion
        ? 0.04
        : Math.max(0.02, Math.min(0.5, snap.signalLevel * 0.5));
      this.inputBarEl.style.transform = `translateX(-50%) scaleX(${scale.toFixed(3)})`;
    }

    // Extreme deviation warning (fixed-height slot -> zero layout shift!)
    let warn = '';
    if (hasPitch && cents > 100) {
      warn = `+${Math.round(cents / 100)} semitone(s) sharp · loosen string to avoid snapping`;
    } else if (hasPitch && cents < -100) {
      warn = `-${Math.round(-cents / 100)} semitone(s) flat · tighten string`;
    }
    if (this.warningEl.textContent !== warn) {
      this.warningEl.textContent = warn;
      this.warningEl.classList.toggle('visible', warn !== '');
    }

    // Setup live strip
    this.setupLiveNoteEl.textContent = hasPitch ? displayNote : '—';
    this.setupLiveNoteEl.style.color = inTune ? 'var(--green)' : 'var(--ink)';
    this.setupLiveDetailEl.textContent = hasPitch
      ? `${centsStr}   ${freqStr}`
      : snap.running
        ? 'Play note'
        : 'Mic paused';
    this.setupLiveDetailEl.style.color = inTune ? 'var(--green)' : 'var(--ink-mid)';

    // Update Headstock keys & active string overlay
    void this.headstock.render({
      container: this.stageEl,
      choice,
      referenceHz: this.data.settings.referenceHz,
      preferFlats: namingFlats,
      lockedTarget: snap.lockedTarget,
      activeTarget: reading?.targetIndex ?? null,
      states: snap.states,
      onSelectTarget: (idx) => {
        const currentLock = this.engine.currentSnapshot.lockedTarget;
        const nextLock = currentLock === idx ? null : idx;
        this.engine.selectTarget(nextLock);
        if (nextLock !== null) {
          void this.playActiveReferenceTone(nextLock);
        }
      },
    });

    // Edge-triggered haptic + chime on in-tune lock
    const inTuneKey = inTune ? `${reading.targetIndex ?? reading.midi}` : null;
    if (inTuneKey !== null && inTuneKey !== this.lastInTuneKey) {
      if (this.data.settings.hapticFeedback && 'vibrate' in navigator) {
        navigator.vibrate(18);
      }
      if (this.data.settings.soundFeedback) {
        this.player.playInTuneChime(this.engine.audioContext);
        this.engine.muteFor(340);
      }
    }
    this.lastInTuneKey = inTuneKey;

    if (reading?.isComplete && !this.recordedComplete) {
      this.recordedComplete = true;
      this.data.historyCount++;
      saveData(this.data);
      const histEl = this.root.querySelector('#hist-label');
      if (histEl) histEl.textContent = `History (${this.data.historyCount})`;
    }
  }

  private renderCategoryTabs(): void {
    const idx = Math.max(
      0,
      CATEGORIES.findIndex((c) => c.key === this.libCategory),
    );
    this.q('#cat-indicator').style.transform = `translate3d(${idx * 100}%, 0, 0)`;
    this.q('#lib-cats')
      .querySelectorAll<HTMLButtonElement>('[data-cat]')
      .forEach((btn) => btn.classList.toggle('active', btn.dataset.cat === this.libCategory));
  }

  private renderCustomEditor(): void {
    const btn = this.q<HTMLButtonElement>('#btn-new-custom');
    btn.textContent = this.customEditorOpen ? 'Close' : '+ New';
    btn.classList.toggle('primary', !this.customEditorOpen);

    const slot = this.q('#custom-editor-slot');
    if (!this.customEditorOpen) {
      slot.innerHTML = '';
      return;
    }
    const opts: [InstrumentKind, string][] = [
      ['electric-guitar-6', 'Gtr 6'],
      ['electric-guitar-7', 'Gtr 7'],
      ['bass-4', 'Bass'],
      ['ukulele-concert', 'Uke'],
      ['chromatic', 'Other'],
    ];
    slot.innerHTML = `
      <div class="custom-editor">
        <div class="seg-row" id="ce-instr">
          ${opts
            .map(
              ([id, lbl]) =>
                `<button type="button" class="seg-btn${this.customInstrument === id ? ' active' : ''}" data-ce="${id}">${lbl}</button>`,
            )
            .join('')}
        </div>
        <input class="s-input" id="ce-name" placeholder="Name (e.g. Drop C)" maxlength="60" />
        <input class="s-input" id="ce-notes" placeholder="Notes (C2 G2 C3 F3 A3 D4)" maxlength="96" />
        <div class="btn-row">
          <button type="button" class="s-btn compact primary" id="ce-save">Save custom</button>
          <button type="button" class="s-btn compact" id="ce-cancel">Cancel</button>
        </div>
      </div>
    `;
    slot.querySelector('#ce-instr')?.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ce]');
      if (!b) return;
      this.customInstrument = b.dataset.ce as InstrumentKind;
      this.renderCustomEditor();
    });
    slot.querySelector('#ce-cancel')?.addEventListener('click', () => {
      this.customEditorOpen = false;
      this.renderCustomEditor();
    });
    slot.querySelector('#ce-save')?.addEventListener('click', () => {
      const name = (slot.querySelector('#ce-name') as HTMLInputElement).value;
      const notes = (slot.querySelector('#ce-notes') as HTMLInputElement).value;
      const id = `custom-${Date.now()}`;
      const res = buildCustomChoice(id, name, notes, this.customInstrument);
      if (typeof res === 'string') {
        this.showBanner(res);
        return;
      }
      this.data.customChoices = [...this.data.customChoices, res].slice(-64);
      this.customEditorOpen = false;
      this.selectPreset(res.id);
      this.showBanner('Custom tuning saved locally.');
    });
  }

  private filteredChoices(query: string, category: string | null): PresetChoice[] {
    const q = query.trim().toLowerCase();
    const list = this.allChoices().filter((c) => {
      const matchesQ =
        !q ||
        c.title.toLowerCase().includes(q) ||
        c.instrumentShort.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (!category || category === 'All') return true;
      if (category === 'Favorites') return this.data.favorites.includes(c.id);
      if (category === 'Other') return c.category === 'Other' || c.category === 'Custom';
      return c.category === category;
    });
    return list.sort((a, b) => {
      const af = this.data.favorites.includes(a.id) ? 0 : 1;
      const bf = this.data.favorites.includes(b.id) ? 0 : 1;
      if (af !== bf) return af - bf;
      const ar = this.data.recents.includes(a.id) ? 0 : 1;
      const br = this.data.recents.includes(b.id) ? 0 : 1;
      return ar - br;
    });
  }

  private renderLibraryList(): void {
    const listEl = this.q('#lib-list');
    const items = this.filteredChoices(this.libSearch, this.libCategory);
    if (items.length === 0) {
      listEl.innerHTML = `<div style="height:96px;display:grid;place-items:center;color:var(--ink-mid);font-size:13px">No matching tunings</div>`;
      return;
    }
    const flats = this.data.settings.preferFlats;
    listEl.innerHTML = '';
    for (const c of items) {
      const notes =
        c.targets.length === 0
          ? 'All notes'
          : c.targets.map((t) => formatMidiNote(t.midi, flats)).join(' ');
      const fav = this.data.favorites.includes(c.id) ? '★ ' : '';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `preset-row${c.id === this.data.selectedPresetId ? ' selected' : ''}`;
      row.innerHTML = `
        <div class="preset-meta">
          <div class="preset-title">${fav}${escapeHtml(c.title)}</div>
          <div class="preset-instr">${escapeHtml(c.instrumentShort)}</div>
        </div>
        <span class="preset-notes">${escapeHtml(notes)}</span>
      `;
      row.addEventListener('click', () => {
        this.selectPreset(c.id);
        this.navigate(0);
      });
      listEl.appendChild(row);
    }
  }

  private renderDrawerList(): void {
    const listEl = this.q('#drawer-list');
    const items = this.filteredChoices(this.drawerSearch, null).filter((c) => c.id !== 'chromatic');
    const flats = this.data.settings.preferFlats;
    this.q('#drawer-chromatic').classList.toggle('selected', this.data.selectedPresetId === 'chromatic');
    listEl.innerHTML = '';
    for (const c of items) {
      const notes = c.targets.map((t) => formatMidiNote(t.midi, flats)).join(' ');
      const fav = this.data.favorites.includes(c.id) ? '★ ' : '';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `preset-row${c.id === this.data.selectedPresetId ? ' selected' : ''}`;
      row.style.minHeight = '52px';
      row.innerHTML = `
        <div class="preset-meta">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <span class="preset-title" style="font-size:13px">${fav}${escapeHtml(c.title)}</span>
            <span style="font-size:11px;color:var(--ink-mid)">${escapeHtml(c.instrumentShort)}</span>
          </div>
          <div style="font-size:11px;color:var(--ink-dim);margin-top:2px">${escapeHtml(notes)}</div>
        </div>
      `;
      row.addEventListener('click', () => {
        this.selectPreset(c.id);
        this.setOverlay(this.drawerOverlay, false);
        this.navigate(0);
      });
      listEl.appendChild(row);
    }
  }

  private renderSetupTabs(): void {
    this.q('#setup-indicator').style.transform = `translate3d(${this.setupTab * 100}%, 0, 0)`;
    this.q('#setup-tabs')
      .querySelectorAll<HTMLButtonElement>('[data-stab]')
      .forEach((b, idx) => b.classList.toggle('active', idx === this.setupTab));
    const showLive = this.setupTab <= 1;
    this.setupLiveBarEl.style.display = showLive ? 'flex' : 'none';
    this.setupMicBtnEl.style.display = showLive ? 'inline-flex' : 'none';
  }

  private renderSetupContent(): void {
    const el = this.q('#setup-content');
    if (this.setupTab === 0) {
      el.innerHTML = `
        <div class="setup-panel">
          <div class="btn-row">
            <button type="button" class="s-btn" id="btn-cap-open">1. Open</button>
            <button type="button" class="s-btn primary" id="btn-cap-fret">2. Fret 12</button>
          </div>
          ${this.captureSummary ? `<span class="micro">${escapeHtml(this.captureSummary)}</span>` : ''}
          <div class="rule"></div>
          ${this.intonationHeadline ? `<div class="setup-headline">${escapeHtml(this.intonationHeadline)}</div>` : ''}
          <div class="setup-result">${escapeHtml(this.intonationResult)}</div>
        </div>
      `;
      el.querySelector('#btn-cap-open')?.addEventListener('click', () => {
        const m = this.engine.currentSnapshot.measurement;
        if (!this.engine.currentSnapshot.running || !m) {
          this.showBanner('Hold the open string steady until a stable reading is available.');
          return;
        }
        this.openCapture = m;
        this.captureSummary = `OPEN ${m.frequencyHz.toFixed(2)} HZ ± ${m.uncertaintyCents.toFixed(1)}¢`;
        this.intonationHeadline = '';
        this.intonationResult = 'Open string captured. Now play fret 12 and tap 2. Fret 12.';
        this.renderSetupContent();
      });
      el.querySelector('#btn-cap-fret')?.addEventListener('click', () => {
        if (!this.openCapture) {
          this.showBanner('Capture the open string first.');
          return;
        }
        const m = this.engine.currentSnapshot.measurement;
        if (!this.engine.currentSnapshot.running || !m) {
          this.showBanner('Hold the 12th fret note steady until a stable reading is available.');
          return;
        }
        const res = compareIntonation(this.openCapture, m, this.data.settings.toleranceCents);
        this.captureSummary = `OPEN ${this.openCapture.frequencyHz.toFixed(2)} HZ  ·  FRET 12 ${m.frequencyHz.toFixed(2)} HZ`;
        this.intonationHeadline = res.headline;
        this.intonationResult = `${res.deviationCents >= 0 ? '+' : ''}${res.deviationCents.toFixed(1)}¢ ± ${res.uncertaintyCents.toFixed(1)}¢\n${res.guidance}`;
        this.renderSetupContent();
      });
    } else if (this.setupTab === 1) {
      el.innerHTML = `
        <div class="setup-panel">
          <div class="btn-row">
            <button type="button" class="s-btn" id="btn-base">1. Baseline</button>
            <button type="button" class="s-btn primary" id="btn-rescan">2. Rescan</button>
          </div>
          <div class="rule"></div>
          <div class="setup-result">${escapeHtml(this.stabilityResult)}</div>
        </div>
      `;
      el.querySelector('#btn-base')?.addEventListener('click', () => {
        const scan = this.collectAllStringsScan();
        if (typeof scan === 'string') {
          this.showBanner(scan);
          return;
        }
        this.baselineScan = scan;
        this.baselineChoiceId = this.activeChoice().id;
        this.engine.resetProgress();
        this.stabilityResult = 'Baseline saved. Play normally, then pluck every string again and tap 2. Rescan.';
        this.renderSetupContent();
      });
      el.querySelector('#btn-rescan')?.addEventListener('click', () => {
        if (!this.baselineScan || this.baselineChoiceId !== this.activeChoice().id) {
          this.showBanner('Save a baseline for this tuning preset first.');
          return;
        }
        const after = this.collectAllStringsScan();
        if (typeof after === 'string') {
          this.showBanner(after);
          return;
        }
        const tol = this.data.settings.toleranceCents;
        const lines = this.baselineScan.map((b, i) => {
          const drift = centsBetween(after[i]!.pitch.frequencyHz, b.pitch.frequencyHz);
          const tag = Math.abs(drift) <= tol ? 'Stable' : drift < 0 ? 'Dropped' : 'Sharp';
          return `${b.label}   ${drift >= 0 ? '+' : ''}${drift.toFixed(1)}¢ · ${tag}`;
        });
        this.stabilityResult = lines.join('\n');
        this.renderSetupContent();
      });
    } else if (this.setupTab === 2) {
      el.innerHTML = `
        <div class="setup-panel">
          <div class="seg-row">
            <button type="button" class="seg-btn${!this.tensionImperial ? ' active' : ''}" id="unit-si">kg/m (SI)</button>
            <button type="button" class="seg-btn${this.tensionImperial ? ' active' : ''}" id="unit-imp">lb/in</button>
          </div>
          <div class="btn-row-3">
            <button type="button" class="s-btn compact" id="tp-e4">.010 E4</button>
            <button type="button" class="s-btn compact" id="tp-e2">.046 E2</button>
            <button type="button" class="s-btn compact" id="tp-e1">.105 E1</button>
          </div>
          <div class="field-grid">
            <div class="field">
              <label class="micro" for="t-scale">Scale (in)</label>
              <input class="s-input" id="t-scale" value="25.5" inputmode="decimal" />
            </div>
            <div class="field">
              <label class="micro" for="t-hz">Pitch (Hz)</label>
              <input class="s-input" id="t-hz" value="82.41" inputmode="decimal" />
            </div>
          </div>
          <div class="field">
            <label class="micro" for="t-weight">${this.tensionImperial ? 'Unit weight (lb/in)' : 'Unit weight (kg/m)'}</label>
            <input class="s-input" id="t-weight" value="${this.tensionImperial ? '0.0003766' : '0.006725'}" inputmode="decimal" />
          </div>
          <button type="button" class="s-btn primary" id="t-calc">Calculate</button>
          <div class="rule"></div>
          <div style="font-size:20px;font-weight:700" id="t-out">${escapeHtml(this.tensionResult)}</div>
        </div>
      `;
      const scaleIn = el.querySelector<HTMLInputElement>('#t-scale')!;
      const hzIn = el.querySelector<HTMLInputElement>('#t-hz')!;
      const wIn = el.querySelector<HTMLInputElement>('#t-weight')!;
      el.querySelector('#unit-si')?.addEventListener('click', () => {
        this.tensionImperial = false;
        this.renderSetupContent();
      });
      el.querySelector('#unit-imp')?.addEventListener('click', () => {
        this.tensionImperial = true;
        this.renderSetupContent();
      });
      el.querySelector('#tp-e4')?.addEventListener('click', () => {
        scaleIn.value = '25.5';
        hzIn.value = '329.63';
        wIn.value = this.tensionImperial ? '0.00002215' : '0.0003955';
      });
      el.querySelector('#tp-e2')?.addEventListener('click', () => {
        scaleIn.value = '25.5';
        hzIn.value = '82.41';
        wIn.value = this.tensionImperial ? '0.0003766' : '0.006725';
      });
      el.querySelector('#tp-e1')?.addEventListener('click', () => {
        scaleIn.value = '34.0';
        hzIn.value = '41.20';
        wIn.value = this.tensionImperial ? '0.002010' : '0.03589';
      });
      el.querySelector('#t-calc')?.addEventListener('click', () => {
        const res = calculateTension(
          Number(scaleIn.value),
          Number(hzIn.value),
          Number(wIn.value),
          this.tensionImperial,
        );
        if (typeof res === 'string') {
          this.showBanner(res);
          return;
        }
        this.tensionResult = `${res.poundsForce.toFixed(2)} lb  ·  ${res.newtons.toFixed(1)} N`;
        const out = el.querySelector('#t-out');
        if (out) out.textContent = this.tensionResult;
      });
    } else {
      el.innerHTML = `
        <div class="setup-panel">
          <input class="s-input" id="pr-name" placeholder="Instrument name" maxlength="60" />
          <input class="s-input" id="pr-gauges" placeholder="Gauges (e.g. .010 – .046)" maxlength="48" />
          <input class="s-input" id="pr-notes" placeholder="Setup notes" maxlength="240" />
          <button type="button" class="s-btn primary compact" id="pr-save">Save current preset as profile</button>
          <div id="pr-list"></div>
        </div>
      `;
      el.querySelector('#pr-save')?.addEventListener('click', () => {
        const name = (el.querySelector('#pr-name') as HTMLInputElement).value.trim().slice(0, 60);
        if (!name) {
          this.showBanner('Enter an instrument profile name.');
          return;
        }
        const profile: InstrumentProfile = {
          id: `prof-${Date.now()}`,
          name,
          presetId: this.activeChoice().id,
          referenceHz: this.data.settings.referenceHz,
          scaleInches: '25.5',
          gauges: (el.querySelector('#pr-gauges') as HTMLInputElement).value.trim().slice(0, 48),
          notes: (el.querySelector('#pr-notes') as HTMLInputElement).value.trim().slice(0, 240),
          updatedAt: Date.now(),
        };
        this.data.profiles = [profile, ...this.data.profiles].slice(0, 64);
        saveData(this.data);
        this.renderSetupContent();
      });
      const list = el.querySelector('#pr-list')!;
      for (const p of this.data.profiles) {
        const card = document.createElement('div');
        card.className = 'profile-card';

        const titleEl = document.createElement('strong');
        titleEl.style.fontSize = '14px';
        titleEl.textContent = p.name;

        const metaEl = document.createElement('span');
        metaEl.style.fontSize = '12px';
        metaEl.style.color = 'var(--ink-mid)';
        metaEl.textContent = `${p.presetId} · A4 ${p.referenceHz} Hz${p.gauges ? ` · ${p.gauges}` : ''}`;

        card.append(titleEl, metaEl);
        if (p.notes) {
          const notesEl = document.createElement('span');
          notesEl.style.fontSize = '12px';
          notesEl.style.color = 'var(--ink-dim)';
          notesEl.textContent = p.notes;
          card.appendChild(notesEl);
        }

        const actions = document.createElement('div');
        actions.className = 'btn-row';
        actions.style.marginTop = '4px';

        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 's-btn compact';
        loadBtn.textContent = 'Load';
        loadBtn.addEventListener('click', () => {
          this.data.settings.referenceHz = p.referenceHz;
          this.selectPreset(p.presetId);
          this.navigate(0);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 's-btn compact';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => {
          this.data.profiles = this.data.profiles.filter((x) => x.id !== p.id);
          saveData(this.data);
          this.renderSetupContent();
        });

        actions.append(loadBtn, delBtn);
        card.appendChild(actions);
        list.appendChild(card);
      }
    }
  }

  private collectAllStringsScan(): { label: string; pitch: PitchMeasurement }[] | string {
    const choice = this.activeChoice();
    if (choice.targets.length === 0) return 'Select an instrument preset first.';
    const measured = this.engine.currentSnapshot.measuredPerString;
    const out: { label: string; pitch: PitchMeasurement }[] = [];
    for (let i = 0; i < choice.targets.length; i++) {
      const m = measured[i];
      if (!m) return 'Pluck every string until stable before saving the scan.';
      out.push({
        label: `${choice.targets[i]!.label} · ${formatMidiNote(choice.targets[i]!.midi, this.data.settings.preferFlats)}`,
        pitch: m,
      });
    }
    return out;
  }

  private renderSettings(): void {
    const s = this.data.settings;
    const container = this.q('#settings-content');
    const switches: [keyof typeof s, string][] = [
      ['preferFlats', 'Flat notation (Bb, Eb)'],
      ['autoAdvance', 'Auto-advance'],
      ['strobe', 'Strobe tape'],
      ['keepScreenAwake', 'Keep screen awake'],
      ['hapticFeedback', 'Haptic lock'],
      ['soundFeedback', 'In-tune chime'],
      ['reducedMeterMotion', 'Reduced meter motion'],
      ['largeText', 'Large note'],
    ];

    container.innerHTML = `
      <div style="padding-top:6px">
        <div class="set-row" style="border-bottom:none">
          <span class="set-label">A4 Pitch</span>
          <div class="stepper">
            <button type="button" id="set-ref-minus" aria-label="Decrease A4">−</button>
            <span class="step-val">${s.referenceHz} Hz</span>
            <button type="button" id="set-ref-plus" aria-label="Increase A4">+</button>
          </div>
        </div>
        <div class="seg-row" style="padding-bottom:12px;border-bottom:1px solid var(--rule)" id="set-ref-presets">
          ${[432, 440, 442, 444]
            .map(
              (hz) =>
                `<button type="button" class="seg-btn${s.referenceHz === hz ? ' active' : ''}" data-sref="${hz}">${hz}</button>`,
            )
            .join('')}
        </div>

        <div class="set-row">
          <span class="set-label">Tolerance</span>
          <div class="tol-group" id="set-tols">
            ${[1, 2, 3, 5]
              .map(
                (t) =>
                  `<button type="button" class="tol-btn${s.toleranceCents === t ? ' active' : ''}" data-tol="${t}">±${t}</button>`,
              )
              .join('')}
          </div>
        </div>

        ${switches
          .map(
            ([key, label]) => `
          <button type="button" class="switch-row" role="switch" aria-checked="${Boolean(s[key])}" data-sw="${key}">
            <span class="set-label">${label}</span>
            <span class="switch-track${s[key] ? ' checked' : ''}"><span class="switch-thumb"></span></span>
          </button>
        `,
          )
          .join('')}

        <div class="set-row">
          <span class="set-label" id="hist-label">History (${this.data.historyCount})</span>
          <button type="button" id="set-clear-hist" style="font-size:13px;font-weight:600;color:${this.data.historyCount > 0 ? 'var(--red)' : 'var(--ink-dim)'}" ${this.data.historyCount === 0 ? 'disabled' : ''}>Clear</button>
        </div>

        <button type="button" class="set-row set-row-link" id="set-privacy">
          <span class="set-label">Privacy Policy</span>
          <span style="font-size:20px;color:var(--ink-mid)">›</span>
        </button>

        <a class="set-row set-row-link" href="${KOFI_URL}" target="_blank" rel="noopener noreferrer">
          <span class="set-label">Support on Ko-fi</span>
          <span style="font-size:12px;font-weight:600;color:var(--green)">ko-fi.com/ibrakaslana ↗</span>
        </a>

        <div class="about-block">
          <div class="about-row">
            <strong style="color:var(--ink)">Noctave Tuner Web</strong>
            <span>1.0.0 · Offline PWA</span>
          </div>
          <div class="about-row">
            <span>License: PolyForm Noncommercial 1.0.0</span>
            <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer" style="color:var(--ink-mid);text-decoration:none">GitHub ↗</a>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#set-ref-minus')?.addEventListener('click', () =>
      this.setReferenceHz(this.data.settings.referenceHz - 1),
    );
    container.querySelector('#set-ref-plus')?.addEventListener('click', () =>
      this.setReferenceHz(this.data.settings.referenceHz + 1),
    );
    container.querySelector('#set-ref-presets')?.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sref]');
      if (b) this.setReferenceHz(Number(b.dataset.sref));
    });
    container.querySelector('#set-tols')?.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tol]');
      if (!b) return;
      this.data.settings.toleranceCents = Number(b.dataset.tol);
      saveData(this.data);
      this.engine.configure(
        this.activeChoice(),
        this.data.settings.referenceHz,
        this.data.settings.toleranceCents,
        this.data.settings.autoAdvance,
        true,
      );
      this.renderSettings();
    });
    container.querySelectorAll<HTMLButtonElement>('[data-sw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.sw as keyof typeof s;
        (this.data.settings[key] as boolean) = !this.data.settings[key];
        saveData(this.data);
        this.applySettingsClasses();
        if (key === 'keepScreenAwake') {
          if (this.data.settings.keepScreenAwake && this.engine.currentSnapshot.running) {
            void this.acquireWakeLock();
          } else {
            this.releaseWakeLock();
          }
        }
        if (key === 'autoAdvance') {
          this.engine.configure(
            this.activeChoice(),
            this.data.settings.referenceHz,
            this.data.settings.toleranceCents,
            this.data.settings.autoAdvance,
            true,
          );
        }
        this.syncStaticUi();
      });
    });
    container.querySelector('#set-clear-hist')?.addEventListener('click', () => {
      this.data.historyCount = 0;
      saveData(this.data);
      this.renderSettings();
    });
    container.querySelector('#set-privacy')?.addEventListener('click', () =>
      this.setOverlay(this.privacyOverlay, true),
    );
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
