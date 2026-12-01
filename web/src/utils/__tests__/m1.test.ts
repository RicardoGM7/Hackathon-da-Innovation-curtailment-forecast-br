import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAUSE_STYLES,
  RISK_STYLES,
  getCauseColor,
  getCauseStyle,
  getRiskColor,
  getRiskRgb,
  getRiskStyle,
  getRiskTier,
} from '../../constants/colors';
import {
  ApiError,
  buildQueryString,
  fetchPortfolio,
  fetchPrevisao,
} from '../../api/client';
import type { PortfolioAtivoItem } from '../../api/types';
import {
  addDaysIso,
  formatDateBr,
  formatShortDateBr,
  getWeekdayPtBr,
  parseIsoDate,
  resolveHorizonDate,
} from '../dates';
import {
  computeEstimatedLossReais,
  formatCompactBrl,
  formatGwhFromMwh,
  formatMw,
  formatMwh,
  formatNumberPtBr,
  formatPercent,
} from '../format';
import {
  computeHorizonKpis,
  filterPortfolioAtivos,
  getAvailableRegioes,
  normalizeFonte,
  normalizeSubsistema,
  normalizeToken,
  sortTopRiscos,
} from '../filters';
import { getMockShapDrivers } from '../../mocks/drivers';

describe('constants/colors.ts', () => {
  it('classifies risk tiers at exact boundaries and invalid values', () => {
    expect(getRiskTier(0)).toBe('low');
    expect(getRiskTier(0.399)).toBe('low');
    expect(getRiskTier(0.4)).toBe('medium');
    expect(getRiskTier(0.699)).toBe('medium');
    expect(getRiskTier(0.7)).toBe('high');
    expect(getRiskTier(1)).toBe('high');
    expect(getRiskTier(-0.5)).toBe('low');
    expect(getRiskTier(Number.NaN)).toBe('low');
    expect(getRiskTier(Number.POSITIVE_INFINITY)).toBe('low');
  });

  it('returns consistent hex, rgb, and style tokens per tier', () => {
    expect(getRiskColor(0.2)).toBe('#22D3EE');
    expect(getRiskRgb(0.2)).toEqual([34, 211, 238]);
    expect(getRiskColor(0.55)).toBe('#FBBF24');
    expect(getRiskRgb(0.55)).toEqual([251, 191, 36]);
    expect(getRiskColor(0.95)).toBe('#F87171');
    expect(getRiskRgb(0.95)).toEqual([248, 113, 113]);
    expect(getRiskStyle(0.7)).toBe(RISK_STYLES.high);
  });

  it('returns cause colors for ENE, CNF, REL and safe fallback', () => {
    expect(getCauseColor('ENE')).toBe(CAUSE_STYLES.ENE.hex);
    expect(getCauseColor('cnf')).toBe('#3B82F6');
    expect(getCauseColor(' rel ')).toBe('#8B5CF6');
    expect(getCauseStyle('PAR')).toMatchObject({
      code: 'PAR',
      label: 'Outra',
      hex: '#94A3B8',
    });
    expect(getCauseStyle(null)).toMatchObject({
      code: 'OUTRO',
      hex: '#94A3B8',
    });
  });
});

describe('api/client.ts buildQueryString & fetch helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('trims VITE_API_URL and falls back to localhost when whitespace-only', async () => {
    vi.stubEnv('VITE_API_URL', '   ');
    vi.resetModules();
    const blankEnvClient = await import('../../api/client');
    expect(blankEnvClient.API_BASE_URL).toBe('http://localhost:8000');

    vi.stubEnv('VITE_API_URL', '  https://api.fullia.example/  ');
    vi.resetModules();
    const customEnvClient = await import('../../api/client');
    expect(customEnvClient.API_BASE_URL).toBe('https://api.fullia.example');
  });

  it('serializes valid params and omits null/undefined/empty/NaN and non-positive preco_mwh', () => {
    expect(
      buildQueryString({
        data_emissao: '2026-09-19',
        fonte: undefined,
        preco_mwh: null,
        limite: 500,
      }),
    ).toBe('?data_emissao=2026-09-19&limite=500');

    expect(
      buildQueryString({
        data_emissao: '',
        preco_mwh: 0,
        limite: Number.NaN,
      }),
    ).toBe('');

    expect(
      buildQueryString({
        data_emissao: '2026-09-19',
        preco_mwh: -10,
      }),
    ).toBe('?data_emissao=2026-09-19');

    expect(
      buildQueryString({
        data_emissao: '2026-09-19',
        preco_mwh: 180.5,
      }),
    ).toBe('?data_emissao=2026-09-19&preco_mwh=180.5');
  });

  it('defaults limite=500 in fetchPortfolio and URL-encodes idOns in fetchPrevisao', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await fetchPortfolio({ data_emissao: '2026-09-19', preco_mwh: null });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://localhost:8000/portfolio?data_emissao=2026-09-19&limite=500',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );

    await fetchPrevisao('CJU/MG ARN', {
      data_emissao: '2026-09-19',
      preco_mwh: 180,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://localhost:8000/previsao/CJU%2FMG%20ARN?data_emissao=2026-09-19&preco_mwh=180',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
  });

  it('throws ApiError with parsed detail when response is not ok', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: async () => ({ detail: 'Ativo não encontrado' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchPrevisao('INEXISTENTE')).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'Ativo não encontrado',
    });
    await expect(fetchPrevisao('INEXISTENTE')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('utils/dates.ts', () => {
  it('parses valid ISO dates and rejects invalid calendar dates', () => {
    expect(parseIsoDate('2026-09-20')).toEqual({
      year: 2026,
      month: 9,
      day: 20,
    });
    expect(parseIsoDate('2026-09-20T00:00:00Z')).toEqual({
      year: 2026,
      month: 9,
      day: 20,
    });
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-13-01')).toBeNull();
    expect(parseIsoDate('20-09-2026')).toBeNull();
  });

  it('computes pt-BR weekdays without timezone off-by-one shifts', () => {
    // 2026-09-20 is a Sunday (Dom) in UTC and America/Sao_Paulo
    expect(getWeekdayPtBr('2026-09-20')).toBe('Dom');
    expect(getWeekdayPtBr('2026-09-21')).toBe('Seg');
    expect(getWeekdayPtBr('2026-08-15')).toBe('Sáb');
    expect(getWeekdayPtBr('invalid')).toBe('');
  });

  it('formats Brazilian short/full dates, adds days, and resolves horizon date', () => {
    expect(formatShortDateBr('2026-09-20')).toBe('20/09');
    expect(formatDateBr('2026-09-20')).toBe('20/09/2026');
    expect(addDaysIso('2026-09-19', 1)).toBe('2026-09-20');
    expect(addDaysIso('2026-02-28', 1)).toBe('2026-03-01');
    expect(
      resolveHorizonDate(2, '2026-09-18', [
        { horizonte: 2, data_alvo: '2026-09-20' },
      ]),
    ).toBe('2026-09-20');
    expect(resolveHorizonDate(3, '2026-09-18')).toBe('2026-09-21');
    expect(resolveHorizonDate(1, null)).toBeNull();
  });
});

describe('utils/format.ts', () => {
  it('formats numbers, MWh, GWh, MW, and percentages in pt-BR', () => {
    expect(formatNumberPtBr(4305)).toBe('4.305');
    expect(formatMwh(4305)).toBe('4.305 MWh');
    expect(formatGwhFromMwh(14800)).toBe('14,8 GWh');
    expect(formatGwhFromMwh(-10)).toBe('0,0 GWh');
    expect(formatNumberPtBr(-0.2, 0)).toBe('0');
    expect(formatPercent(0.957)).toBe('96%');
    expect(formatPercent(0.957, 1)).toBe('95,7%');
    expect(formatPercent(1.4)).toBe('100%');
    expect(formatPercent(Number.NaN)).toBe('—');
    expect(formatMw(420)).toBe('420 MW');
  });

  it('computes monetary loss and compact BRL strings including missing price prompt', () => {
    expect(computeEstimatedLossReais(4305, 180)).toBe(774900);
    expect(computeEstimatedLossReais(4305, null)).toBeNull();
    expect(computeEstimatedLossReais(4305, 0)).toBeNull();

    expect(formatCompactBrl(null)).toBe('informe o preço');
    expect(formatCompactBrl(undefined)).toBe('informe o preço');
    expect(formatCompactBrl(Number.NaN)).toBe('informe o preço');
    expect(formatCompactBrl(0)).toBe('R$ 0');
    expect(formatCompactBrl(850)).toBe('R$ 850');
    expect(formatCompactBrl(999.6)).toBe('R$ 1,0 mil');
    expect(formatCompactBrl(1500)).toBe('R$ 1,5 mil');
    expect(formatCompactBrl(775000)).toBe('R$ 775 mil');
    expect(formatCompactBrl(999_400)).toBe('R$ 999 mil');
    expect(formatCompactBrl(999_900)).toBe('R$ 1,0M');
    expect(formatCompactBrl(2_600_000)).toBe('R$ 2,6M');
    expect(formatCompactBrl(999_940_000)).toBe('R$ 999,9M');
    expect(formatCompactBrl(999_990_000)).toBe('R$ 1,0B');
    expect(formatCompactBrl(1_200_000_000)).toBe('R$ 1,2B');
  });
});

describe('utils/filters.ts', () => {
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
        id_ons: 'CJU_RSSVPA',
        nome: 'Conj. Santa Vitória do Palmar',
        fonte: 'EOLICA',
        estado: 'RS',
        subsistema: 'S',
        latitude: -33.5,
        longitude: -53.3,
        potencia_mw: 258,
      },
      risco_severo: [0.96, 0.65, 0.4, 0.2, 0.1, 0.1, 0.1],
      mwh_previsto: [2697, 1500, 800, 200, 100, 80, 60],
      alerta: [true, false, false, false, false, false, false],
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

  it('normalizes fonte and subsistema strings across accent/case variations', () => {
    expect(normalizeToken('Eólica')).toBe('EOLICA');
    expect(normalizeFonte('Eólica')).toBe('EOLICA');
    expect(normalizeFonte('Solar')).toBe('SOLAR');
    expect(normalizeSubsistema('Nordeste')).toBe('NE');
    expect(normalizeSubsistema('Sudeste/CO')).toBe('SE');
    expect(normalizeSubsistema('SE/CO')).toBe('SE');
  });

  it('filters by fonte, regiao, and accent-insensitive search', () => {
    expect(filterPortfolioAtivos(sampleAtivos, { fonte: 'SOLAR' })).toHaveLength(1);
    expect(filterPortfolioAtivos(sampleAtivos, { fonte: 'EOLICA' })).toHaveLength(2);
    expect(filterPortfolioAtivos(sampleAtivos, { regiao: 'Nordeste' })).toHaveLength(1);
    expect(
      filterPortfolioAtivos(sampleAtivos, { search: 'sao joao' }).map(
        (i) => i.ativo.id_ons,
      ),
    ).toEqual(['CJU_BANORT']);
    expect(
      filterPortfolioAtivos(sampleAtivos, { search: 'cju_mgarn' }).map(
        (i) => i.ativo.id_ons,
      ),
    ).toEqual(['CJU_MGARN']);
  });

  it('sorts top riscos, computes horizon KPIs, and lists available regions with NE first', () => {
    const sortedH0 = sortTopRiscos(sampleAtivos, 0);
    expect(sortedH0.map((i) => i.ativo.id_ons)).toEqual([
      'CJU_RSSVPA',
      'CJU_MGARN',
      'CJU_BANORT',
    ]);

    const kpisWithoutPrice = computeHorizonKpis(sampleAtivos, 0, null);
    expect(kpisWithoutPrice).toEqual({
      alertCount: 2,
      totalMwh: 7800,
      totalGwh: 7.8,
      estimatedLossReais: null,
      assetCount: 3,
    });

    const kpisWithPrice = computeHorizonKpis(sampleAtivos, 0, 200);
    expect(kpisWithPrice.estimatedLossReais).toBe(1_560_000);

    expect(getAvailableRegioes(sampleAtivos)).toEqual([
      { code: 'NE', label: 'Nordeste' },
      { code: 'SE', label: 'Sudeste' },
      { code: 'S', label: 'Sul' },
    ]);
  });

  it('sorts top riscos safely when risco_severo or mwh_previsto contain NaN or undefined', () => {
    const makeAtivo = (
      id: string,
      nome: string,
      risco: number[],
      mwh: number[],
    ): PortfolioAtivoItem => ({
      ativo: {
        id_ons: id,
        nome,
        fonte: 'SOLAR',
        estado: 'MG',
        subsistema: 'SE',
        latitude: -15,
        longitude: -45,
        potencia_mw: 100,
      },
      risco_severo: risco,
      mwh_previsto: mwh,
      alerta: [false],
    });

    const mixedRisk = [
      makeAtivo('A1', 'Usina A1', [0.2], [500]),
      makeAtivo('A2', 'Usina A2', [Number.NaN], [900]),
      makeAtivo('A3', 'Usina A3', [0.9], [100]),
    ];
    expect(sortTopRiscos(mixedRisk, 0).map((i) => i.ativo.id_ons)).toEqual([
      'A3',
      'A1',
      'A2',
    ]);

    const zeroVsMissing = [
      makeAtivo('Z1', 'Usina NaN', [Number.NaN], [Number.NaN]),
      makeAtivo('Z2', 'Usina Zero', [0], [0]),
      makeAtivo('Z3', 'Usina Undefined', [], []),
    ];
    expect(sortTopRiscos(zeroVsMissing, 0).map((i) => i.ativo.id_ons)).toEqual([
      'Z2',
      'Z1',
      'Z3',
    ]);

    const tieBreakMwh = [
      makeAtivo('M1', 'Usina M1', [0.5], [Number.NaN]),
      makeAtivo('M2', 'Usina M2', [0.5], [250]),
      makeAtivo('M3', 'Usina M3', [0.5], []),
    ];
    expect(sortTopRiscos(tieBreakMwh, 0).map((i) => i.ativo.id_ons)).toEqual([
      'M2',
      'M1',
      'M3',
    ]);
  });
});

describe('mocks/drivers.ts', () => {
  it('returns deterministic drivers sorted by descending absolute impact', () => {
    const first = getMockShapDrivers({
      idOns: 'CJU_MGARN',
      fonte: 'SOLAR',
      subsistema: 'SE',
      horizonte: 1,
      probCorteSevero: 0.957,
      dataAlvo: '2026-09-20',
    });
    const second = getMockShapDrivers({
      idOns: 'CJU_MGARN',
      fonte: 'SOLAR',
      subsistema: 'SE',
      horizonte: 1,
      probCorteSevero: 0.957,
      dataAlvo: '2026-09-20',
    });
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(first[0].rotulo).toBe('Padrão de fim de semana');

    const lowRisk = getMockShapDrivers({
      idOns: 'CJU_TESTE',
      fonte: 'EOLICA',
      subsistema: 'NE',
      horizonte: 3,
      probCorteSevero: 0.2,
      dataAlvo: '2026-09-22',
    });
    expect(lowRisk.some((d) => d.impacto < 0)).toBe(true);
    for (let i = 1; i < lowRisk.length; i += 1) {
      expect(Math.abs(lowRisk[i - 1].impacto)).toBeGreaterThanOrEqual(
        Math.abs(lowRisk[i].impacto),
      );
    }
  });
});
