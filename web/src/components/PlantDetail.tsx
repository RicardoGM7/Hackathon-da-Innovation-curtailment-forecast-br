import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { usePrevisao } from '../api/hooks';
import type {
  CausasDistribuicao,
  PortfolioAtivoItem,
  PrevisaoDia,
  PrevisaoResponse,
} from '../api/types';
import {
  CAUSE_STYLES,
  RISK_STYLES,
  getCauseStyle,
  getRiskStyle,
  type CauseCode,
  type CauseStyle,
} from '../constants/colors';
import { getMockShapDrivers } from '../mocks/drivers';
import { formatShortDateBr, getWeekdayPtBr } from '../utils/dates';
import { normalizeFonte } from '../utils/filters';
import {
  computeEstimatedLossReais,
  formatCompactBrl,
  formatMw,
  formatMwh,
  formatNumberPtBr,
  formatPercent,
} from '../utils/format';
import { clampHorizonIndex, formatHorizonLabel } from '../utils/map';
import type { ThemeMode } from '../utils/theme';
import { FulliaStarIcon } from './FulliaStarIcon';
import { ShapDrivers } from './ShapDrivers';
import { ApiErrorBanner } from './StatusStates';

export { ShapDrivers } from './ShapDrivers';

export interface PlantChartPoint {
  horizonte: number;
  label: string;
  weekday: string;
  dataAlvo: string;
  mwhPrevisto: number;
  riscoPct: number;
  alerta: boolean;
  isActiveDay: boolean;
  observadoMwh: number | null;
  houveCorte: boolean | null;
}

export interface CauseBreakdownItem {
  code: CauseCode;
  pct: number;
  style: CauseStyle;
}

export interface CauseBreakdownResult {
  hasData: boolean;
  items: CauseBreakdownItem[];
}

export interface PlantDetailProps {
  selectedIdOns: string | null;
  selectedDate: string | null;
  debouncedPrice: number | null;
  priceMwh?: number | null;
  horizonIndex: number;
  onSelectHorizon?: (horizonIndex: number) => void;
  onClose: () => void;
  onAskAi?: () => void;
  onFocusPriceInput?: () => void;
  fallbackAtivo?: PortfolioAtivoItem | null;
  prefersReducedMotion?: boolean;
  theme?: ThemeMode;
  className?: string;
}

const CAUSE_CODES: readonly CauseCode[] = ['ENE', 'CNF', 'REL'];

const CAUSE_DESCRIPTIONS: Record<
  CauseCode,
  { shortLabel: string; description: string; highlightClass: string }
> = {
  ENE: {
    shortLabel: 'Energética',
    description: 'Excesso de geração acima do consumo',
    highlightClass:
      'border-amber-400/70 bg-amber-50/75 dark:border-amber-400/50 dark:bg-amber-400/12',
  },
  CNF: {
    shortLabel: 'Confiabilidade',
    description: 'Segurança preventiva da rede',
    highlightClass:
      'border-blue-400/70 bg-blue-50/75 dark:border-blue-400/50 dark:bg-blue-400/12',
  },
  REL: {
    shortLabel: 'Elétrica',
    description: 'Gargalo nas linhas de transmissão',
    highlightClass:
      'border-violet-400/70 bg-violet-50/75 dark:border-violet-400/50 dark:bg-violet-400/12',
  },
};

export function resolveSelectedDia(
  dias: readonly PrevisaoDia[],
  horizonIndex: number,
): PrevisaoDia | null {
  if (!Array.isArray(dias) || dias.length === 0) {
    return null;
  }
  const hasToday = dias.some((d) => d.horizonte === 0);
  const safeHorizon = clampHorizonIndex(horizonIndex, hasToday ? 8 : 7);
  const targetHorizonte = hasToday ? safeHorizon : safeHorizon + 1;
  return dias.find((d) => d.horizonte === targetHorizonte) ?? null;
}

export function buildChartData(
  dias: readonly PrevisaoDia[],
  horizonIndex: number,
): PlantChartPoint[] {
  if (!Array.isArray(dias) || dias.length === 0) {
    return [];
  }
  const hasToday = dias.some((d) => d.horizonte === 0);
  const safeHorizon = clampHorizonIndex(horizonIndex, hasToday ? 8 : 7);
  const targetHorizonte = hasToday ? safeHorizon : safeHorizon + 1;
  return [...dias]
    .sort((a, b) => a.horizonte - b.horizonte)
    .map((dia) => {
      const mwhPrevisto =
        typeof dia.mwh_previsto === 'number' && Number.isFinite(dia.mwh_previsto)
          ? Math.max(0, dia.mwh_previsto)
          : 0;
      const probSevero =
        typeof dia.prob_corte_severo === 'number' &&
        Number.isFinite(dia.prob_corte_severo)
          ? Math.min(1, Math.max(0, dia.prob_corte_severo))
          : 0;
      const observadoMwh =
        dia.observado !== null &&
        typeof dia.observado === 'object' &&
        typeof dia.observado.mwh === 'number' &&
        Number.isFinite(dia.observado.mwh)
          ? Math.max(0, dia.observado.mwh)
          : null;

      return {
        horizonte: dia.horizonte,
        label: formatHorizonLabel(dia.horizonte),
        weekday: getWeekdayPtBr(dia.data_alvo),
        dataAlvo: dia.data_alvo,
        mwhPrevisto,
        riscoPct: Math.round(probSevero * 100),
        alerta: dia.alerta === true,
        isActiveDay: dia.horizonte === targetHorizonte,
        observadoMwh,
        houveCorte: dia.observado?.houve_corte ?? null,
      };
    });
}

export function computeCauseBreakdown(
  causas: CausasDistribuicao | null | undefined,
): CauseBreakdownResult {
  const sanitized = CAUSE_CODES.map((code) => {
    const raw = causas?.[code];
    const value = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
    return { code, value };
  });

  const sum = sanitized.reduce((acc, item) => acc + item.value, 0);
  if (sum <= 0) {
    return {
      hasData: false,
      items: CAUSE_CODES.map((code) => ({
        code,
        pct: 0,
        style: CAUSE_STYLES[code],
      })),
    };
  }

  const exactItems = sanitized.map((item, idx) => {
    const exact = (item.value / sum) * 100;
    const floored = Math.floor(exact);
    return {
      code: item.code,
      idx,
      floored,
      remainder: exact - floored,
    };
  });

  let remaining = 100 - exactItems.reduce((acc, item) => acc + item.floored, 0);
  const byRemainder = [...exactItems].sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    return a.idx - b.idx;
  });

  const bonus = new Map<CauseCode, number>();
  for (const item of byRemainder) {
    if (remaining <= 0) break;
    bonus.set(item.code, 1);
    remaining -= 1;
  }

  return {
    hasData: true,
    items: exactItems.map((item) => ({
      code: item.code,
      pct: item.floored + (bonus.get(item.code) ?? 0),
      style: CAUSE_STYLES[item.code],
    })),
  };
}

function formatFonteDisplay(fonte: string): {
  label: string;
  badgeClass: string;
} {
  const norm = normalizeFonte(fonte);
  if (norm === 'SOLAR') {
    return {
      label: 'Solar',
      badgeClass:
        'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200',
    };
  }
  if (norm === 'EOLICA') {
    return {
      label: 'Eólica',
      badgeClass:
        'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:border-cyan-400/40 dark:bg-cyan-400/15 dark:text-cyan-200',
    };
  }
  return {
    label: fonte,
    badgeClass:
      'border-slate-900/12 bg-slate-100 text-slate-700 dark:border-slate-400/30 dark:bg-slate-800/70 dark:text-slate-200',
  };
}

export interface TooltipPayloadEntry {
  payload?: PlantChartPoint;
}

export interface PlantChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  showObservado?: boolean;
}

export function PlantChartTooltip({
  active,
  payload,
  showObservado = false,
}: PlantChartTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  const dateBr = formatShortDateBr(point.dataAlvo);
  const dateLabel = [point.weekday, dateBr].filter(Boolean).join(' · ');

  return (
    <div className="glass-card rounded-xl px-3 py-2 text-[11px] shadow-xl space-y-1">
      <p className="font-semibold text-slate-900 dark:text-slate-100">
        {point.label}
        {dateLabel ? ` (${dateLabel})` : ''}
      </p>
      <p className="text-slate-700 dark:text-slate-200 tabular-nums">
        Previsto: <span className="font-semibold">{formatMwh(point.mwhPrevisto)}</span>
      </p>
      <p className="text-amber-600 dark:text-amber-300 tabular-nums">
        Risco severo: <span className="font-semibold">{point.riscoPct}%</span>
        {point.alerta ? ' · Alerta' : ''}
      </p>
      {showObservado && (
        <p className="text-sky-700 dark:text-cyan-300 tabular-nums">
          Observado:{' '}
          <span className="font-semibold">
            {point.observadoMwh !== null && Number.isFinite(point.observadoMwh)
              ? formatMwh(point.observadoMwh)
              : 'Sem dado'}
          </span>
        </p>
      )}
    </div>
  );
}

function PlantDetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Carregando detalhes da usina"
      className="space-y-3 animate-pulse"
    >
      <div className="grid grid-cols-3 gap-2">
        <div className="h-[70px] rounded-xl border border-slate-900/5 bg-slate-200/70 dark:border-slate-400/10 dark:bg-slate-800/65" />
        <div className="h-[70px] rounded-xl border border-slate-900/5 bg-slate-200/70 dark:border-slate-400/10 dark:bg-slate-800/65" />
        <div className="h-[70px] rounded-xl border border-slate-900/5 bg-slate-200/70 dark:border-slate-400/10 dark:bg-slate-800/65" />
      </div>
      <div className="h-[250px] rounded-xl border border-slate-900/5 bg-slate-200/65 dark:border-slate-400/10 dark:bg-slate-800/60" />
      <div className="h-[74px] rounded-xl border border-slate-900/5 bg-slate-200/65 dark:border-slate-400/10 dark:bg-slate-800/60" />
      <div className="h-[118px] rounded-xl border border-slate-900/5 bg-slate-200/65 dark:border-slate-400/10 dark:bg-slate-800/60" />
    </div>
  );
}

export function PlantDetail({
  selectedIdOns,
  selectedDate,
  debouncedPrice,
  priceMwh,
  horizonIndex,
  onSelectHorizon,
  onClose,
  onAskAi,
  onFocusPriceInput,
  fallbackAtivo,
  prefersReducedMotion = false,
  theme = 'light',
  className = '',
}: PlantDetailProps) {
  const previsaoQuery = usePrevisao(selectedIdOns, {
    data_emissao: selectedDate ?? undefined,
    preco_mwh: debouncedPrice,
  });

  const retainedKey = selectedIdOns
    ? `${selectedIdOns}::${selectedDate ?? ''}`
    : null;
  const [retainedPrevisao, setRetainedPrevisao] = useState<{
    key: string;
    data: PrevisaoResponse;
  } | null>(null);

  useEffect(() => {
    if (
      retainedKey &&
      previsaoQuery.data &&
      !previsaoQuery.isPlaceholderData
    ) {
      setRetainedPrevisao({ key: retainedKey, data: previsaoQuery.data });
    }
  }, [retainedKey, previsaoQuery.data, previsaoQuery.isPlaceholderData]);

  const matchedRetained =
    retainedKey && retainedPrevisao?.key === retainedKey
      ? retainedPrevisao.data
      : null;
  const effectiveData = previsaoQuery.data ?? matchedRetained;

  const includesToday = Boolean(effectiveData?.dias.some((d) => d.horizonte === 0));
  const diasCount = Math.max(
    includesToday ? 8 : 7,
    effectiveData?.dias.length ?? 0,
    fallbackAtivo?.risco_severo.length ?? 0,
  );
  const safeHorizon = clampHorizonIndex(horizonIndex, diasCount);

  const chartData = useMemo(
    () => (effectiveData ? buildChartData(effectiveData.dias, safeHorizon) : []),
    [effectiveData, safeHorizon],
  );

  if (!selectedIdOns) {
    return null;
  }

  const displayAtivo = effectiveData?.ativo ?? fallbackAtivo?.ativo ?? null;
  const plantTitle = displayAtivo?.nome ?? selectedIdOns;
  const fonteDisplay = displayAtivo ? formatFonteDisplay(displayAtivo.fonte) : null;

  const selectedDia = effectiveData
    ? resolveSelectedDia(effectiveData.dias, safeHorizon)
    : null;

  const rawPrice = priceMwh !== undefined ? priceMwh : debouncedPrice;
  const effectivePrice =
    typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0
      ? rawPrice
      : null;
  const priceInSync =
    Boolean(previsaoQuery.data) &&
    !previsaoQuery.isPlaceholderData &&
    (priceMwh === undefined || priceMwh === debouncedPrice);

  const formattedPrice =
    effectivePrice !== null
      ? formatNumberPtBr(
          effectivePrice,
          Number.isInteger(effectivePrice) ? 0 : 2,
        )
      : null;

  const lossReais =
    effectivePrice !== null && selectedDia
      ? priceInSync &&
        selectedDia.perda_estimada_reais !== null &&
        Number.isFinite(selectedDia.perda_estimada_reais)
        ? selectedDia.perda_estimada_reais
        : computeEstimatedLossReais(selectedDia.mwh_previsto, effectivePrice)
      : null;

  const riskValue = selectedDia?.prob_corte_severo ?? 0;
  const riskStyle = getRiskStyle(riskValue);

  const causeBreakdown = computeCauseBreakdown(selectedDia?.causas);
  const trimmedCause = selectedDia?.causa_provavel?.trim() ?? '';
  const predominantCause = trimmedCause ? getCauseStyle(trimmedCause) : null;

  const hasRealDrivers =
    Array.isArray(selectedDia?.drivers) && selectedDia.drivers.length > 0;

  const shapDrivers = hasRealDrivers
    ? selectedDia!.drivers!
    : selectedDia
      ? getMockShapDrivers({
          idOns: displayAtivo?.id_ons ?? selectedIdOns,
          fonte: displayAtivo?.fonte ?? 'SOLAR',
          subsistema: displayAtivo?.subsistema ?? 'NE',
          horizonte: selectedDia.horizonte,
          probCorteSevero: selectedDia.prob_corte_severo,
          dataAlvo: selectedDia.data_alvo,
        })
      : [];

  const isDark = theme === 'dark';
  const gridStroke = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
  const axisTickColor = isDark ? '#94A3B8' : '#64748B';
  const riskTickColor = isDark ? '#FBBF24' : '#D97706';
  const normalBarColor = isDark ? '#475569' : '#94A3B8';
  const alertBarColor = isDark ? RISK_STYLES.high.hex : '#EF4444';
  const activeStrokeColor = isDark ? '#22D3EE' : '#0284C7';

  const handleSelectChartPoint = (point: PlantChartPoint | undefined) => {
    if (!point || !onSelectHorizon) {
      return;
    }
    const nextHorizonIndex = includesToday ? point.horizonte : point.horizonte - 1;
    onSelectHorizon(nextHorizonIndex);
  };

  return (
    <aside
      aria-label={`Resumo da usina ${plantTitle}`}
      className={`glass-card flex flex-col rounded-2xl p-3.5 sm:p-4 space-y-3.5 ${className}`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-base font-semibold leading-snug text-slate-900 dark:text-slate-50">
            {plantTitle}
          </h2>
          {displayAtivo && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              {fonteDisplay && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${fonteDisplay.badgeClass}`}
                >
                  {fonteDisplay.label}
                </span>
              )}
              <span aria-hidden="true" className="text-slate-400 dark:text-slate-500">
                ·
              </span>
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {displayAtivo.estado}
              </span>
              <span aria-hidden="true" className="text-slate-400 dark:text-slate-500">
                ·
              </span>
              <span className="tabular-nums text-slate-600 dark:text-slate-300">
                {formatMw(displayAtivo.potencia_mw)}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar detalhes da usina"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-900/12 bg-slate-50 text-slate-600 transition hover:border-sky-500/40 hover:text-slate-950 dark:border-slate-400/20 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-cyan-400/40 dark:hover:text-white focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Modelo 1: Full-Width CTA Bar — Perguntar ao Fellix AI */}
      {onAskAi && (
        <button
          type="button"
          onClick={onAskAi}
          aria-label={`Perguntar ao Fellix AI sobre ${plantTitle}`}
          data-testid="plant-ask-ai-button"
          className="group flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-[#0F1C34] px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:border-cyan-400/70 hover:bg-[#152646] hover:shadow-md dark:border-cyan-400/35 dark:bg-[#0B172B] dark:hover:border-cyan-300/70 dark:hover:bg-[#11223E] focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2"
        >
          <FulliaStarIcon className="h-4.5 w-4.5 shrink-0 text-[#00DCFF] transition-transform group-hover:scale-110" />
          <span className="truncate tracking-tight">Perguntar ao Fellix AI</span>
          <ArrowRight
            className="h-4 w-4 shrink-0 text-[#00DCFF] transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>
      )}

      {/* Loading State */}
      {!effectiveData && previsaoQuery.isPending && <PlantDetailSkeleton />}

      {/* Error State */}
      {previsaoQuery.isError && !previsaoQuery.isPending && (
        <ApiErrorBanner
          message={
            previsaoQuery.error instanceof Error
              ? previsaoQuery.error.message
              : 'Erro inesperado ao carregar a previsão da usina.'
          }
          onRetry={() => void previsaoQuery.refetch()}
        />
      )}

      {/* Loaded Content */}
      {effectiveData && (
        <div className="space-y-3.5">
          {/* 3 Metric Cards */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div
              className={`rounded-xl border px-2 py-2.5 flex flex-col justify-center ${
                selectedDia
                  ? `${riskStyle.bgClass} ${riskStyle.borderClass}`
                  : 'border-slate-900/10 bg-slate-50 dark:border-slate-400/15 dark:bg-slate-950/50'
              }`}
            >
              <p
                className={`text-base sm:text-lg font-bold tabular-nums ${
                  selectedDia ? riskStyle.textClass : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {selectedDia ? formatPercent(selectedDia.prob_corte_severo) : '—'}
              </p>
              <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                Risco {selectedDia ? formatHorizonLabel(selectedDia.horizonte) : formatHorizonLabel(includesToday ? safeHorizon : safeHorizon + 1)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-900/10 bg-slate-50/90 px-2 py-2.5 flex flex-col justify-center dark:border-slate-400/15 dark:bg-slate-950/50">
              <p className="text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {selectedDia ? formatMwh(selectedDia.mwh_previsto) : '—'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Volume (MWh)</p>
            </div>

            <div className="rounded-xl border border-slate-900/10 bg-slate-50/90 px-2 py-2 flex flex-col justify-center dark:border-slate-400/15 dark:bg-slate-950/50">
              {effectivePrice !== null ? (
                <>
                  <p
                    className={`text-sm sm:text-base font-bold tabular-nums truncate ${
                      lossReais !== null
                        ? 'text-sky-700 dark:text-cyan-300'
                        : 'text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {lossReais !== null ? formatCompactBrl(lossReais) : '—'}
                  </p>
                  <p className="text-[10px] font-medium text-slate-700 dark:text-slate-300">
                    Impacto (estimativa)
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    Estimativa · R$ {formattedPrice}/MWh
                  </p>
                </>
              ) : (
                <>
                  {onFocusPriceInput ? (
                    <button
                      type="button"
                      onClick={onFocusPriceInput}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg px-1 text-xs font-semibold text-amber-700 underline decoration-amber-600/60 underline-offset-2 transition hover:text-amber-800 dark:text-amber-300 dark:decoration-amber-300/60 dark:hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2"
                    >
                      informe o preço
                    </button>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                      informe o preço
                    </p>
                  )}
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Impacto (estimativa)
                  </p>
                </>
              )}
            </div>
          </div>

          {/* 7-Day Forecast Recharts Section */}
          <section
            aria-label="Gráfico Previsão 7 Dias"
            className="rounded-xl border border-slate-900/10 bg-slate-50/85 p-3 space-y-2 dark:border-slate-400/15 dark:bg-slate-950/45"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {includesToday
                  ? 'Previsão (Hoje a D+7)'
                  : 'Previsão 7 Dias (D+1 a D+7)'}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-sm bg-slate-400 dark:bg-slate-500"
                  aria-hidden="true"
                />
                MWh previsto
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-sm ${RISK_STYLES.high.barBgClass}`}
                  aria-hidden="true"
                />
                Alerta (≥ 70%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${RISK_STYLES.medium.barBgClass}`}
                  aria-hidden="true"
                />
                Risco %
              </span>
            </div>

            {chartData.length > 0 ? (
              <div className="h-[210px] w-full">
                <ResponsiveContainer
                  width="100%"
                  height={210}
                  initialDimension={{ width: 320, height: 210 }}
                >
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 8, right: 4, left: -4, bottom: 0 }}
                    style={onSelectHorizon ? { cursor: 'pointer' } : undefined}
                    onClick={(state) => {
                      const payloadPoint = (
                        state as {
                          activePayload?: Array<{ payload?: PlantChartPoint }>;
                        } | null
                      )?.activePayload?.[0]?.payload;
                      if (payloadPoint) {
                        handleSelectChartPoint(payloadPoint);
                        return;
                      }
                      const idx = state?.activeTooltipIndex;
                      if (typeof idx === 'number' && chartData[idx]) {
                        handleSelectChartPoint(chartData[idx]);
                      }
                    }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      interval={0}
                      tick={{ fill: axisTickColor, fontSize: 11 }}
                      axisLine={{ stroke: gridStroke }}
                      tickLine={false}
                      tickFormatter={(labelValue: string) => {
                        const point = chartData.find((p) => p.label === labelValue);
                        return point?.weekday || labelValue;
                      }}
                    />
                    <YAxis
                      yAxisId="mwh"
                      orientation="left"
                      width={50}
                      tick={{ fill: axisTickColor, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        Math.abs(v) >= 100_000
                          ? `${formatNumberPtBr(v / 1000, 0)}k`
                          : formatNumberPtBr(v)
                      }
                    />
                    <YAxis
                      yAxisId="risk"
                      orientation="right"
                      domain={[0, 100]}
                      width={36}
                      tick={{ fill: riskTickColor, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => `${v}%`}
                    />
                    <ReferenceLine
                      yAxisId="risk"
                      y={70}
                      stroke={alertBarColor}
                      strokeDasharray="4 4"
                      strokeOpacity={0.55}
                    />
                    <Tooltip content={<PlantChartTooltip />} />
                    <Bar
                      yAxisId="mwh"
                      dataKey="mwhPrevisto"
                      name="MWh previsto"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                      cursor={onSelectHorizon ? 'pointer' : undefined}
                      onClick={(_data, index) => {
                        if (typeof index === 'number' && chartData[index]) {
                          handleSelectChartPoint(chartData[index]);
                        }
                      }}
                      isAnimationActive={!prefersReducedMotion}
                    >
                      {chartData.map((entry) => (
                        <Cell
                          key={`bar-${entry.horizonte}`}
                          cursor={onSelectHorizon ? 'pointer' : undefined}
                          fill={entry.alerta ? alertBarColor : normalBarColor}
                          fillOpacity={entry.isActiveDay ? 1 : 0.72}
                          stroke={entry.isActiveDay ? activeStrokeColor : 'none'}
                          strokeWidth={entry.isActiveDay ? 2 : 0}
                        />
                      ))}
                    </Bar>
                    <Line
                      yAxisId="risk"
                      type="monotone"
                      dataKey="riscoPct"
                      name="Risco %"
                      stroke={isDark ? RISK_STYLES.medium.hex : '#D97706'}
                      strokeWidth={2}
                      dot={{ r: 2.5, fill: isDark ? RISK_STYLES.medium.hex : '#D97706' }}
                      activeDot={{ r: 4.5 }}
                      isAnimationActive={!prefersReducedMotion}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Sem dados de previsão disponíveis para esta emissão.
              </p>
            )}
          </section>

          {/* Causa Provável */}
          <section
            aria-label="Causa provável do corte"
            className="rounded-xl border border-slate-900/10 bg-slate-50/85 p-3 space-y-2.5 dark:border-slate-400/15 dark:bg-slate-950/45"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Causa provável
              </h3>
              {predominantCause && (
                <span
                  className={`rounded-full border border-slate-900/10 bg-white px-2 py-0.5 text-[10px] font-semibold dark:border-slate-400/20 dark:bg-slate-900/70 ${predominantCause.textClass}`}
                >
                  Predominante: {predominantCause.code}
                </span>
              )}
            </div>

            {causeBreakdown.hasData ? (
              <>
                <div
                  role="img"
                  aria-label={`Distribuição de causas: ${causeBreakdown.items
                    .map((item) => `${item.code} ${item.pct}%`)
                    .join(', ')}`}
                  className="flex h-6 w-full overflow-hidden rounded-lg bg-slate-200/80 dark:bg-slate-900/80"
                >
                  {causeBreakdown.items
                    .filter((item) => item.pct > 0)
                    .map((item) => (
                      <div
                        key={item.code}
                        style={{ width: `${item.pct}%` }}
                        className={`flex items-center justify-center px-1 text-[11px] font-bold tabular-nums transition-all ${item.style.bgClass} ${item.style.onBarTextClass}`}
                      >
                        {item.pct >= 18
                          ? `${item.code} ${item.pct}%`
                          : item.pct >= 12
                            ? `${item.pct}%`
                            : null}
                      </div>
                    ))}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {causeBreakdown.items.map((item) => {
                    const meta = CAUSE_DESCRIPTIONS[item.code];
                    const isPredominant = predominantCause?.code === item.code;
                    return (
                      <div
                        key={item.code}
                        className={`rounded-xl border p-2 space-y-1 transition ${
                          isPredominant
                            ? meta.highlightClass
                            : 'border-slate-900/10 bg-white/80 dark:border-slate-400/15 dark:bg-slate-900/55'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="flex items-center gap-1 min-w-0">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${item.style.bgClass}`}
                              aria-hidden="true"
                            />
                            <strong className={item.style.textClass}>
                              {item.code}
                            </strong>
                          </span>
                          <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {item.pct}%
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 leading-tight truncate">
                          {meta.shortLabel}
                        </p>
                        <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                          {meta.description}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Distribuição detalhada de causas indisponível para este dia.
              </p>
            )}
          </section>

          {/* SHAP Drivers (Real TreeSHAP quando retornado pela API; fallback ilustrativo caso ausente) */}
          <ShapDrivers drivers={shapDrivers} isIllustrative={!hasRealDrivers} />
        </div>
      )}
    </aside>
  );
}
