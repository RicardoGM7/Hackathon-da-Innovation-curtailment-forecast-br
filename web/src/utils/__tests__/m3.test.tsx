import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  HealthResponse,
  PortfolioAtivoItem,
  PrevisaoDia,
  PrevisaoResponse,
} from '../../api/types';
import {
  PlantDetail,
  buildChartData,
  computeCauseBreakdown,
  resolveSelectedDia,
} from '../../components/PlantDetail';
import { ShapDrivers } from '../../components/ShapDrivers';
import { TopRiscosList } from '../../components/TopRiscosList';
import { App } from '../../App';

vi.mock('maplibre-gl', () => {
  class MockMap {
    private listeners = new Map<string, Array<(e?: unknown) => void>>();
    addControl() {}
    on(event: string, cb: (e?: unknown) => void) {
      const list = this.listeners.get(event) ?? [];
      list.push(cb);
      this.listeners.set(event, list);
      if (event === 'load') {
        queueMicrotask(() => cb());
      }
    }
    off() {}
    flyTo() {}
    remove() {}
  }

  class MockNavigationControl {}

  return {
    default: {
      Map: MockMap,
      NavigationControl: MockNavigationControl,
    },
    Map: MockMap,
    NavigationControl: MockNavigationControl,
  };
});

vi.mock('@deck.gl/mapbox', () => ({
  MapboxOverlay: class MockMapboxOverlay {
    setProps() {}
    finalize() {}
  },
}));

vi.mock('@deck.gl/layers', () => ({
  ColumnLayer: class MockColumnLayer {
    id: string;
    props: Record<string, unknown>;
    constructor(props: Record<string, unknown>) {
      this.id = String(props.id ?? 'col');
      this.props = props;
    }
  },
  ScatterplotLayer: class MockScatterplotLayer {
    id: string;
    props: Record<string, unknown>;
    constructor(props: Record<string, unknown>) {
      this.id = String(props.id ?? 'scatter');
      this.props = props;
    }
  },
}));

interface FakeNode {
  nodeType: number;
  nodeName: string;
  parentNode: FakeNode | null;
  childNodes: FakeNode[];
  ownerDocument: FakeDocument;
  textContent: string;
}

class FakeText implements FakeNode {
  nodeType = 3;
  nodeName = '#text';
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  ownerDocument: FakeDocument;
  data: string;

  constructor(data: string, ownerDocument: FakeDocument) {
    this.data = data;
    this.ownerDocument = ownerDocument;
  }

  get textContent() {
    return this.data;
  }

  set textContent(val: string) {
    this.data = val;
  }
}

class FakeElement implements FakeNode {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  ownerDocument: FakeDocument;
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  listeners = new Map<string, Array<(e: unknown) => void>>();
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  clientWidth = 340;
  clientHeight = 220;
  clientTop = 0;
  clientLeft = 0;
  scrollWidth = 340;
  scrollHeight = 220;
  value = '';
  disabled = false;
  selected = false;
  defaultSelected = false;
  tabIndex = 0;

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter(
      (n): n is FakeElement => n instanceof FakeElement,
    );
  }

  get options(): FakeElement[] {
    return this.querySelectorAll('option');
  }

  get id(): string {
    return this.attributes.get('id') ?? '';
  }

  set id(val: string) {
    this.attributes.set('id', val);
  }

  get className(): string {
    return this.attributes.get('class') ?? '';
  }

  set className(val: string) {
    this.attributes.set('class', val);
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.childNodes = [];
    if (val) {
      this.appendChild(this.ownerDocument.createTextNode(val));
    }
  }

  getBoundingClientRect() {
    return {
      width: 340,
      height: 220,
      top: 0,
      left: 0,
      right: 340,
      bottom: 220,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  }

  getClientRects() {
    return [this.getBoundingClientRect()];
  }

  getBBox() {
    return { x: 0, y: 0, width: 40, height: 14 };
  }

  getComputedTextLength() {
    return 40;
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode && child.parentNode instanceof FakeElement) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends FakeNode>(child: T, refChild: FakeNode | null): T {
    if (!refChild) {
      return this.appendChild(child);
    }
    if (child.parentNode && child.parentNode instanceof FakeElement) {
      child.parentNode.removeChild(child);
    }
    const idx = this.childNodes.indexOf(refChild);
    child.parentNode = this;
    if (idx === -1) {
      this.childNodes.push(child);
    } else {
      this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name: string, value: string) {
    const strVal = String(value);
    this.attributes.set(name, strVal);
    if (name === 'disabled') {
      this.disabled = true;
    } else if (name === 'tabindex') {
      this.tabIndex = Number(strVal);
    } else if (name === 'value') {
      this.value = strVal;
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    if (name === 'disabled' && this.disabled) {
      return true;
    }
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
    if (name === 'disabled') {
      this.disabled = false;
    }
  }

  addEventListener(type: string, handler: (e: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, handler: (e: unknown) => void) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((fn) => fn !== handler),
    );
  }

  dispatchEvent(event: {
    type: string;
    target?: unknown;
    currentTarget?: unknown;
    bubbles?: boolean;
    cancelable?: boolean;
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) {
    event.target ??= this;
    let stopped = false;
    event.stopPropagation ??= () => {
      stopped = true;
    };
    event.preventDefault ??= () => {};
    let cur: FakeNode | null = this;
    while (cur && !stopped) {
      if (cur instanceof FakeElement) {
        event.currentTarget = cur;
        const list = cur.listeners.get(event.type) ?? [];
        for (const handler of [...list]) {
          handler(event);
        }
      }
      cur = event.bubbles === false ? null : cur.parentNode;
    }
    if (!stopped && event.bubbles !== false) {
      this.ownerDocument.dispatchEvent({
        ...event,
        currentTarget: this.ownerDocument,
      });
    }
    return true;
  }

  click() {
    this.dispatchEvent({
      type: 'click',
      target: this,
      bubbles: true,
      cancelable: true,
    });
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  contains(target: FakeNode | null): boolean {
    let cur: FakeNode | null = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const out: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (parts.some((part) => matchesSimpleSelector(child, part))) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getElementsByClassName(names: string): FakeElement[] {
    const targets = names.trim().split(/\s+/).filter(Boolean);
    if (targets.length === 0) return [];
    const out: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        const classes = child.className.split(/\s+/);
        if (targets.every((cls) => classes.includes(cls))) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

function matchesSimpleSelector(el: FakeElement, selector: string): boolean {
  if (selector.startsWith('.')) {
    const cls = selector.slice(1);
    return el.className.split(/\s+/).includes(cls);
  }
  const attrMatch = /^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/.exec(selector);
  if (attrMatch) {
    return el.getAttribute(attrMatch[1]) === attrMatch[2];
  }
  const tagMatch = /^[a-zA-Z]+$/.exec(selector);
  if (tagMatch) {
    return el.tagName === selector.toUpperCase();
  }
  return false;
}

class FakeDocument {
  nodeType = 9;
  activeElement: FakeElement | null = null;
  defaultView: Record<string, unknown> | null = null;
  body: FakeElement;
  documentElement: FakeElement;
  private listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor() {
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text, this);
  }

  createComment(text: string): FakeText {
    return new FakeText(text, this);
  }

  getElementById(id: string): FakeElement | null {
    const visit = (node: FakeElement): FakeElement | null => {
      if (node.id === id) return node;
      for (const child of node.children) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this.documentElement);
  }

  addEventListener(type: string, handler: (e: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, handler: (e: unknown) => void) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((fn) => fn !== handler),
    );
  }

  dispatchEvent(event: {
    type: string;
    target?: unknown;
    currentTarget?: unknown;
  }) {
    event.currentTarget = this;
    const list = this.listeners.get(event.type) ?? [];
    for (const handler of [...list]) {
      handler(event);
    }
    return true;
  }
}

class FakeResizeObserver {
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
  }
  observe(target: Element) {
    this.cb(
      [
        {
          target,
          contentRect: {
            width: 340,
            height: 220,
            top: 0,
            left: 0,
            bottom: 220,
            right: 340,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          },
        } as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

const activeRafTimers = new Set<ReturnType<typeof setTimeout>>();

function setupDomEnvironment() {
  const doc = new FakeDocument();
  doc.activeElement = doc.body;
  const winListeners = new Map<string, Array<(e: unknown) => void>>();
  const store = new Map<string, string>();
  class FakeHTMLIFrameElement extends FakeElement {}
  const raf = (cb: (time: number) => void) => {
    const id = globalThis.setTimeout(() => {
      activeRafTimers.delete(id);
      cb(Date.now());
    }, 0);
    activeRafTimers.add(id);
    return id as unknown as number;
  };
  const cancelRaf = (id: number) => {
    const timerId = id as unknown as ReturnType<typeof setTimeout>;
    activeRafTimers.delete(timerId);
    globalThis.clearTimeout(timerId);
  };
  const win = {
    document: doc,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeElement,
    scrollX: 0,
    scrollY: 0,
    requestAnimationFrame: raf,
    cancelAnimationFrame: cancelRaf,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
    },
    addEventListener: (type: string, handler: (e: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(handler);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, handler: (e: unknown) => void) => {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(
        type,
        list.filter((fn) => fn !== handler),
      );
    },
  };

  doc.defaultView = win;

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLIFrameElement', FakeHTMLIFrameElement);
  vi.stubGlobal('Node', FakeElement);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', cancelRaf);

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  return { doc, win, container };
}

const sampleAtivos: PortfolioAtivoItem[] = [
  {
    ativo: {
      id_ons: 'CJU_PEBRN',
      nome: 'Brisa do Sertão',
      fonte: 'EOLICA',
      estado: 'PE',
      subsistema: 'NE',
      latitude: -8.5,
      longitude: -37.2,
      potencia_mw: 180,
    },
    risco_severo: [0.22, 0.35, 0.48, 0.31, 0.25, 0.19, 0.14],
    mwh_previsto: [520, 740, 910, 610, 480, 320, 240],
    alerta: [false, false, false, false, false, false, false],
  },
  {
    ativo: {
      id_ons: 'CJU_MGARN',
      nome: 'Conj. Arinos 2 500 kV',
      fonte: 'SOLAR',
      estado: 'MG',
      subsistema: 'SE',
      latitude: -15.9,
      longitude: -46.1,
      potencia_mw: 420,
    },
    risco_severo: [0.58, 0.96, 0.72, 0.45, 0.33, 0.21, 0.15],
    mwh_previsto: [1250, 4305, 2200, 980, 620, 410, 310],
    alerta: [false, true, true, false, false, false, false],
  },
  {
    ativo: {
      id_ons: 'CJU_BAEOL',
      nome: 'Ventos da Bahia III',
      fonte: 'EOLICA',
      estado: 'BA',
      subsistema: 'NE',
      latitude: -11.4,
      longitude: -41.9,
      potencia_mw: 260,
    },
    risco_severo: [0.81, 0.64, 0.55, 0.38, 0.29, 0.22, 0.18],
    mwh_previsto: [2150, 1780, 1340, 890, 540, 380, 290],
    alerta: [true, false, false, false, false, false, false],
  },
];

function makeSamplePrevisao(options?: {
  withNullLoss?: boolean;
  allNullObserved?: boolean;
  zeroCauses?: boolean;
}): PrevisaoResponse {
  const withNullLoss = options?.withNullLoss ?? false;
  const allNullObserved = options?.allNullObserved ?? false;
  const zeroCauses = options?.zeroCauses ?? false;

  const dias: PrevisaoDia[] = [
    {
      data_alvo: '2026-09-20',
      horizonte: 1,
      prob_corte: 0.65,
      prob_corte_severo: 0.58,
      alerta: false,
      mwh_previsto: 1250,
      perda_estimada_reais: withNullLoss ? null : 225000,
      causas: zeroCauses
        ? { ENE: 0, CNF: 0, REL: 0 }
        : { ENE: 0.7, CNF: 0.2, REL: 0.1 },
      causa_provavel: 'ENE',
      observado: allNullObserved
        ? null
        : { houve_corte: true, corte_severo: false, mwh: 1120, causa: 'ENE' },
    },
    {
      data_alvo: '2026-09-21',
      horizonte: 2,
      prob_corte: 0.98,
      prob_corte_severo: 0.96,
      alerta: true,
      mwh_previsto: 4305,
      perda_estimada_reais: withNullLoss ? null : 774900,
      causas: zeroCauses
        ? { ENE: 0, CNF: 0, REL: 0 }
        : { ENE: 0.84, CNF: 0.11, REL: 0.05 },
      causa_provavel: 'ENE',
      observado: allNullObserved
        ? null
        : { houve_corte: false, corte_severo: false, mwh: 0, causa: null },
    },
    {
      data_alvo: '2026-09-22',
      horizonte: 3,
      prob_corte: 0.82,
      prob_corte_severo: 0.72,
      alerta: true,
      mwh_previsto: 2200,
      perda_estimada_reais: withNullLoss ? null : 396000,
      causas: { ENE: 0.6, CNF: 0.25, REL: 0.15 },
      causa_provavel: 'ENE',
      observado: null,
    },
    {
      data_alvo: '2026-09-23',
      horizonte: 4,
      prob_corte: 0.52,
      prob_corte_severo: 0.45,
      alerta: false,
      mwh_previsto: 980,
      perda_estimada_reais: withNullLoss ? null : 176400,
      causas: { ENE: 0.5, CNF: 0.3, REL: 0.2 },
      causa_provavel: 'ENE',
      observado: null,
    },
    {
      data_alvo: '2026-09-24',
      horizonte: 5,
      prob_corte: 0.41,
      prob_corte_severo: 0.33,
      alerta: false,
      mwh_previsto: 620,
      perda_estimada_reais: withNullLoss ? null : 111600,
      causas: { ENE: 0.4, CNF: 0.4, REL: 0.2 },
      causa_provavel: 'CNF',
      observado: null,
    },
    {
      data_alvo: '2026-09-25',
      horizonte: 6,
      prob_corte: 0.3,
      prob_corte_severo: 0.21,
      alerta: false,
      mwh_previsto: 410,
      perda_estimada_reais: withNullLoss ? null : 73800,
      causas: { ENE: 0.3, CNF: 0.5, REL: 0.2 },
      causa_provavel: 'CNF',
      observado: null,
    },
    {
      data_alvo: '2026-09-26',
      horizonte: 7,
      prob_corte: 0.22,
      prob_corte_severo: 0.15,
      alerta: false,
      mwh_previsto: 310,
      perda_estimada_reais: withNullLoss ? null : 55800,
      causas: { ENE: 0.35, CNF: 0.35, REL: 0.3 },
      causa_provavel: 'ENE',
      observado: null,
    },
  ];

  return {
    ativo: sampleAtivos[1].ativo,
    total_mwh_previsto: 10075,
    total_perda_estimada_reais: withNullLoss ? null : 1813500,
    dias,
  };
}

const demoHealth: HealthResponse = {
  fonte_dados: 'demo',
  n_ativos: 270,
  aviso: 'Modo demonstração sintético.',
};

afterEach(() => {
  for (const timerId of activeRafTimers) {
    globalThis.clearTimeout(timerId);
  }
  activeRafTimers.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('M3 pure helpers (PlantDetail)', () => {
  it('resolveSelectedDia matches horizonte regardless of array order and handles edge cases', () => {
    const dias = makeSamplePrevisao().dias;
    const reversed = [...dias].reverse();

    const d2 = resolveSelectedDia(reversed, 1);
    expect(d2?.horizonte).toBe(2);
    expect(d2?.prob_corte_severo).toBe(0.96);

    // Out-of-bounds clamps to 0..6
    expect(resolveSelectedDia(dias, -3)?.horizonte).toBe(1);
    expect(resolveSelectedDia(dias, 99)?.horizonte).toBe(7);
    expect(resolveSelectedDia([], 0)).toBeNull();
  });

  it('buildChartData sorts D+1..D+7, highlights active day, and preserves 0 vs null observado', () => {
    const dias = makeSamplePrevisao().dias;
    const shuffled = [dias[3], dias[0], dias[6], dias[1], dias[2], dias[5], dias[4]];

    const chart = buildChartData(shuffled, 1);
    expect(chart.map((c) => c.label)).toEqual([
      'D+1',
      'D+2',
      'D+3',
      'D+4',
      'D+5',
      'D+6',
      'D+7',
    ]);
    expect(chart[1].isActiveDay).toBe(true);
    expect(chart[1].alerta).toBe(true);
    expect(chart[1].riscoPct).toBe(96);
    expect(chart[0].observadoMwh).toBe(1120);
    // Day 2 has observado: { mwh: 0 }, must remain 0 (not null)
    expect(chart[1].observadoMwh).toBe(0);
    // Day 3 has observado: null
    expect(chart[2].observadoMwh).toBeNull();
  });

  it('computeCauseBreakdown handles 0..1 fractions, 0..100 values, rounding to 100%, and zero-sum', () => {
    const frac = computeCauseBreakdown({ ENE: 0.84, CNF: 0.11, REL: 0.05 });
    expect(frac.hasData).toBe(true);
    expect(frac.items.map((i) => `${i.code}:${i.pct}`)).toEqual([
      'ENE:84',
      'CNF:11',
      'REL:5',
    ]);

    const pct100 = computeCauseBreakdown({ ENE: 50, CNF: 33.3, REL: 16.7 });
    expect(pct100.hasData).toBe(true);
    expect(pct100.items.reduce((acc, i) => acc + i.pct, 0)).toBe(100);

    const equalThirds = computeCauseBreakdown({ ENE: 1, CNF: 1, REL: 1 });
    expect(equalThirds.hasData).toBe(true);
    expect(equalThirds.items.reduce((acc, i) => acc + i.pct, 0)).toBe(100);

    const zero = computeCauseBreakdown({ ENE: 0, CNF: 0, REL: 0 });
    expect(zero.hasData).toBe(false);
    expect(zero.items.every((i) => i.pct === 0)).toBe(true);

    expect(computeCauseBreakdown(null).hasData).toBe(false);
  });
});

describe('M3 TopRiscosList component', () => {
  it('renders heading with count, sorted descending risk, min-h-[44px], aria-pressed, and click callback', () => {
    const { container } = setupDomEnvironment();
    const onSelect = vi.fn();

    const root = createRoot(container as unknown as Element);
    act(() => {
      root.render(
        <TopRiscosList
          ativos={sampleAtivos}
          horizonIndex={1}
          selectedPlantId="CJU_MGARN"
          onSelectPlant={onSelect}
        />,
      );
    });

    expect(container.textContent).toContain('Top Riscos (7d) · 3 usinas');
    expect(container.textContent).toContain('D+2');

    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(3);

    // At horizonIndex=1 (D+2): CJU_MGARN (96%) > CJU_BAEOL (64%) > CJU_PEBRN (35%)
    expect(buttons[0].textContent).toContain('Conj. Arinos 2 500 kV');
    expect(buttons[0].textContent).toContain('96%');
    expect(buttons[0].textContent).toContain('4.305 MWh');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[0].className).toContain('min-h-[44px]');
    expect(buttons[0].getAttribute('aria-label')).toContain('96%');

    expect(buttons[1].textContent).toContain('Ventos da Bahia III');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('false');
    expect(buttons[2].textContent).toContain('Brisa do Sertão');

    act(() => {
      buttons[1].click();
    });
    expect(onSelect).toHaveBeenCalledWith('CJU_BAEOL');

    act(() => {
      root.unmount();
    });
  });

  it('renders loading skeleton and empty filtered state with Limpar filtros button', () => {
    const loadingHtml = renderToStaticMarkup(
      <TopRiscosList
        ativos={[]}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={() => {}}
        isLoading={true}
      />,
    );
    expect(loadingHtml).toContain('Carregando lista Top Riscos');
    expect(loadingHtml).toContain('role="status"');

    const { container } = setupDomEnvironment();
    const onClear = vi.fn();
    const root = createRoot(container as unknown as Element);
    act(() => {
      root.render(
        <TopRiscosList
          ativos={[]}
          horizonIndex={0}
          selectedPlantId={null}
          onSelectPlant={() => {}}
          isLoading={false}
          hasActiveFilters={true}
          onClearFilters={onClear}
        />,
      );
    });

    expect(container.textContent).toContain(
      'Nenhuma usina encontrada para os filtros aplicados.',
    );
    const clearBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Limpar filtros'));
    expect(clearBtn).toBeDefined();
    expect(clearBtn!.className).toContain('min-h-[44px]');

    act(() => {
      clearBtn!.click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
  });
});

describe('M3 ShapDrivers component', () => {
  it('renders Ilustrativo badge, custom title, positive/negative/zero signed impacts, and empty fallback', () => {
    const html = renderToStaticMarkup(
      <ShapDrivers
        drivers={[
          { rotulo: 'Padrão de fim de semana', impacto: 1.3 },
          { rotulo: 'Carga regional absorvendo', impacto: -0.42 },
          { rotulo: 'Fator neutro', impacto: -0.0001 },
        ]}
      />,
    );
    expect(html).toContain('Por que a IA alertou? (SHAP)');
    expect(html).toContain('Ilustrativo');
    expect(html).toContain('Padrão de fim de semana');
    expect(html).toContain('+1,30');
    expect(html).toContain('-0,42');
    expect(html).toContain('0,00');
    expect(html).not.toContain('-0,00');

    const emptyHtml = renderToStaticMarkup(<ShapDrivers drivers={[]} />);
    expect(emptyHtml).toContain('Ilustrativo');
    expect(emptyHtml).toContain('Nenhum fator ilustrativo disponível');
  });
});

describe('M3 PlantDetail component', () => {
  it('renders loading skeleton, handles error + retry refetch, and displays 3 cards, Recharts SVG, observado toggle, causes, and SHAP', async () => {
    const { container } = setupDomEnvironment();
    let callCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({ detail: 'Falha temporária' }),
            { status: 500 },
          );
        }
        return new Response(JSON.stringify(makeSamplePrevisao()), {
          status: 200,
        });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onClose = vi.fn();

    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <PlantDetail
            selectedIdOns="CJU_MGARN"
            selectedDate="2026-09-19"
            debouncedPrice={180}
            priceMwh={180}
            horizonIndex={1}
            onClose={onClose}
            fallbackAtivo={sampleAtivos[1]}
          />
        </QueryClientProvider>,
      );
    });

    // After failed 1st fetch, ApiErrorBanner with "Tentar novamente" appears
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    expect(container.textContent).toContain(
      'Não foi possível carregar os dados da API',
    );
    const retryBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Tentar novamente'));
    expect(retryBtn).toBeDefined();

    // Retry triggers 2nd fetch and resolves data
    await act(async () => {
      retryBtn!.click();
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(callCount).toBe(2);
    expect(container.textContent).toContain('Conj. Arinos 2 500 kV');
    expect(container.textContent).toContain('Solar');
    expect(container.textContent).toContain('MG');
    expect(container.textContent).toContain('420 MW');

    // 3 Metric Cards for D+2
    expect(container.textContent).toContain('96%');
    expect(container.textContent).toContain('Risco D+2');
    expect(container.textContent).toContain('4.305 MWh');
    expect(container.textContent).toContain('R$ 775 mil');
    expect(container.textContent).toContain('Impacto (estimativa)');
    expect(container.textContent).toContain('Estimativa · R$ 180/MWh');

    // Recharts 7-day SVG rendered
    expect(container.textContent).toContain('Previsão 7 Dias (D+1 a D+7)');
    const svgs = container.querySelectorAll('svg');
    expect(svgs.length).toBeGreaterThan(0);

    // Toggle "Mostrar observado"
    const obsToggle = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Mostrar observado'));
    expect(obsToggle).toBeDefined();
    expect(obsToggle!.getAttribute('aria-pressed')).toBe('false');
    expect(obsToggle!.className).toContain('min-h-[44px]');

    act(() => {
      obsToggle!.click();
    });
    expect(obsToggle!.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Observado (MWh)');
    expect(container.textContent).toContain(
      'Observado exibido apenas para os dias já realizados.',
    );

    // Causa provável
    expect(container.textContent).toContain('Causa provável');
    expect(container.textContent).toContain('ENE 84%');
    expect(container.textContent).toContain('CNF');
    expect(container.textContent).toContain('11%');
    expect(container.textContent).toContain('REL');
    expect(container.textContent).toContain('5%');

    // SHAP Drivers
    expect(container.textContent).toContain('Por que a IA alertou? (SHAP)');
    expect(container.textContent).toContain('Ilustrativo');
    expect(container.textContent).toContain('Padrão de fim de semana');

    // Close button >=44px
    const closeBtn = container.querySelector(
      '[aria-label="Fechar detalhes da usina"]',
    );
    expect(closeBtn).not.toBeNull();
    expect(closeBtn!.className).toContain('min-h-[44px]');
    expect(closeBtn!.className).toContain('min-w-[44px]');

    act(() => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
    queryClient.clear();
  });

  it('handles unset price, mwh * preco fallback, all-null observado, zero-sum causas, and loading skeleton', async () => {
    const { container } = setupDomEnvironment();
    let resolveFirstFetch!: (res: Response) => void;
    let fetchCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        fetchCount += 1;
        if (fetchCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify(
              makeSamplePrevisao({
                withNullLoss: true,
                allNullObserved: true,
                zeroCauses: true,
              }),
            ),
            { status: 200 },
          ),
        );
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onFocusPriceInput = vi.fn();

    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <PlantDetail
            selectedIdOns="CJU_MGARN"
            selectedDate="2026-09-19"
            debouncedPrice={null}
            priceMwh={null}
            horizonIndex={1}
            onClose={() => {}}
            onFocusPriceInput={onFocusPriceInput}
            fallbackAtivo={sampleAtivos[1]}
          />
        </QueryClientProvider>,
      );
    });

    // While pending, skeleton is visible
    expect(
      container.querySelector('[aria-label="Carregando detalhes da usina"]'),
    ).not.toBeNull();

    // Resolve with null perda_estimada_reais, all-null observado, zero-sum causes
    await act(async () => {
      resolveFirstFetch(
        new Response(
          JSON.stringify(
            makeSamplePrevisao({
              withNullLoss: true,
              allNullObserved: true,
              zeroCauses: true,
            }),
          ),
          { status: 200 },
        ),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    // Price unset -> "informe o preço" button triggers focus callback
    const priceBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.trim() === 'informe o preço');
    expect(priceBtn).toBeDefined();
    act(() => {
      priceBtn!.click();
    });
    expect(onFocusPriceInput).toHaveBeenCalledTimes(1);

    // Zero-sum causas fallback
    expect(container.textContent).toContain(
      'Distribuição detalhada de causas indisponível para este dia.',
    );

    // All-null observado status message when toggled
    const obsToggle = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Mostrar observado'));
    act(() => {
      obsToggle!.click();
    });
    expect(container.textContent).toContain(
      'Sem dados observados disponíveis para esta emissão.',
    );

    // Now set priceMwh=200 while perda_estimada_reais is null -> fallback computes 4305 * 200 = R$ 861 mil
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <PlantDetail
            selectedIdOns="CJU_MGARN"
            selectedDate="2026-09-19"
            debouncedPrice={200}
            priceMwh={200}
            horizonIndex={1}
            onClose={() => {}}
            onFocusPriceInput={onFocusPriceInput}
            fallbackAtivo={sampleAtivos[1]}
          />
        </QueryClientProvider>,
      );
      await new Promise((r) => setTimeout(r, 25));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(container.textContent).toContain('R$ 861 mil');
    expect(container.textContent).toContain('Estimativa · R$ 200/MWh');

    act(() => {
      root.unmount();
    });
    queryClient.clear();
  });
});

describe('M3 App integration', () => {
  it('selecting a plant from TopRiscosList fetches /previsao/{id_ons}, opens PlantDetail, and close button unmounts it', async () => {
    const { container } = setupDomEnvironment();
    const previsaoUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/health')) {
          return new Response(JSON.stringify(demoHealth), { status: 200 });
        }
        if (url.includes('/datas')) {
          return new Response(
            JSON.stringify({
              datas: ['2026-09-19'],
              primeira: '2026-09-19',
              ultima: '2026-09-19',
            }),
            { status: 200 },
          );
        }
        if (url.includes('/portfolio')) {
          return new Response(
            JSON.stringify({
              horizontes: [1, 2, 3, 4, 5, 6, 7],
              total_mwh_por_horizonte: [3920, 6825, 4450, 2480, 1640, 1110, 840],
              total_perda_estimada_reais: null,
              ativos: sampleAtivos,
            }),
            { status: 200 },
          );
        }
        if (url.includes('/previsao/')) {
          previsaoUrls.push(url);
          return new Response(JSON.stringify(makeSamplePrevisao()), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>,
      );
      await new Promise((r) => setTimeout(r, 25));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const arinosBtn = container
      .querySelectorAll('button')
      .find((b) => b.textContent.includes('Conj. Arinos 2 500 kV'));
    expect(arinosBtn).toBeDefined();

    await act(async () => {
      arinosBtn!.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(previsaoUrls.some((u) => u.includes('/previsao/CJU_MGARN'))).toBe(
      true,
    );
    expect(
      container.querySelector(
        '[aria-label="Resumo da usina Conj. Arinos 2 500 kV"]',
      ),
    ).not.toBeNull();
    expect(container.textContent).toContain('Previsão 7 Dias (D+1 a D+7)');
    expect(container.textContent).toContain('Por que a IA alertou? (SHAP)');

    const closeBtn = container.querySelector(
      '[aria-label="Fechar detalhes da usina"]',
    );
    expect(closeBtn).not.toBeNull();
    act(() => {
      closeBtn!.click();
    });

    expect(
      container.querySelector(
        '[aria-label="Resumo da usina Conj. Arinos 2 500 kV"]',
      ),
    ).toBeNull();

    act(() => {
      root.unmount();
    });
    queryClient.clear();
  });
});
