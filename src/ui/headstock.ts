import { compactTargetNumber, formatMidiNote, midiToFrequency } from '../core/notes';
import { headstockVisualId, isStripHeadstock, type PresetChoice } from '../core/presets';
import type { StringState } from '../core/session';

export interface HeadstockRoute {
  nutX: number;
  nutY: number;
  pegX: number;
  pegY: number;
  left: boolean;
  row: number;
}

const routeCache = new Map<string, HeadstockRoute[]>();
const SAFE_VISUAL_ID = /^[a-z0-9-]+$/;

export async function loadHeadstockRoutes(visualId: string): Promise<HeadstockRoute[]> {
  if (!SAFE_VISUAL_ID.test(visualId)) return [];
  const cached = routeCache.get(visualId);
  if (cached) return cached;
  try {
    const res = await fetch(`/assets/headstocks/${visualId}.svg`);
    if (!res.ok) return [];
    const text = await res.text();
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    const width = Number.parseFloat(svg?.getAttribute('width') ?? '160') || 160;
    const height = Number.parseFloat(svg?.getAttribute('height') ?? '300') || 300;
    const indexed: { idx: number; route: HeadstockRoute }[] = [];
    doc.querySelectorAll('path[data-target-index]').forEach((el) => {
      const idx = Number.parseInt(el.getAttribute('data-target-index') ?? '-1', 10);
      if (idx < 0) return;
      indexed.push({
        idx,
        route: {
          nutX: (Number.parseFloat(el.getAttribute('data-nut-x') ?? '0') || 0) / width,
          nutY: (Number.parseFloat(el.getAttribute('data-nut-y') ?? '0') || 0) / height,
          pegX: (Number.parseFloat(el.getAttribute('data-peg-x') ?? '0') || 0) / width,
          pegY: (Number.parseFloat(el.getAttribute('data-peg-y') ?? '0') || 0) / height,
          left: el.getAttribute('data-side') === 'left',
          row: Number.parseInt(el.getAttribute('data-row') ?? '0', 10) || 0,
        },
      });
    });
    indexed.sort((a, b) => a.idx - b.idx);
    const routes = indexed.map((i) => i.route);
    routeCache.set(visualId, routes);
    return routes;
  } catch {
    return [];
  }
}

export interface HeadstockRenderParams {
  container: HTMLElement;
  choice: PresetChoice;
  referenceHz: number;
  preferFlats: boolean;
  lockedTarget: number | null;
  activeTarget: number | null;
  states: readonly StringState[];
  onSelectTarget: (index: number) => void;
}

export class HeadstockView {
  private lastStructureKey = '';
  private routes: HeadstockRoute[] = [];
  private keyButtons: HTMLButtonElement[] = [];
  private overlaySvg: SVGSVGElement | null = null;
  private renderToken = 0;

  async render(params: HeadstockRenderParams): Promise<void> {
    const { choice, container, referenceHz, preferFlats } = params;
    const visualId = headstockVisualId(choice.instrument);
    const structureKey = `${choice.id}|${visualId ?? 'none'}|${preferFlats ? 'b' : '#'}|${referenceHz.toFixed(1)}`;

    if (structureKey !== this.lastStructureKey) {
      this.lastStructureKey = structureKey;
      const myToken = ++this.renderToken;
      this.routes = visualId ? await loadHeadstockRoutes(visualId) : [];
      if (myToken !== this.renderToken) return;
      this.buildStructure(container, choice, visualId, referenceHz, preferFlats, params.onSelectTarget);
    }

    this.updateDynamicState(params);
  }

  private buildStructure(
    container: HTMLElement,
    choice: PresetChoice,
    visualId: string | null,
    referenceHz: number,
    preferFlats: boolean,
    onSelect: (index: number) => void,
  ): void {
    container.innerHTML = '';
    this.keyButtons = [];
    this.overlaySvg = null;

    if (choice.targets.length === 0) {
      const div = document.createElement('div');
      div.className = 'stage-chromatic';
      div.innerHTML = '<span class="micro">CHROMATIC  ·  25–3500 HZ</span>';
      container.appendChild(div);
      return;
    }

    if (!visualId || !SAFE_VISUAL_ID.test(visualId) || this.routes.length < choice.targets.length) {
      const list = document.createElement('div');
      list.className = 'stage-list';
      choice.targets.forEach((t, idx) => {
        const note = formatMidiNote(t.midi, preferFlats);
        const hz = midiToFrequency(t.midi, referenceHz).toFixed(2);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'target-list-row';
        const lbl = document.createElement('span');
        lbl.className = 'tl-label';
        lbl.textContent = `${t.label} · ${note}`;
        const hzEl = document.createElement('span');
        hzEl.className = 'tl-hz';
        hzEl.textContent = `${hz} Hz`;
        btn.append(lbl, hzEl);
        btn.addEventListener('click', () => onSelect(idx));
        list.appendChild(btn);
        this.keyButtons.push(btn);
      });
      container.appendChild(list);
      return;
    }

    const strip = isStripHeadstock(visualId);
    const tall = visualId === 'acoustic-guitar-12';

    const makeKeyBtn = (idx: number, extraClass = ''): HTMLButtonElement => {
      const t = choice.targets[idx]!;
      const note = formatMidiNote(t.midi, preferFlats);
      const num = compactTargetNumber(t.label);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `string-key ${extraClass}`.trim();
      btn.setAttribute('aria-label', `String ${num}, ${note}`);
      const numEl = document.createElement('span');
      numEl.className = 'k-num';
      numEl.textContent = num;
      const noteEl = document.createElement('span');
      noteEl.className = 'k-note';
      noteEl.textContent = note;
      const dotEl = document.createElement('span');
      dotEl.className = 'k-dot';
      btn.append(numEl, noteEl, dotEl);
      btn.addEventListener('click', () => onSelect(idx));
      this.keyButtons[idx] = btn;
      return btn;
    };

    const makeHeadstockWrap = (): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = `headstock-wrap${tall ? ' tall' : ''}`;
      const img = document.createElement('img');
      img.className = 'headstock-img';
      img.src = `/assets/headstocks/${visualId}.svg`;
      img.alt = `${choice.instrumentShort} headstock`;
      img.draggable = false;
      wrap.appendChild(img);

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'headstock-overlay');
      svg.setAttribute('viewBox', tall ? '0 0 160 330' : '0 0 160 300');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      wrap.appendChild(svg);
      this.overlaySvg = svg;
      return wrap;
    };

    if (!strip) {
      const stage = document.createElement('div');
      stage.className = 'stage-flank';
      const wrap = makeHeadstockWrap();
      stage.appendChild(wrap);

      const leftCol = document.createElement('div');
      leftCol.className = 'flank-col left';
      const rightCol = document.createElement('div');
      rightCol.className = 'flank-col right';

      choice.targets.forEach((_t, idx) => {
        const route = this.routes[idx];
        if (!route) return;
        const holder = document.createElement('div');
        holder.className = 'flank-key-pos';
        const pct = Math.max(12, Math.min(88, route.pegY * 100));
        holder.style.top = `${pct}%`;
        holder.appendChild(makeKeyBtn(idx));
        (route.left ? leftCol : rightCol).appendChild(holder);
      });

      stage.appendChild(leftCol);
      stage.appendChild(rightCol);
      container.appendChild(stage);
    } else {
      const stage = document.createElement('div');
      stage.className = 'stage-strip';
      const artBox = document.createElement('div');
      artBox.className = 'stage-art-box';
      artBox.appendChild(makeHeadstockWrap());
      stage.appendChild(artBox);

      const dock = document.createElement('div');
      dock.className = 'string-dock';
      const total = choice.targets.length;
      if (total <= 6) {
        const row = document.createElement('div');
        row.className = 'string-row';
        for (let i = 0; i < total; i++) row.appendChild(makeKeyBtn(i, 'compact'));
        dock.appendChild(row);
      } else {
        const split = total === 12 ? 6 : total === 9 ? 5 : 4;
        const cls = total > 9 ? 'wide' : 'compact';
        const row1 = document.createElement('div');
        row1.className = 'string-row';
        const row2 = document.createElement('div');
        row2.className = 'string-row';
        for (let i = 0; i < total; i++) {
          (i < split ? row1 : row2).appendChild(makeKeyBtn(i, cls));
        }
        dock.appendChild(row1);
        dock.appendChild(row2);
      }
      stage.appendChild(dock);
      container.appendChild(stage);
    }
  }

  private updateDynamicState(params: HeadstockRenderParams): void {
    const { lockedTarget, activeTarget, states, choice } = params;
    this.keyButtons.forEach((btn, idx) => {
      const tuned = states[idx] === 'tuned';
      const locked = lockedTarget === idx;
      const active = locked || activeTarget === idx;
      btn.classList.toggle('tuned', tuned);
      btn.classList.toggle('locked', locked);
      btn.classList.toggle('active', active);
    });

    if (!this.overlaySvg) return;
    const tall = headstockVisualId(choice.instrument) === 'acoustic-guitar-12';
    const w = 160;
    const h = tall ? 330 : 300;
    const highlightIdx = lockedTarget ?? activeTarget;
    if (highlightIdx === null || !this.routes[highlightIdx]) {
      this.overlaySvg.innerHTML = '';
      return;
    }
    const r = this.routes[highlightIdx]!;
    const color = states[highlightIdx] === 'tuned' ? '#00c875' : '#f4f4f2';
    const px = (r.pegX * w).toFixed(1);
    const py = (r.pegY * h).toFixed(1);
    const nx = (r.nutX * w).toFixed(1);
    const ny = (r.nutY * h).toFixed(1);
    const bot = (h * 0.98).toFixed(1);
    this.overlaySvg.replaceChildren();
    const ns = 'http://www.w3.org/2000/svg';
    const pathEl = document.createElementNS(ns, 'path');
    pathEl.setAttribute('d', `M ${px} ${py} L ${nx} ${ny} L ${nx} ${bot}`);
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke', color);
    pathEl.setAttribute('stroke-width', '2');
    pathEl.setAttribute('stroke-linecap', 'round');
    const dotEl = document.createElementNS(ns, 'circle');
    dotEl.setAttribute('cx', px);
    dotEl.setAttribute('cy', py);
    dotEl.setAttribute('r', '5');
    dotEl.setAttribute('fill', '#0b0b0c');
    dotEl.setAttribute('stroke', color);
    dotEl.setAttribute('stroke-width', '2');
    this.overlaySvg.append(pathEl, dotEl);
  }
}
