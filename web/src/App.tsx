import { useEffect, useMemo, useRef, useState } from 'react';
import { ListFilter } from 'lucide-react';
import { useDatas, useHealth, usePortfolio } from './api/hooks';
import type { AtivoInfo } from './api/types';
import {
  computeHorizonKpis,
  filterPortfolioAtivos,
  getAvailableRegioes,
  normalizeFonte,
  normalizeSubsistema,
  type FonteFilter,
  type RegiaoFilter,
} from './utils/filters';
import { formatCompactBrl, formatGwhFromMwh } from './utils/format';
import {
  clampHorizonIndex,
  formatHorizonLabel,
  nextHorizonIndex,
} from './utils/map';
import { usePrefersReducedMotion } from './utils/motion';
import {
  loadStoredPrice,
  parsePriceInput,
  saveStoredPrice,
} from './utils/storage';
import {
  loadStoredTheme,
  saveStoredTheme,
  type ThemeMode,
} from './utils/theme';
import { useIsDesktop } from './utils/viewport';
import { BottomSheet, type BottomSheetState } from './components/BottomSheet';
import { BrazilMap } from './components/BrazilMap';
import { ChatWidget, type ChatMessage } from './components/ChatWidget';
import { FellixEnsinaWidget } from './components/FellixEnsinaWidget';
import { Header } from './components/Header';
import { AttributionFooter, InfoModal } from './components/InfoModal';
import { MobileTopBar } from './components/MobileTopBar';
import { PlantDetail } from './components/PlantDetail';
import { ApiErrorBanner } from './components/StatusStates';
import {
  TIMELINE_INTERVAL_MS,
  TimelineBar,
  TimelinePlayButton,
} from './components/TimelineBar';
import { TopRiscosList } from './components/TopRiscosList';

export function App() {
  const healthQuery = useHealth();
  const datasQuery = useDatas();

  const [theme, setTheme] = useState<ThemeMode>(() => loadStoredTheme());
  const [isRankingOpen, setIsRankingOpen] = useState<boolean>(false);
  const [userSelectedDate, setUserSelectedDate] = useState<string | null>(null);
  const effectiveDate = userSelectedDate ?? datasQuery.data?.ultima ?? null;

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement?.classList) {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    saveStoredTheme(theme);
  }, [theme]);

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
  const [liveHorizontes, setLiveHorizontes] = useState<readonly number[]>([
    1, 2, 3, 4, 5, 6, 7,
  ]);
  const isDesktop = useIsDesktop();
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [isEnsinaOpen, setIsEnsinaOpen] = useState<boolean>(isDesktop);
  const [chatFocusedPlant, setChatFocusedPlant] = useState<AtivoInfo | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInteractionId, setChatInteractionId] = useState<string | null>(null);
  const [isInfoOpen, setIsInfoOpen] = useState<boolean>(false);
  const [sheetState, setSheetState] = useState<BottomSheetState>('peek');

  const prefersReducedMotion = usePrefersReducedMotion();
  const infoButtonRef = useRef<HTMLButtonElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  // Stop playback immediately if user prefers reduced motion
  useEffect(() => {
    if (prefersReducedMotion && isPlaying) {
      setIsPlaying(false);
    }
  }, [prefersReducedMotion, isPlaying]);

  const portfolioAtivos = portfolioQuery.data?.ativos ?? [];
  const portfolioHorizontes = useMemo<readonly number[]>(
    () =>
      portfolioQuery.data?.horizontes && portfolioQuery.data.horizontes.length > 0
        ? portfolioQuery.data.horizontes
        : [1, 2, 3, 4, 5, 6, 7],
    [portfolioQuery.data?.horizontes],
  );

  // Remember the live forecast's horizon list (e.g. [0..7] including Hoje) so the
  // timeline bar stays consistent while browsing historical Replay dates
  useEffect(() => {
    const isLatest =
      !userSelectedDate ||
      (datasQuery.data?.ultima && userSelectedDate === datasQuery.data.ultima);
    if (isLatest && portfolioQuery.data?.horizontes?.length) {
      setLiveHorizontes(portfolioQuery.data.horizontes);
    }
  }, [userSelectedDate, datasQuery.data?.ultima, portfolioQuery.data?.horizontes]);

  const includeToday = liveHorizontes[0] === 0;

  // Auto-advance timeline loop every ~1.2s when playing
  useEffect(() => {
    if (!isPlaying || prefersReducedMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setHorizonIndex((prev) => nextHorizonIndex(prev, liveHorizontes.length));
    }, TIMELINE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying, prefersReducedMotion, liveHorizontes.length]);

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

  const horizonKpis = useMemo(
    () => computeHorizonKpis(filteredAtivos, horizonIndex, priceMwh),
    [filteredAtivos, horizonIndex, priceMwh],
  );

  const selectedAtivo = useMemo(
    () =>
      selectedPlantId
        ? filteredAtivos.find((a) => a.ativo.id_ons === selectedPlantId) ?? null
        : null,
    [filteredAtivos, selectedPlantId],
  );

  useEffect(() => {
    if (
      selectedPlantId &&
      portfolioQuery.data &&
      !filteredAtivos.some((a) => a.ativo.id_ons === selectedPlantId)
    ) {
      setSelectedPlantId(null);
    }
  }, [selectedPlantId, portfolioQuery.data, filteredAtivos]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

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
    setSheetState('expanded');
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

  const handleClosePlant = () => {
    setSelectedPlantId(null);
    setSheetState('peek');
  };

  const handleToggleRanking = () => {
    setIsRankingOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsChatOpen(false);
        setIsEnsinaOpen(false);
      }
      return next;
    });
  };

  const handleToggleChat = () => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsRankingOpen(false);
        setIsEnsinaOpen(false);
      }
      return next;
    });
  };

  const handleToggleEnsina = () => {
    setIsEnsinaOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsRankingOpen(false);
        setIsChatOpen(false);
      }
      return next;
    });
  };

  const handleAskAiForPlant = (ativo: AtivoInfo) => {
    setChatFocusedPlant(ativo);
    setIsRankingOpen(false);
    setIsEnsinaOpen(false);
    setIsChatOpen(true);
  };

  const handleChangeFonte = (nextFonte: FonteFilter) => {
    setFonteFilter(nextFonte);
    if (selectedPlantId && portfolioQuery.data) {
      const nextFiltered = filterPortfolioAtivos(portfolioAtivos, {
        fonte: nextFonte,
        regiao: regiaoFilter,
      });
      if (!nextFiltered.some((a) => a.ativo.id_ons === selectedPlantId)) {
        setSelectedPlantId(null);
      }
    }
  };

  const handleChangeRegiao = (nextRegiao: RegiaoFilter) => {
    setRegiaoFilter(nextRegiao);
    if (selectedPlantId && portfolioQuery.data) {
      const nextFiltered = filterPortfolioAtivos(portfolioAtivos, {
        fonte: fonteFilter,
        regiao: nextRegiao,
      });
      if (!nextFiltered.some((a) => a.ativo.id_ons === selectedPlantId)) {
        setSelectedPlantId(null);
      }
    }
  };

  const handleResetFilters = () => {
    setFonteFilter('TODAS');
    setRegiaoFilter('TODAS');
  };

  const handleMobileSelectForecastDay = (nextIndex: number) => {
    setUserSelectedDate(null);
    setHorizonIndex(clampHorizonIndex(nextIndex, liveHorizontes.length));
    setIsPlaying(false);
  };

  const handleSelectChartHorizon = (nextIndex: number) => {
    setHorizonIndex(clampHorizonIndex(nextIndex, portfolioHorizontes.length));
    setIsPlaying(false);
  };

  const handleMobileSelectReplayDate = (iso: string) => {
    setUserSelectedDate(iso);
    setHorizonIndex(0);
    setIsPlaying(false);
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

  const safeHorizon = clampHorizonIndex(horizonIndex, portfolioHorizontes.length);
  const activeHorizonLabel = formatHorizonLabel(
    portfolioHorizontes[safeHorizon] ?? safeHorizon + 1,
  );
  const hasValidPrice =
    typeof priceMwh === 'number' && Number.isFinite(priceMwh) && priceMwh > 0;
  const isReplayDate = Boolean(
    datasQuery.data?.ultima &&
      effectiveDate &&
      effectiveDate !== datasQuery.data.ultima,
  );

  const handleMobileTogglePlay = () => {
    if (prefersReducedMotion) {
      return;
    }
    if (isReplayDate) {
      setUserSelectedDate(null);
      setHorizonIndex(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const mobilePeekSummary = (
    <div className="flex flex-col items-center gap-0.5 text-center">
      <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            isReplayDate ? 'bg-amber-400' : 'bg-emerald-500'
          }`}
          aria-hidden="true"
        />
        <span className="font-bold text-red-600 dark:text-red-400">
          {portfolioQuery.isPending ? '—' : horizonKpis.alertCount} Alertas
        </span>
        <span aria-hidden="true" className="text-slate-400">
          ·
        </span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {portfolioQuery.isPending
            ? '—'
            : formatGwhFromMwh(horizonKpis.totalMwh)}
        </span>
        {hasValidPrice && (
          <>
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
            <span className="font-semibold text-sky-700 dark:text-cyan-300">
              {portfolioQuery.isPending
                ? '—'
                : `${formatCompactBrl(horizonKpis.estimatedLossReais)} est.`}
            </span>
          </>
        )}
      </div>
      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
        {selectedAtivo
          ? `Toque para ver ${selectedAtivo.ativo.nome}`
          : `Deslize ou toque para ver o ranking (${filteredAtivos.length} usinas)`}
      </span>
    </div>
  );

  return (
    <div
      className={`${
        theme === 'dark' ? 'dark text-slate-50' : 'text-slate-900'
      } relative h-dvh w-screen overflow-hidden`}
    >
      {/* Single persistent Full-Screen Map Canvas across Desktop & Mobile (never unmounts on resize) */}
      <main className="absolute inset-0">
        <BrazilMap
          ativos={filteredAtivos}
          horizonIndex={safeHorizon}
          selectedPlantId={selectedPlantId}
          onSelectPlant={handleSelectPlant}
          prefersReducedMotion={prefersReducedMotion}
          precoMwh={priceMwh}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          mobileCleanOverlay={!isDesktop}
          hideMobileFabs={!isDesktop && sheetState === 'expanded'}
          isLoading={portfolioQuery.isPending}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleResetFilters}
        />
      </main>

      {isDesktop ? (
        <>
          {/* Unified Floating Top Toolbar (Desktop Option 3) */}
          <div className="pointer-events-none absolute inset-x-4 top-3 z-30 flex flex-col gap-2 animate-intro-down">
            <div className="pointer-events-auto">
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
                theme={theme}
                onToggleTheme={handleToggleTheme}
                showInlineControls
                datas={datasQuery.data?.datas ?? []}
                ultimaData={datasQuery.data?.ultima}
                selectedDate={effectiveDate}
                onSelectDate={handleMobileSelectReplayDate}
                onSelectForecastDay={handleMobileSelectForecastDay}
                includeToday={includeToday}
                isDatasLoading={datasQuery.isPending}
                fonteFilter={fonteFilter}
                regiaoFilter={regiaoFilter}
                availableRegioes={availableRegioes}
                onChangeFonte={handleChangeFonte}
                onChangeRegiao={handleChangeRegiao}
                infoButtonRef={infoButtonRef}
                priceInputRef={priceInputRef}
              />
            </div>

            {apiError && (
              <div className="pointer-events-auto">
                <ApiErrorBanner
                  message={
                    apiError instanceof Error
                      ? apiError.message
                      : 'Erro inesperado ao consultar o servidor.'
                  }
                  onRetry={handleRetry}
                />
              </div>
            )}
          </div>

          {/* Top-Left Stack: Fellix AI + Fellix Ensina (above Ranking / KPI Card) */}
          <div
            className={`pointer-events-none absolute left-4 top-[76px] z-20 flex flex-col gap-2.5 animate-intro-left ${
              isChatOpen
                ? 'w-[320px] xl:w-[345px] bottom-[126px]'
                : 'items-start'
            }`}
          >
            <ChatWidget
              isOpen={isChatOpen}
              onToggleOpen={handleToggleChat}
              onClose={() => setIsChatOpen(false)}
              focusedPlant={chatFocusedPlant}
              onClearFocusedPlant={() => setChatFocusedPlant(null)}
              messages={chatMessages}
              onMessagesChange={setChatMessages}
              interactionId={chatInteractionId}
              onInteractionIdChange={setChatInteractionId}
              context={{
                data_emissao: effectiveDate,
                horizonte_index: safeHorizon,
                fonte_filter: fonteFilter,
                regiao_filter: regiaoFilter,
                preco_mwh: priceMwh,
              }}
              className={
                isChatOpen
                  ? 'pointer-events-auto animate-fade-in flex-1 max-h-[540px] min-h-0'
                  : 'pointer-events-auto animate-fade-in self-start shrink-0'
              }
            />

            <FellixEnsinaWidget
              isOpen={isEnsinaOpen}
              onToggleOpen={handleToggleEnsina}
              onClose={() => setIsEnsinaOpen(false)}
              className={
                isEnsinaOpen
                  ? 'pointer-events-auto animate-fade-in shrink-0'
                  : 'pointer-events-auto animate-fade-in self-start shrink-0'
              }
            />
          </div>

          {/* Bottom-Left Compact KPI Card + On-Demand Ranking Drawer (Desktop Option 3) */}
          <div className="pointer-events-none absolute bottom-4 left-4 z-20 flex w-[320px] xl:w-[345px] max-h-[calc(100dvh-165px)] flex-col justify-end gap-2.5 animate-intro-up">
            {isRankingOpen && (
              <TopRiscosList
                ativos={filteredAtivos}
                horizonIndex={safeHorizon}
                horizontes={portfolioHorizontes}
                selectedPlantId={selectedPlantId}
                onSelectPlant={handleSelectPlant}
                isLoading={portfolioQuery.isPending}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={handleResetFilters}
                onCollapse={() => setIsRankingOpen(false)}
                className="pointer-events-auto animate-panel-up min-h-0 flex-1 max-h-[55dvh]"
              />
            )}

            <div
              aria-label={`Resumo do horizonte ${activeHorizonLabel}`}
              className="pointer-events-auto glass-card rounded-2xl p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                  <span className="font-bold text-red-600 dark:text-red-400">
                    {portfolioQuery.isPending ? '—' : horizonKpis.alertCount} Alertas
                  </span>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {portfolioQuery.isPending
                      ? '—'
                      : formatGwhFromMwh(horizonKpis.totalMwh)}
                  </span>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  {hasValidPrice ? (
                    <span className="font-semibold text-sky-700 dark:text-cyan-300">
                      {portfolioQuery.isPending
                        ? '—'
                        : `${formatCompactBrl(horizonKpis.estimatedLossReais)} est.`}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => priceInputRef.current?.focus()}
                      className="font-semibold text-amber-700 underline decoration-amber-600/50 underline-offset-2 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200"
                    >
                      informe o preço
                    </button>
                  )}
                </div>

                <span
                  title={
                    isReplayDate
                      ? 'Modo replay histórico (dados observados disponíveis)'
                      : 'Previsão ao vivo a partir de hoje'
                  }
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                    isReplayDate
                      ? 'bg-amber-400 ring-4 ring-amber-400/20'
                      : 'bg-emerald-500 ring-4 ring-emerald-500/20'
                  }`}
                  aria-hidden="true"
                />
              </div>

              <button
                type="button"
                onClick={handleToggleRanking}
                aria-expanded={isRankingOpen}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-slate-900/10 bg-slate-50/90 px-3 text-xs font-semibold text-slate-800 transition hover:border-sky-500/50 hover:bg-white hover:text-sky-700 dark:border-slate-400/20 dark:bg-slate-900/75 dark:text-slate-100 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
              >
                <ListFilter
                  className="h-3.5 w-3.5 text-sky-600 dark:text-cyan-300"
                  aria-hidden="true"
                />
                <span>
                  {isRankingOpen
                    ? 'Ocultar ranking'
                    : `Ver ranking (${filteredAtivos.length})`}
                </span>
              </button>
            </div>
          </div>

          {/* Floating Right Inspector Panel (PlantDetail) */}
          {selectedAtivo && (
            <div className="pointer-events-none absolute right-4 top-[76px] bottom-4 z-20 flex w-[360px] xl:w-[390px] flex-col min-h-0">
              <PlantDetail
                key={selectedAtivo.ativo.id_ons}
                selectedIdOns={selectedAtivo.ativo.id_ons}
                selectedDate={effectiveDate}
                debouncedPrice={debouncedPriceMwh}
                priceMwh={priceMwh}
                horizonIndex={safeHorizon}
                onSelectHorizon={handleSelectChartHorizon}
                onClose={handleClosePlant}
                onAskAi={() => handleAskAiForPlant(selectedAtivo.ativo)}
                onFocusPriceInput={() => priceInputRef.current?.focus()}
                fallbackAtivo={selectedAtivo}
                prefersReducedMotion={prefersReducedMotion}
                theme={theme}
                className="pointer-events-auto animate-panel-right max-h-full min-h-0 overflow-y-auto"
              />
            </div>
          )}

          {/* Floating Bottom-Center Timeline Pill */}
          <div
            className={`pointer-events-none absolute bottom-4 z-20 flex justify-center transition-all animate-intro-up ${
              selectedAtivo
                ? 'left-[calc(50%-20px)] max-w-[calc(100%-46rem)] -translate-x-1/2'
                : 'left-1/2 max-w-[calc(100%-26rem)] -translate-x-1/2'
            }`}
          >
            <div className="pointer-events-auto max-w-full">
              <TimelineBar
                horizonIndex={safeHorizon}
                onSelectHorizon={handleMobileSelectForecastDay}
                isPlaying={isPlaying}
                onTogglePlay={handleMobileTogglePlay}
                prefersReducedMotion={prefersReducedMotion}
                dataEmissao={datasQuery.data?.ultima ?? effectiveDate}
                horizontes={liveHorizontes}
                unselectAll={isReplayDate}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Mobile Option 1: Top Floating Google Maps Search Pill (with Calendar Replay) + Filter Chips */}
          <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex flex-col gap-2">
            <MobileTopBar
              health={healthQuery.data}
              ativos={portfolioAtivos}
              horizonIndex={safeHorizon}
              selectedPlantId={selectedPlantId}
              onSelectPlant={handleSelectPlant}
              datas={datasQuery.data?.datas ?? []}
              ultimaData={datasQuery.data?.ultima}
              selectedDate={effectiveDate}
              onSelectDate={handleMobileSelectReplayDate}
              onSelectForecastDay={handleMobileSelectForecastDay}
              includeToday={includeToday}
              isDatasLoading={datasQuery.isPending}
              fonteFilter={fonteFilter}
              regiaoFilter={regiaoFilter}
              availableRegioes={availableRegioes}
              onChangeFonte={handleChangeFonte}
              onChangeRegiao={handleChangeRegiao}
              onResetFilters={handleResetFilters}
              priceInputText={priceInputText}
              onPriceInputChange={handlePriceInputChange}
              onClearPrice={handleClearPrice}
              onOpenInfo={() => setIsInfoOpen(true)}
              infoButtonRef={infoButtonRef}
              priceInputRef={priceInputRef}
            />

            {apiError && (
              <div className="pointer-events-auto">
                <ApiErrorBanner
                  message={
                    apiError instanceof Error
                      ? apiError.message
                      : 'Erro inesperado ao consultar o servidor.'
                  }
                  onRetry={handleRetry}
                />
              </div>
            )}

            {!isChatOpen && !isEnsinaOpen && (
              <div className="flex flex-col items-end gap-2">
                <div className="pointer-events-auto">
                  <ChatWidget
                    isOpen={false}
                    onToggleOpen={handleToggleChat}
                    focusedPlant={chatFocusedPlant}
                    onClearFocusedPlant={() => setChatFocusedPlant(null)}
                    context={{
                      data_emissao: effectiveDate,
                      horizonte_index: safeHorizon,
                      fonte_filter: fonteFilter,
                      regiao_filter: regiaoFilter,
                      preco_mwh: priceMwh,
                    }}
                    isMobile
                  />
                </div>
                <div className="pointer-events-auto">
                  <FellixEnsinaWidget
                    isOpen={false}
                    onToggleOpen={handleToggleEnsina}
                    isMobile
                  />
                </div>
              </div>
            )}
          </div>

          {/* Floating Play FAB on left above timeline + 7-day no-scroll Timeline Pill above peeking Bottom Sheet */}
          {sheetState === 'peek' && (
            <>
              <div className="fixed left-3 bottom-[168px] z-20">
                <TimelinePlayButton
                  isPlaying={isPlaying}
                  onTogglePlay={handleMobileTogglePlay}
                  prefersReducedMotion={prefersReducedMotion}
                  testId="mobile-play-fab"
                  className="ring-2 ring-white/85 dark:ring-slate-900/80"
                />
              </div>

              <div className="pointer-events-none fixed inset-x-2 bottom-[98px] z-20 flex justify-center">
                <div className="pointer-events-auto w-full max-w-[480px]">
                  <TimelineBar
                    horizonIndex={safeHorizon}
                    onSelectHorizon={handleMobileSelectForecastDay}
                    isPlaying={isPlaying}
                    onTogglePlay={handleMobileTogglePlay}
                    prefersReducedMotion={prefersReducedMotion}
                    dataEmissao={datasQuery.data?.ultima ?? effectiveDate}
                    horizontes={liveHorizontes}
                    compactMobile
                    unselectAll={isReplayDate}
                  />
                </div>
              </div>
            </>
          )}

          {/* Draggable Google-Maps-Style Overlay Bottom Sheet */}
          <BottomSheet
            state={sheetState}
            onStateChange={setSheetState}
            title={
              selectedAtivo
                ? `Detalhes de ${selectedAtivo.ativo.nome}`
                : 'Top Riscos (7d)'
            }
            prefersReducedMotion={prefersReducedMotion}
            peekSummary={mobilePeekSummary}
            overlay
          >
            {selectedAtivo ? (
              <PlantDetail
                key={selectedAtivo.ativo.id_ons}
                selectedIdOns={selectedAtivo.ativo.id_ons}
                selectedDate={effectiveDate}
                debouncedPrice={debouncedPriceMwh}
                priceMwh={priceMwh}
                horizonIndex={safeHorizon}
                onSelectHorizon={handleSelectChartHorizon}
                onClose={handleClosePlant}
                onAskAi={() => handleAskAiForPlant(selectedAtivo.ativo)}
                onFocusPriceInput={() => priceInputRef.current?.focus()}
                fallbackAtivo={selectedAtivo}
                prefersReducedMotion={prefersReducedMotion}
                theme={theme}
                className="border-0 bg-transparent p-0 shadow-none backdrop-blur-none"
              />
            ) : (
              <TopRiscosList
                ativos={filteredAtivos}
                horizonIndex={safeHorizon}
                horizontes={portfolioHorizontes}
                selectedPlantId={selectedPlantId}
                onSelectPlant={handleSelectPlant}
                isLoading={portfolioQuery.isPending}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={handleResetFilters}
                className="border-0 bg-transparent p-0 shadow-none backdrop-blur-none"
              />
            )}

            <AttributionFooter health={healthQuery.data} className="pt-2 px-1" />
          </BottomSheet>

          {/* Mobile Fellix AI Chat Modal */}
          {isChatOpen && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-3 backdrop-blur-xs dark:bg-slate-950/75"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setIsChatOpen(false);
                }
              }}
            >
              <div className="w-full max-w-md">
                <ChatWidget
                  isOpen
                  onToggleOpen={handleToggleChat}
                  onClose={() => setIsChatOpen(false)}
                  focusedPlant={chatFocusedPlant}
                  onClearFocusedPlant={() => setChatFocusedPlant(null)}
                  messages={chatMessages}
                  onMessagesChange={setChatMessages}
                  interactionId={chatInteractionId}
                  onInteractionIdChange={setChatInteractionId}
                  context={{
                    data_emissao: effectiveDate,
                    horizonte_index: safeHorizon,
                    fonte_filter: fonteFilter,
                    regiao_filter: regiaoFilter,
                    preco_mwh: priceMwh,
                  }}
                  isMobile
                />
              </div>
            </div>
          )}

          {/* Mobile Fellix Ensina Video Modal */}
          {isEnsinaOpen && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-3 backdrop-blur-xs dark:bg-slate-950/75"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setIsEnsinaOpen(false);
                }
              }}
            >
              <div className="w-full max-w-md">
                <FellixEnsinaWidget
                  isOpen
                  onToggleOpen={handleToggleEnsina}
                  onClose={() => setIsEnsinaOpen(false)}
                  isMobile
                />
              </div>
            </div>
          )}
        </>
      )}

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
