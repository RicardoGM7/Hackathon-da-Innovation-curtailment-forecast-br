import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthResponse, PortfolioAtivoItem } from '../../api/types';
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
import { readPrefersReducedMotion } from '../motion';
import {
  PRICE_STORAGE_KEY,
  loadStoredPrice,
  parsePriceInput,
  saveStoredPrice,
} from '../storage';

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
    expect(errHtml).toContain('Tentar novamente');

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
