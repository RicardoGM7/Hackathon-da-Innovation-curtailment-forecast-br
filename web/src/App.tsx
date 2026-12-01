import { useEffect, useMemo, useRef, useState } from 'react';
import { useDatas, useHealth, usePortfolio } from './api/hooks';
import {
  computeHorizonKpis,
  filterPortfolioAtivos,
  getAvailableRegioes,
  normalizeFonte,
  normalizeSubsistema,
  type FonteFilter,
  type RegiaoFilter,
} from './utils/filters';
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
import { PlantDetail } from './components/PlantDetail';
import { ApiErrorBanner, ControlsSkeleton } from './components/StatusStates';
import { TIMELINE_INTERVAL_MS, TimelineBar } from './components/TimelineBar';
import { TopRiscosList } from './components/TopRiscosList';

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

      {/* Main Responsive Workspace: Mobile/Tablet vertical flow, Desktop (>=1024) 2 or 3 columns */}
      <div
        className={`flex-1 min-h-0 flex flex-col gap-2.5 lg:grid lg:gap-3 ${
          selectedAtivo
            ? 'lg:grid-cols-[310px_minmax(0,1fr)_350px] xl:grid-cols-[370px_minmax(0,1fr)_420px]'
            : 'lg:grid-cols-[390px_minmax(0,1fr)] xl:grid-cols-[410px_minmax(0,1fr)]'
        }`}
      >
        {/* Controls + Desktop Top Riscos Sidebar */}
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
              onChangeFonte={handleChangeFonte}
              onChangeRegiao={handleChangeRegiao}
              onResetFilters={handleResetFilters}
              kpis={horizonKpis}
              horizonIndex={safeHorizon}
              priceMwh={priceMwh}
              isPortfolioLoading={portfolioQuery.isPending}
              onFocusPriceInput={() => priceInputRef.current?.focus()}
            />
          )}

          <TopRiscosList
            ativos={filteredAtivos}
            horizonIndex={safeHorizon}
            selectedPlantId={selectedPlantId}
            onSelectPlant={handleSelectPlant}
            isLoading={portfolioQuery.isPending}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={handleResetFilters}
            className="hidden lg:flex lg:flex-1 lg:min-h-0"
          />

          <AttributionFooter
            health={healthQuery.data}
            className="hidden lg:block px-1"
          />
        </aside>

        {/* Map 2.5D Stage + Floating Timeline */}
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

        {/* Plant Detail Panel (3rd column on Desktop, stacked below map on Mobile/Tablet) */}
        {selectedAtivo && (
          <PlantDetail
            key={selectedAtivo.ativo.id_ons}
            selectedIdOns={selectedAtivo.ativo.id_ons}
            selectedDate={effectiveDate}
            debouncedPrice={debouncedPriceMwh}
            priceMwh={priceMwh}
            horizonIndex={safeHorizon}
            onClose={() => setSelectedPlantId(null)}
            onFocusPriceInput={() => priceInputRef.current?.focus()}
            fallbackAtivo={selectedAtivo}
            prefersReducedMotion={prefersReducedMotion}
            className="lg:min-h-0 lg:overflow-y-auto"
          />
        )}

        {/* Mobile/Tablet Bottom List + Attribution Footer */}
        <div className="lg:hidden space-y-2.5">
          {!selectedAtivo && (
            <TopRiscosList
              ativos={filteredAtivos}
              horizonIndex={safeHorizon}
              selectedPlantId={selectedPlantId}
              onSelectPlant={handleSelectPlant}
              isLoading={portfolioQuery.isPending}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={handleResetFilters}
              className="max-h-[420px]"
            />
          )}
          <AttributionFooter health={healthQuery.data} className="px-1" />
        </div>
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
