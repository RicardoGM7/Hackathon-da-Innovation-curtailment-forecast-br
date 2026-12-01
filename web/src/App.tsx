import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useDatas, useHealth, usePortfolio } from './api/hooks';
import { getRiskStyle } from './constants/colors';
import {
  computeHorizonKpis,
  filterPortfolioAtivos,
  getAvailableRegioes,
  normalizeFonte,
  normalizeSubsistema,
  sortTopRiscos,
  type FonteFilter,
  type RegiaoFilter,
} from './utils/filters';
import {
  computeEstimatedLossReais,
  formatCompactBrl,
  formatMw,
  formatMwh,
  formatNumberPtBr,
  formatPercent,
} from './utils/format';
import { clampHorizonIndex, nextHorizonIndex } from './utils/map';
import { usePrefersReducedMotion } from './utils/motion';
import {
  loadStoredPrice,
  parsePriceInput,
  saveStoredPrice,
} from './utils/storage';
import { BrazilMap } from './components/BrazilMap';
import { ControlsBar } from './components/ControlsBar';
import { Header } from './components/Header';
import { AttributionFooter, InfoModal } from './components/InfoModal';
import { ApiErrorBanner, ControlsSkeleton } from './components/StatusStates';
import { TIMELINE_INTERVAL_MS, TimelineBar } from './components/TimelineBar';

export function App() {
  const healthQuery = useHealth();
  const datasQuery = useDatas();

  const [userSelectedDate, setUserSelectedDate] = useState<string | null>(null);
  const effectiveDate = userSelectedDate ?? datasQuery.data?.ultima ?? null;

  const [priceInputText, setPriceInputText] = useState<string>(() => {
    const stored = loadStoredPrice();
    return stored !== null ? String(stored) : '';
  });
  const priceMwh = useMemo(
    () => parsePriceInput(priceInputText),
    [priceInputText],
  );
  const [debouncedPriceMwh, setDebouncedPriceMwh] = useState<number | null>(
    priceMwh,
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPriceMwh(priceMwh);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [priceMwh]);

  const portfolioQuery = usePortfolio(
    {
      data_emissao: effectiveDate ?? undefined,
      preco_mwh: debouncedPriceMwh,
      limite: 500,
    },
    { enabled: !datasQuery.isPending },
  );

  const [fonteFilter, setFonteFilter] = useState<FonteFilter>('TODAS');
  const [regiaoFilter, setRegiaoFilter] = useState<RegiaoFilter>('TODAS');
  const [horizonIndex, setHorizonIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [isInfoOpen, setIsInfoOpen] = useState<boolean>(false);

  const prefersReducedMotion = usePrefersReducedMotion();
  const infoButtonRef = useRef<HTMLButtonElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  // Stop playback immediately if user prefers reduced motion
  useEffect(() => {
    if (prefersReducedMotion && isPlaying) {
      setIsPlaying(false);
    }
  }, [prefersReducedMotion, isPlaying]);

  // Auto-advance D+1..D+7 loop every ~1.2s when playing
  useEffect(() => {
    if (!isPlaying || prefersReducedMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setHorizonIndex((prev) => nextHorizonIndex(prev));
    }, TIMELINE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying, prefersReducedMotion]);

  const portfolioAtivos = portfolioQuery.data?.ativos ?? [];

  const availableRegioes = useMemo(() => {
    const dynamic = getAvailableRegioes(portfolioAtivos);
    return dynamic.length > 0
      ? dynamic
      : [{ code: 'NE', label: 'Nordeste' }];
  }, [portfolioAtivos]);

  const filteredAtivos = useMemo(
    () =>
      filterPortfolioAtivos(portfolioAtivos, {
        fonte: fonteFilter,
        regiao: regiaoFilter,
      }),
    [portfolioAtivos, fonteFilter, regiaoFilter],
  );

  const sortedTopRiscos = useMemo(
    () => sortTopRiscos(filteredAtivos, horizonIndex),
    [filteredAtivos, horizonIndex],
  );

  const horizonKpis = useMemo(
    () => computeHorizonKpis(filteredAtivos, horizonIndex, priceMwh),
    [filteredAtivos, horizonIndex, priceMwh],
  );

  const selectedAtivo = useMemo(
    () =>
      selectedPlantId
        ? portfolioAtivos.find((a) => a.ativo.id_ons === selectedPlantId) ?? null
        : null,
    [portfolioAtivos, selectedPlantId],
  );

  const handlePriceInputChange = (nextRaw: string) => {
    setPriceInputText(nextRaw);
    const parsed = parsePriceInput(nextRaw);
    saveStoredPrice(parsed);
  };

  const handleClearPrice = () => {
    setPriceInputText('');
    saveStoredPrice(null);
  };

  const handleSelectPlant = (idOns: string) => {
    setSelectedPlantId(idOns);
    const target = portfolioAtivos.find((a) => a.ativo.id_ons === idOns);
    if (target) {
      if (
        fonteFilter !== 'TODAS' &&
        normalizeFonte(target.ativo.fonte) !== fonteFilter
      ) {
        setFonteFilter('TODAS');
      }
      if (
        regiaoFilter !== 'TODAS' &&
        normalizeSubsistema(target.ativo.subsistema) !== regiaoFilter
      ) {
        setRegiaoFilter('TODAS');
      }
    }
  };

  const handleResetFilters = () => {
    setFonteFilter('TODAS');
    setRegiaoFilter('TODAS');
  };

  const handleSelectHorizon = (nextIndex: number) => {
    setHorizonIndex(clampHorizonIndex(nextIndex));
    setIsPlaying(false);
  };

  const handleTogglePlay = () => {
    if (prefersReducedMotion) {
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleRetry = () => {
    if (healthQuery.isError) {
      void healthQuery.refetch();
    }
    if (datasQuery.isError) {
      void datasQuery.refetch();
    }
    if (portfolioQuery.isError) {
      void portfolioQuery.refetch();
    }
  };

  const apiError =
    datasQuery.error ?? portfolioQuery.error ?? healthQuery.error ?? null;
  const hasActiveFilters = fonteFilter !== 'TODAS' || regiaoFilter !== 'TODAS';
  const showInitialControlsSkeleton =
    datasQuery.isPending && portfolioQuery.isPending;

  const safeHorizon = clampHorizonIndex(horizonIndex);
  const selectedRisk = selectedAtivo
    ? selectedAtivo.risco_severo[safeHorizon] ?? 0
    : 0;
  const selectedMwh = selectedAtivo
    ? selectedAtivo.mwh_previsto[safeHorizon] ?? 0
    : 0;
  const selectedRiskStyle = getRiskStyle(selectedRisk);
  const selectedLoss = selectedAtivo
    ? computeEstimatedLossReais(selectedMwh, priceMwh)
    : null;
  const formattedPrice =
    priceMwh !== null
      ? formatNumberPtBr(priceMwh, Number.isInteger(priceMwh) ? 0 : 2)
      : null;

  return (
    <div className="min-h-dvh flex flex-col gap-2.5 p-2.5 sm:p-3 lg:h-dvh lg:overflow-hidden lg:p-4 text-slate-50">
      <Header
        health={healthQuery.data}
        ativos={portfolioAtivos}
        horizonIndex={safeHorizon}
        selectedPlantId={selectedPlantId}
        onSelectPlant={handleSelectPlant}
        priceInputText={priceInputText}
        onPriceInputChange={handlePriceInputChange}
        onClearPrice={handleClearPrice}
        onOpenInfo={() => setIsInfoOpen(true)}
        infoButtonRef={infoButtonRef}
        priceInputRef={priceInputRef}
      />

      {apiError && (
        <ApiErrorBanner
          message={
            apiError instanceof Error
              ? apiError.message
              : 'Erro inesperado ao consultar o servidor.'
          }
          onRetry={handleRetry}
        />
      )}

      {/* Main Responsive Workspace: Mobile/Tablet vertical flow, Desktop (>=1024) multi-column */}
      <div className="flex-1 min-h-0 flex flex-col gap-2.5 lg:grid lg:grid-cols-[390px_minmax(0,1fr)] xl:grid-cols-[410px_minmax(0,1fr)] lg:gap-3">
        {/* Controls + Desktop Top Riscos Preview Sidebar */}
        <aside className="flex flex-col gap-2.5 lg:min-h-0 lg:overflow-y-auto lg:pr-0.5">
          {showInitialControlsSkeleton ? (
            <ControlsSkeleton />
          ) : (
            <ControlsBar
              datas={datasQuery.data?.datas ?? []}
              ultimaData={datasQuery.data?.ultima}
              selectedDate={effectiveDate}
              onSelectDate={(iso) => setUserSelectedDate(iso)}
              isDatasLoading={datasQuery.isPending}
              fonteFilter={fonteFilter}
              regiaoFilter={regiaoFilter}
              availableRegioes={availableRegioes}
              onChangeFonte={setFonteFilter}
              onChangeRegiao={setRegiaoFilter}
              onResetFilters={handleResetFilters}
              kpis={horizonKpis}
              horizonIndex={safeHorizon}
              priceMwh={priceMwh}
              isPortfolioLoading={portfolioQuery.isPending}
              onFocusPriceInput={() => priceInputRef.current?.focus()}
            />
          )}

          {/* Desktop Top Riscos summary preview (full interactive list in M3) */}
          <section
            aria-label="Resumo Top Riscos"
            className="hidden lg:flex lg:flex-1 lg:min-h-0 lg:flex-col glass-card rounded-2xl p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Top Riscos (7d) · {sortedTopRiscos.length} usinas
              </h2>
              <span className="text-[11px] text-slate-400">
                D+{safeHorizon + 1}
              </span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
              {sortedTopRiscos.slice(0, 12).map((item) => {
                const risk = item.risco_severo[safeHorizon] ?? 0;
                const mwh = item.mwh_previsto[safeHorizon] ?? 0;
                const riskStyle = getRiskStyle(risk);
                const isSelected = item.ativo.id_ons === selectedPlantId;

                return (
                  <button
                    key={item.ativo.id_ons}
                    type="button"
                    onClick={() => handleSelectPlant(item.ativo.id_ons)}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                      isSelected
                        ? 'border-cyan-400/65 bg-cyan-400/15 text-white'
                        : 'border-slate-400/15 bg-slate-950/45 text-slate-200 hover:border-slate-400/35 hover:bg-slate-900/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-100">
                        {item.ativo.nome}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {item.ativo.fonte} · {item.ativo.estado} ·{' '}
                        {formatMwh(mwh)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${riskStyle.bgClass} ${riskStyle.borderClass} ${riskStyle.textClass}`}
                    >
                      {formatPercent(risk)}
                    </span>
                  </button>
                );
              })}

              {sortedTopRiscos.length === 0 && !portfolioQuery.isPending && (
                <p className="py-4 text-center text-xs text-slate-400">
                  Nenhuma usina para exibir.
                </p>
              )}
            </div>
          </section>

          <AttributionFooter
            health={healthQuery.data}
            className="hidden lg:block px-1"
          />
        </aside>

        {/* Map 2.5D Stage + Floating Timeline + Selection Pill */}
        <main className="relative flex-1 min-h-[380px] sm:min-h-[440px] lg:min-h-0">
          <BrazilMap
            ativos={filteredAtivos}
            horizonIndex={safeHorizon}
            selectedPlantId={selectedPlantId}
            onSelectPlant={handleSelectPlant}
            prefersReducedMotion={prefersReducedMotion}
            precoMwh={priceMwh}
            isLoading={portfolioQuery.isPending}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={handleResetFilters}
          />

          {/* Selected Plant Quick Summary Card (M2 preview; M3 adds full 7d chart/causes/SHAP) */}
          {selectedAtivo && (
            <div
              role="region"
              aria-label={`Resumo da usina ${selectedAtivo.ativo.nome}`}
              className="glass-card absolute left-3 top-3 z-20 w-[min(320px,calc(100%-4.75rem))] rounded-2xl p-3 shadow-2xl space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-slate-50">
                    {selectedAtivo.ativo.nome}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {selectedAtivo.ativo.fonte} · {selectedAtivo.ativo.estado} ·{' '}
                    {formatMw(selectedAtivo.ativo.potencia_mw)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPlantId(null)}
                  aria-label="Fechar resumo da usina selecionada"
                  className="inline-flex min-h-[44px] min-w-[44px] -mr-1.5 -mt-1.5 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center text-xs">
                <div
                  className={`rounded-xl border px-2 py-1.5 ${selectedRiskStyle.bgClass} ${selectedRiskStyle.borderClass}`}
                >
                  <p className={`font-bold ${selectedRiskStyle.textClass}`}>
                    {formatPercent(selectedRisk)}
                  </p>
                  <p className="text-[10px] text-slate-300">
                    Risco D+{safeHorizon + 1}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-400/15 bg-slate-950/55 px-2 py-1.5">
                  <p className="font-bold text-slate-100">
                    {formatMwh(selectedMwh)}
                  </p>
                  <p className="text-[10px] text-slate-400">Volume</p>
                </div>
                <div className="rounded-xl border border-slate-400/15 bg-slate-950/55 px-2 py-1.5">
                  <p
                    className={`font-bold truncate ${
                      formattedPrice ? 'text-cyan-300' : 'text-amber-300'
                    }`}
                  >
                    {formatCompactBrl(selectedLoss)}
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {formattedPrice
                      ? `Est. R$ ${formattedPrice}/MWh`
                      : 'Impacto (est.)'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Floating Timeline Bar */}
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex w-full max-w-[calc(100%-1.5rem)] -translate-x-1/2 justify-center">
            <div className="pointer-events-auto max-w-full">
              <TimelineBar
                horizonIndex={safeHorizon}
                onSelectHorizon={handleSelectHorizon}
                isPlaying={isPlaying}
                onTogglePlay={handleTogglePlay}
                prefersReducedMotion={prefersReducedMotion}
                dataEmissao={effectiveDate}
              />
            </div>
          </div>
        </main>

        {/* Mobile/Tablet Bottom Peek Placeholder (ready for M3/M4 draggable BottomSheet) */}
        <section
          aria-label="Top Riscos (resumo)"
          className="glass-sheet rounded-2xl px-3.5 py-2.5 lg:hidden space-y-2"
        >
          <div className="mx-auto h-1 w-10 rounded-full bg-slate-400/35" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2 text-xs">
            <h2 className="font-semibold text-slate-100">
              Top Riscos (7d) · {sortedTopRiscos.length} usinas
            </h2>
            <span className="text-[11px] text-slate-400">
              D+{safeHorizon + 1}
            </span>
          </div>
          {sortedTopRiscos[0] && (
            <button
              type="button"
              onClick={() => handleSelectPlant(sortedTopRiscos[0].ativo.id_ons)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-slate-400/15 bg-slate-950/45 px-3 py-1.5 text-left text-xs transition hover:border-cyan-400/45"
            >
              <span className="truncate font-medium text-slate-100">
                {sortedTopRiscos[0].ativo.nome} ·{' '}
                {formatMwh(sortedTopRiscos[0].mwh_previsto[safeHorizon] ?? 0)}
              </span>
              <span
                className={`shrink-0 font-bold ${
                  getRiskStyle(
                    sortedTopRiscos[0].risco_severo[safeHorizon] ?? 0,
                  ).textClass
                }`}
              >
                {formatPercent(
                  sortedTopRiscos[0].risco_severo[safeHorizon] ?? 0,
                )}
              </span>
            </button>
          )}
          <AttributionFooter health={healthQuery.data} />
        </section>
      </div>

      <InfoModal
        isOpen={isInfoOpen}
        onClose={() => setIsInfoOpen(false)}
        health={healthQuery.data}
        returnFocusTo={infoButtonRef}
      />
    </div>
  );
}

export default App;
