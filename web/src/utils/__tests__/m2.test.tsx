import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthResponse, PortfolioAtivoItem } from '../../api/types';
import { App } from '../../App';
import { BrazilMap } from '../../components/BrazilMap';
import { ControlsBar } from '../../components/ControlsBar';
import { Header } from '../../components/Header';
import { AttributionFooter, InfoModal } from '../../components/InfoModal';
import {
  ApiErrorBanner,
  EmptyFilterState,
  WebGlFallbackState,
} from '../../components/StatusStates';
import { TimelineBar } from '../../components/TimelineBar';
import { computeHorizonKpis, getAvailableRegioes } from '../filters';
import {
  MAX_COLUMN_ELEVATION_METERS,
  MIN_POSITIVE_COLUMN_ELEVATION_METERS,
  buildColumnFillColor,
  computeColumnElevation,
  computeMaxHorizonMwh,
  getHoverTooltipData,
  nextHorizonIndex,
} from '../map';
import { readPrefersReducedMotion, usePrefersReducedMotion } from '../motion';
import {
  PRICE_STORAGE_KEY,
  loadStoredPrice,
  parsePriceInput,
  saveStoredPrice,
} from '../storage';

const mockState = vi.hoisted(() => ({
  flyToCalls: [] as Array<Record<string, unknown>>,
  lastLayers: [] as Array<{ id: string; props: Record<string, unknown> }>,
}));

vi.mock('maplibre-gl', () => {
  class MockMap {
    private handlers = new Map<string, Array<(event?: unknown) => void>>();
    private controls = new Set<unknown>();
    addControl(ctrl: unknown) {
      this.controls.add(ctrl);
    }
    hasControl(ctrl: unknown) {
      return this.controls.has(ctrl);
    }
    removeControl(ctrl: unknown) {
      this.controls.delete(ctrl);
    }
    on(event: string, handler: (event?: unknown) => void) {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
    }
    flyTo(opts: Record<string, unknown>) {
      mockState.flyToCalls.push(opts);
    }
    resize() {}
    remove() {
      this.controls.clear();
      this.handlers.clear();
    }
  }
  class MockNavigationControl {}
  return {
    default: {
      Map: MockMap,
      NavigationControl: MockNavigationControl,
    },
  };
});

vi.mock('@deck.gl/maplibre', () => ({
  MapLibreOverlay: class MockMapLibreOverlay {
    setProps(props: { layers?: Array<{ id: string; props: Record<string, unknown> }> }) {
      mockState.lastLayers = props.layers ?? [];
    }
    finalize() {}
  },
}));

vi.mock('@deck.gl/layers', () => ({
  ColumnLayer: class MockColumnLayer {
    id: string;
    props: Record<string, unknown>;
    constructor(props: Record<string, unknown>) {
      this.id = String(props.id ?? 'column');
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
  clientWidth = 800;
  clientHeight = 600;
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

  get options(): FakeElement[] {
    return this.querySelectorAll('option');
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement);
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
      this.ownerDocument.dispatchEvent({ ...event, currentTarget: this.ownerDocument });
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
}

function matchesSimpleSelector(el: FakeElement, selector: string): boolean {
  if (selector === 'a[href]') {
    return el.tagName === 'A' && el.hasAttribute('href');
  }
  if (selector === 'button:not([disabled])') {
    return el.tagName === 'BUTTON' && !el.hasAttribute('disabled');
  }
  if (selector === 'input:not([disabled])') {
    return el.tagName === 'INPUT' && !el.hasAttribute('disabled');
  }
  if (selector === 'select:not([disabled])') {
    return el.tagName === 'SELECT' && !el.hasAttribute('disabled');
  }
  if (selector === 'textarea:not([disabled])') {
    return el.tagName === 'TEXTAREA' && !el.hasAttribute('disabled');
  }
  if (selector === '[tabindex]:not([tabindex="-1"])') {
    return el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1';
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

  dispatchEvent(event: { type: string; target?: unknown; currentTarget?: unknown }) {
    event.currentTarget = this;
    const list = this.listeners.get(event.type) ?? [];
    for (const handler of [...list]) {
      handler(event);
    }
    return true;
  }
}

function setupDomEnvironment(options?: {
  matchMedia?: (query: string) => unknown;
}) {
  const doc = new FakeDocument();
  doc.activeElement = doc.body;
  const winListeners = new Map<string, Array<(e: unknown) => void>>();
  const store = new Map<string, string>();
  class FakeHTMLIFrameElement extends FakeElement {}
  const win = {
    document: doc,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeElement,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    matchMedia:
      options?.matchMedia ??
      (() => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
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
    dispatchWindowEvent: (type: string, event: Record<string, unknown>) => {
      for (const handler of [...(winListeners.get(type) ?? [])]) {
        handler(event);
      }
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

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  return { doc, win, container };
}

const sampleAtivos: PortfolioAtivoItem[] = [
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
    risco_severo: [0.95, 0.96, 0.5, 0.3, 0.2, 0.1, 0.1],
    mwh_previsto: [4305, 4100, 1200, 300, 100, 50, 50],
    alerta: [true, true, false, false, false, false, false],
  },
  {
    ativo: {
      id_ons: 'CJU_BANORT',
      nome: 'Conj. Eólico São João',
      fonte: 'EOLICA',
      estado: 'BA',
      subsistema: 'NE',
      latitude: -10.4,
      longitude: -40.2,
      potencia_mw: 300,
    },
    risco_severo: [0.35, 0.72, 0.8, 0.6, 0.4, 0.2, 0.2],
    mwh_previsto: [798, 2200, 2500, 1100, 600, 300, 200],
    alerta: [false, true, true, false, false, false, false],
  },
];

const demoHealth: HealthResponse = {
  fonte_dados: 'demo',
  n_ativos: 270,
  aviso: 'Modo demonstração com dados sintéticos para apresentação.',
};

const realHealth: HealthResponse = {
  fonte_dados: 'real',
  n_ativos: 270,
  aviso: 'Dados ONS em operação.',
};

describe('utils/storage.ts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses pt-BR commas and dots and rejects invalid/non-positive prices', () => {
    expect(parsePriceInput('180')).toBe(180);
    expect(parsePriceInput('180,50')).toBe(180.5);
    expect(parsePriceInput('180.50')).toBe(180.5);
    expect(parsePriceInput(',5')).toBe(0.5);
    expect(parsePriceInput('')).toBeNull();
    expect(parsePriceInput('   ')).toBeNull();
    expect(parsePriceInput('0')).toBeNull();
    expect(parsePriceInput('-15')).toBeNull();
    expect(parsePriceInput('abc')).toBeNull();
    expect(parsePriceInput('{}')).toBeNull();
    expect(parsePriceInput('NaN')).toBeNull();
    expect(parsePriceInput('Infinity')).toBeNull();
    expect(parsePriceInput('1e3')).toBeNull();
    expect(parsePriceInput('1.2.3')).toBeNull();
  });

  it('persists, clears, and guards localStorage failures safely', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    expect(loadStoredPrice()).toBeNull();

    saveStoredPrice(185.5);
    expect(store.get(PRICE_STORAGE_KEY)).toBe('185.5');
    expect(loadStoredPrice()).toBe(185.5);

    store.set(PRICE_STORAGE_KEY, 'corrupted');
    expect(loadStoredPrice()).toBeNull();

    saveStoredPrice(null);
    expect(store.has(PRICE_STORAGE_KEY)).toBe(false);

    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });
    expect(() => saveStoredPrice(200)).not.toThrow();
    expect(loadStoredPrice()).toBeNull();
  });
});

describe('utils/map.ts & utils/motion.ts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes column elevations, fill colors, tooltips, and next horizon wrap', () => {
    expect(computeMaxHorizonMwh(sampleAtivos, 0)).toBe(4305);
    expect(computeColumnElevation(0, 4305)).toBe(0);
    expect(computeColumnElevation(-50, 4305)).toBe(0);
    expect(computeColumnElevation(4305, 0)).toBe(0);
    expect(computeColumnElevation(4305, 4305)).toBe(MAX_COLUMN_ELEVATION_METERS);
    expect(computeColumnElevation(1, 4305)).toBe(
      MIN_POSITIVE_COLUMN_ELEVATION_METERS,
    );

    expect(buildColumnFillColor(0.2, false, false)).toEqual([34, 211, 238, 228]);
    expect(buildColumnFillColor(0.5, false, true)).toEqual([251, 191, 36, 135]);
    expect(buildColumnFillColor(0.85, true, true)).toEqual([248, 113, 113, 255]);

    const tooltipNoPrice = getHoverTooltipData(sampleAtivos[0], 0, null);
    expect(tooltipNoPrice.riskPct).toBe('95%');
    expect(tooltipNoPrice.mwhLabel).toBe('4.305 MWh');
    expect(tooltipNoPrice.lossLabel).toBe('informe o preço');
    expect(tooltipNoPrice.hasPrice).toBe(false);

    const tooltipWithPrice = getHoverTooltipData(sampleAtivos[0], 0, 180);
    expect(tooltipWithPrice.lossLabel).toBe('R$ 775 mil');
    expect(tooltipWithPrice.hasPrice).toBe(true);

    expect(nextHorizonIndex(0)).toBe(1);
    expect(nextHorizonIndex(6)).toBe(0);
    expect(nextHorizonIndex(Number.NaN)).toBe(1);
  });

  it('reads prefers-reduced-motion safely in Node and mocked browsers', () => {
    expect(readPrefersReducedMotion()).toBe(false);

    vi.stubGlobal('window', {
      matchMedia: vi.fn().mockReturnValue({ matches: true }),
    });
    expect(readPrefersReducedMotion()).toBe(true);

    vi.stubGlobal('window', {
      matchMedia: () => {
        throw new Error('not supported');
      },
    });
    expect(readPrefersReducedMotion()).toBe(false);
  });
});

describe('M2 Components SSR markup', () => {
  it('renders Header with DADOS DEMO badge, empty price by default, and disabled Vento tooltip', () => {
    const htmlDemo = renderToStaticMarkup(
      <Header
        health={demoHealth}
        ativos={sampleAtivos}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={() => undefined}
        priceInputText=""
        onPriceInputChange={() => undefined}
        onClearPrice={() => undefined}
        onOpenInfo={() => undefined}
      />,
    );

    expect(htmlDemo).toContain('Fullia');
    expect(htmlDemo).toContain('DADOS DEMO');
    expect(htmlDemo).toContain('Preço adotado (R$/MWh)');
    expect(htmlDemo).toContain('placeholder="ex: 180"');
    expect(htmlDemo).toContain('value=""');
    expect(htmlDemo).toContain('Vento');
    expect(htmlDemo).toContain('em breve');
    expect(htmlDemo).toContain('disabled=""');
    expect(htmlDemo).toContain('aria-disabled="true"');
    expect(htmlDemo).toContain('Buscar usina por nome ou ID ONS');

    const htmlReal = renderToStaticMarkup(
      <Header
        health={realHealth}
        ativos={sampleAtivos}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={() => undefined}
        priceInputText="180"
        onPriceInputChange={() => undefined}
        onClearPrice={() => undefined}
        onOpenInfo={() => undefined}
      />,
    );
    expect(htmlReal).not.toContain('DADOS DEMO');
    expect(htmlReal).toContain('value="180"');
  });

  it('renders InfoModal and AttributionFooter with required governance and ONS attribution', () => {
    const closedHtml = renderToStaticMarkup(
      <InfoModal isOpen={false} onClose={() => undefined} health={demoHealth} />,
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      <InfoModal isOpen={true} onClose={() => undefined} health={demoHealth} />,
    );
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain(demoHealth.aviso);
    expect(openHtml).toContain('Dados: ONS (CC BY 4.0)');
    expect(openHtml).toContain(
      'Apoio ao planejamento; não interfere na operação do sistema elétrico',
    );
    expect(openHtml).toContain('ENE');
    expect(openHtml).toContain('CNF');
    expect(openHtml).toContain('REL');

    const footerHtml = renderToStaticMarkup(
      <AttributionFooter health={demoHealth} />,
    );
    expect(footerHtml).toContain('Dados: ONS (CC BY 4.0)');
    expect(footerHtml).toContain(demoHealth.aviso);
  });

  it('renders ControlsBar with replay date selector, chips, and R$ estimate or informe o preço', () => {
    const regioes = getAvailableRegioes(sampleAtivos);
    const kpisNoPrice = computeHorizonKpis(sampleAtivos, 0, null);
    const htmlNoPrice = renderToStaticMarkup(
      <ControlsBar
        datas={['2026-09-18', '2026-09-19']}
        ultimaData="2026-09-19"
        selectedDate="2026-09-19"
        onSelectDate={() => undefined}
        fonteFilter="TODAS"
        regiaoFilter="TODAS"
        availableRegioes={regioes}
        onChangeFonte={() => undefined}
        onChangeRegiao={() => undefined}
        onResetFilters={() => undefined}
        kpis={kpisNoPrice}
        horizonIndex={0}
        priceMwh={null}
        onFocusPriceInput={() => undefined}
      />,
    );

    expect(htmlNoPrice).toContain('Data de emissão (replay)');
    expect(htmlNoPrice).toContain('19/09/2026 (última)');
    expect(htmlNoPrice).toContain('Todas');
    expect(htmlNoPrice).toContain('Solar');
    expect(htmlNoPrice).toContain('Eólica');
    expect(htmlNoPrice).toContain('Nordeste');
    expect(htmlNoPrice).toContain('Sudeste');
    expect(htmlNoPrice).toContain('informe o preço');
    expect(htmlNoPrice).toContain('Impacto (estimativa)');
    expect(htmlNoPrice).toContain('5,1 GWh');

    const kpisWithPrice = computeHorizonKpis(sampleAtivos, 0, 180);
    const htmlWithPrice = renderToStaticMarkup(
      <ControlsBar
        datas={['2026-09-19']}
        ultimaData="2026-09-19"
        selectedDate="2026-09-19"
        onSelectDate={() => undefined}
        fonteFilter="SOLAR"
        regiaoFilter="TODAS"
        availableRegioes={regioes}
        onChangeFonte={() => undefined}
        onChangeRegiao={() => undefined}
        onResetFilters={() => undefined}
        kpis={kpisWithPrice}
        horizonIndex={0}
        priceMwh={180}
      />,
    );
    expect(htmlWithPrice).toContain('R$ 919 mil');
    expect(htmlWithPrice).toContain('Impacto (estimativa)');
    expect(htmlWithPrice).toContain('Preço adotado: R$ 180/MWh');
  });

  it('renders TimelineBar with pt-BR weekdays, unloaded date placeholder, and reduced-motion guard', () => {
    const html = renderToStaticMarkup(
      <TimelineBar
        horizonIndex={1}
        onSelectHorizon={() => undefined}
        isPlaying={false}
        onTogglePlay={() => undefined}
        prefersReducedMotion={true}
        dataEmissao="2026-09-18"
      />,
    );

    // 2026-09-18 (Sex) -> D+1 Sab, D+2 Dom, D+3 Seg ...
    expect(html).toContain('D+1');
    expect(html).toContain('Sáb');
    expect(html).toContain('D+2');
    expect(html).toContain('Dom');
    expect(html).toContain('D+7');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');

    const unloadedHtml = renderToStaticMarkup(
      <TimelineBar
        horizonIndex={0}
        onSelectHorizon={() => undefined}
        isPlaying={false}
        onTogglePlay={() => undefined}
        prefersReducedMotion={false}
        dataEmissao={null}
      />,
    );
    expect(unloadedHtml).toContain('—');
    expect(unloadedHtml).not.toContain('disabled=""');
  });

  it('renders StatusStates (ApiErrorBanner, EmptyFilterState, WebGlFallbackState)', () => {
    const errHtml = renderToStaticMarkup(
      <ApiErrorBanner message="Falha 503" onRetry={() => undefined} />,
    );
    expect(errHtml).toContain('Falha 503');
    expect(errHtml).toContain('Tentar de novo');

    const emptyHtml = renderToStaticMarkup(
      <EmptyFilterState hasActiveFilters={true} onClearFilters={() => undefined} />,
    );
    expect(emptyHtml).toContain('Nenhuma usina encontrada');
    expect(emptyHtml).toContain('Limpar filtros');

    const webglHtml = renderToStaticMarkup(
      <WebGlFallbackState
        reason="Sem WebGL"
        ativos={sampleAtivos}
        horizonIndex={0}
        selectedPlantId="CJU_MGARN"
        onSelectPlant={() => undefined}
      />,
    );
    expect(webglHtml).toContain('Mapa 2.5D indisponível');
    expect(webglHtml).toContain('Conj. Arinos 2 500 kV');
    expect(webglHtml).toContain('95%');
  });
});

describe('M2 Iteration 2 Remediation Verification', () => {
  afterEach(() => {
    mockState.flyToCalls = [];
    mockState.lastLayers = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('parses unambiguous pt-BR thousands+comma prices while preserving decimals and rejecting invalid values', () => {
    expect(parsePriceInput('1.200,50')).toBe(1200.5);
    expect(parsePriceInput('12.345,67')).toBe(12345.67);
    expect(parsePriceInput('1.234.567,89')).toBe(1234567.89);
    expect(parsePriceInput('1.200,')).toBe(1200);
    expect(parsePriceInput('180.50')).toBe(180.5);
    expect(parsePriceInput('0.00001')).toBe(0.00001);
    expect(parsePriceInput('180,50')).toBe(180.5);

    expect(parsePriceInput('0.000,00')).toBeNull();
    expect(parsePriceInput('1,200.50')).toBeNull();
    expect(parsePriceInput('1234.567,89')).toBeNull();
    expect(parsePriceInput('1.23,50')).toBeNull();
    expect(parsePriceInput('1.2.3')).toBeNull();
  });

  it('usePrefersReducedMotion handles null matchMedia without throwing and subscribes cleanly when present', () => {
    const { container } = setupDomEnvironment({
      matchMedia: () => null,
    });

    let observedValue: boolean | null = null;
    function MotionProbe() {
      observedValue = usePrefersReducedMotion();
      return <span>{String(observedValue)}</span>;
    }

    const root = createRoot(container as unknown as Element);
    expect(() => {
      act(() => {
        root.render(<MotionProbe />);
      });
    }).not.toThrow();
    expect(observedValue).toBe(false);

    act(() => {
      root.unmount();
    });

    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const { container: container2 } = setupDomEnvironment({
      matchMedia: () => ({
        matches: true,
        addEventListener,
        removeEventListener,
      }),
    });
    const root2 = createRoot(container2 as unknown as Element);
    act(() => {
      root2.render(<MotionProbe />);
    });
    expect(observedValue).toBe(true);
    expect(addEventListener).toHaveBeenCalledTimes(1);

    act(() => {
      root2.unmount();
    });
    expect(removeEventListener).toHaveBeenCalledTimes(1);
  });

  it('InfoModal updates medium risk legend, traps Tab/Shift+Tab focus, and restores focus on close', () => {
    const html = renderToStaticMarkup(
      <InfoModal isOpen={true} onClose={() => undefined} health={demoHealth} />,
    );
    expect(html).toContain('40% a &lt;70% (Moderado)');
    expect(html).not.toContain('40% – 69%');

    const { doc, win, container } = setupDomEnvironment();
    const onClose = vi.fn();
    let triggerEl: FakeElement | null = null;

    function ModalHarness({ open }: { open: boolean }) {
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button
            type="button"
            ref={(node) => {
              triggerRef.current = node;
              triggerEl = node as unknown as FakeElement | null;
            }}
          >
            Abrir info
          </button>
          <InfoModal
            isOpen={open}
            onClose={onClose}
            health={demoHealth}
            returnFocusTo={triggerRef}
          />
        </div>
      );
    }

    const root = createRoot(container as unknown as Element);
    act(() => {
      root.render(<ModalHarness open={false} />);
    });
    expect(triggerEl).not.toBeNull();
    triggerEl!.focus();
    expect(doc.activeElement).toBe(triggerEl);

    act(() => {
      root.render(<ModalHarness open={true} />);
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const buttons = dialog!.querySelectorAll('button:not([disabled])');
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    const firstBtn = buttons[0];
    const lastBtn = buttons[buttons.length - 1];

    // Focus moved inside modal on open (close button)
    expect(doc.activeElement).toBe(firstBtn);

    // Shift+Tab on first focusable wraps to last
    const shiftTabPrevent = vi.fn();
    win.dispatchWindowEvent('keydown', {
      key: 'Shift',
      shiftKey: true,
      preventDefault: vi.fn(),
    });
    win.dispatchWindowEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      preventDefault: shiftTabPrevent,
    });
    expect(shiftTabPrevent).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(lastBtn);

    // Tab on last focusable wraps to first
    const tabPrevent = vi.fn();
    win.dispatchWindowEvent('keydown', {
      key: 'Tab',
      shiftKey: false,
      preventDefault: tabPrevent,
    });
    expect(tabPrevent).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(firstBtn);

    // Close restores focus to returnFocusTo
    act(() => {
      root.render(<ModalHarness open={false} />);
    });
    expect(doc.activeElement).toBe(triggerEl);

    act(() => {
      root.unmount();
    });
  });

  it('Header uses pr-12 on adopted price input and keeps Vento disabled with em breve tooltip', () => {
    const html = renderToStaticMarkup(
      <Header
        health={demoHealth}
        ativos={sampleAtivos}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={() => undefined}
        priceInputText="1.200,50"
        onPriceInputChange={() => undefined}
        onClearPrice={() => undefined}
        onOpenInfo={() => undefined}
      />,
    );
    expect(html).toContain('focus-within:border-cyan-400/60');
    expect(html).not.toContain('pr-9');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('em breve');
  });

  it('enforces >= 44px MapLibre NavigationControl CSS and positions BrazilMap reset button at top-[160px]', () => {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const indexCssPath = resolve(currentDir, '../../index.css');
    const cssText = readFileSync(indexCssPath, 'utf8');
    const ruleMatch = /\.maplibregl-ctrl-group\s+button\s*\{([^}]*)\}/.exec(
      cssText,
    );
    expect(ruleMatch).not.toBeNull();
    const ruleBody = ruleMatch![1];
    expect(ruleBody).toContain('width: 44px');
    expect(ruleBody).toContain('height: 44px');
    expect(ruleBody).toContain('min-width: 44px');
    expect(ruleBody).toContain('min-height: 44px');

    const mapHtml = renderToStaticMarkup(
      <BrazilMap
        ativos={sampleAtivos}
        horizonIndex={0}
        selectedPlantId={null}
        onSelectPlant={() => undefined}
        prefersReducedMotion={false}
        precoMwh={null}
      />,
    );
    expect(mapHtml).toContain('right-2.5 lg:right-4');
    expect(mapHtml).toContain('Centralizar mapa no Brasil');
    expect(mapHtml).toContain('min-h-[44px] min-w-[44px]');
  });

  it('BrazilMap does not refire flyTo on object reference changes and clears stale hoverState when ativos changes', () => {
    const { container } = setupDomEnvironment();
    const root = createRoot(container as unknown as Element);

    act(() => {
      root.render(
        <BrazilMap
          ativos={sampleAtivos}
          horizonIndex={0}
          selectedPlantId="CJU_MGARN"
          onSelectPlant={() => undefined}
          prefersReducedMotion={false}
          precoMwh={180}
        />,
      );
    });
    expect(mockState.flyToCalls).toHaveLength(1);

    // Re-render with cloned object references for the same selected plant/coords
    const clonedAtivos = sampleAtivos.map((item) => ({
      ...item,
      ativo: { ...item.ativo },
      risco_severo: [...item.risco_severo],
      mwh_previsto: [...item.mwh_previsto],
      alerta: [...item.alerta],
    }));

    act(() => {
      root.render(
        <BrazilMap
          ativos={clonedAtivos}
          horizonIndex={0}
          selectedPlantId="CJU_MGARN"
          onSelectPlant={() => undefined}
          prefersReducedMotion={false}
          precoMwh={200}
        />,
      );
    });
    expect(mockState.flyToCalls).toHaveLength(1);

    // Trigger hover tooltip via ColumnLayer.props.onHover
    const columnLayer = mockState.lastLayers.find(
      (layer) => layer.id === 'plants-columns',
    );
    expect(columnLayer).toBeDefined();
    const onHover = columnLayer!.props.onHover as (info: {
      picked: boolean;
      object?: PortfolioAtivoItem;
      x: number;
      y: number;
    }) => void;

    act(() => {
      onHover({ picked: true, object: clonedAtivos[0], x: 100, y: 120 });
    });
    expect(container.textContent).toContain('Conj. Arinos 2 500 kV');
    expect(container.textContent).toContain('Corte previsto');

    // Re-render with empty ativos -> EmptyFilterState appears and stale hover tooltip is cleared
    act(() => {
      root.render(
        <BrazilMap
          ativos={[]}
          horizonIndex={0}
          selectedPlantId="CJU_MGARN"
          onSelectPlant={() => undefined}
          prefersReducedMotion={false}
          precoMwh={200}
          hasActiveFilters={true}
          onClearFilters={() => undefined}
        />,
      );
    });
    expect(container.textContent).toContain('Nenhuma usina encontrada');
    expect(container.textContent).not.toContain('Conj. Arinos 2 500 kV');
    expect(container.textContent).not.toContain('Corte previsto');

    act(() => {
      root.unmount();
    });
  });

  it('App hides selected plant summary card when active filters exclude the selected plant', async () => {
    const { container } = setupDomEnvironment();

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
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
            total_mwh_por_horizonte: [5103, 6300, 3700, 1400, 700, 350, 250],
            total_perda_estimada_reais: null,
            ativos: sampleAtivos,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>,
      );
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // Click SOLAR plant "Conj. Arinos 2 500 kV" from Top Riscos list
    const plantButtons = container
      .querySelectorAll('button')
      .filter((btn) => btn.textContent.includes('Conj. Arinos 2 500 kV'));
    expect(plantButtons.length).toBeGreaterThan(0);

    act(() => {
      plantButtons[0].click();
    });

    const summaryCardBefore = container.querySelector(
      '[aria-label="Resumo da usina Conj. Arinos 2 500 kV"]',
    );
    expect(summaryCardBefore).not.toBeNull();

    // Switch filter chip to "Eólica" -> excludes SOLAR plant, so summary card must close
    const eolicaChip = container
      .querySelectorAll('button')
      .find((btn) => btn.textContent.trim() === 'Eólica');
    expect(eolicaChip).toBeDefined();

    act(() => {
      eolicaChip!.click();
    });

    const summaryCardAfter = container.querySelector(
      '[aria-label="Resumo da usina Conj. Arinos 2 500 kV"]',
    );
    expect(summaryCardAfter).toBeNull();

    act(() => {
      root.unmount();
    });
    queryClient.clear();
  });
});
