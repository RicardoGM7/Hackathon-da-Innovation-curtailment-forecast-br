import { useEffect, useMemo, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibregl from 'maplibre-gl';
import { MapLibreOverlay } from '@deck.gl/maplibre';
import { ColumnLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { PickingInfo } from '@deck.gl/core';
import { RotateCcw } from 'lucide-react';
import type { PortfolioAtivoItem } from '../api/types';
import {
  BRAZIL_INITIAL_VIEW,
  CARTO_DARK_MATTER_STYLE,
  PLANT_FLY_TO,
  buildColumnFillColor,
  clampHorizonIndex,
  computeColumnElevation,
  computeMaxHorizonMwh,
  getHoverTooltipData,
} from '../utils/map';
import {
  EmptyFilterState,
  MapLoadingOverlay,
  WebGlFallbackState,
} from './StatusStates';

export interface BrazilMapProps {
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
  prefersReducedMotion: boolean;
  precoMwh: number | null;
  isLoading?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}

interface HoverState {
  item: PortfolioAtivoItem;
  x: number;
  y: number;
}

export function BrazilMap({
  ativos,
  horizonIndex,
  selectedPlantId,
  onSelectPlant,
  prefersReducedMotion,
  precoMwh,
  isLoading = false,
  hasActiveFilters = false,
  onClearFilters,
}: BrazilMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);

  const onSelectPlantRef = useRef(onSelectPlant);
  onSelectPlantRef.current = onSelectPlant;

  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;

  const [webglError, setWebglError] = useState<string | null>(null);
  const [basemapOffline, setBasemapOffline] = useState(false);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);

  const safeHorizon = clampHorizonIndex(horizonIndex);

  const selectedAtivo = useMemo(
    () =>
      selectedPlantId
        ? ativos.find((item) => item.ativo.id_ons === selectedPlantId) ?? null
        : null,
    [ativos, selectedPlantId],
  );

  // Clear or refresh hover tooltip whenever the visible plant list changes
  useEffect(() => {
    setHoverState((prev) => {
      if (!prev) {
        return null;
      }
      const nextItem = ativos.find(
        (item) => item.ativo.id_ons === prev.item.ativo.id_ons,
      );
      if (!nextItem) {
        return null;
      }
      return nextItem === prev.item ? prev : { ...prev, item: nextItem };
    });
  }, [ativos]);

  // Initialize MapLibre GL + deck.gl MapLibreOverlay (StrictMode-safe)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let map: maplibregl.Map | null = null;
    let overlay: MapLibreOverlay | null = null;
    let resizeObserver: ResizeObserver | null = null;

    try {
      map = new maplibregl.Map({
        container,
        style: CARTO_DARK_MATTER_STYLE,
        center: BRAZIL_INITIAL_VIEW.center,
        zoom: BRAZIL_INITIAL_VIEW.zoom,
        pitch: BRAZIL_INITIAL_VIEW.pitch,
        bearing: BRAZIL_INITIAL_VIEW.bearing,
        minZoom: 2.5,
        maxZoom: 13,
        maxPitch: 65,
        attributionControl: false,
      });

      map.addControl(
        new maplibregl.NavigationControl({
          showCompass: true,
          visualizePitch: true,
        }),
        'top-right',
      );

      overlay = new MapLibreOverlay({
        interleaved: false,
        layers: [],
      });
      map.addControl(overlay);

      map.on('webglcontextlost', () => {
        setWebglError('Contexto WebGL perdido pelo navegador.');
      });

      map.on('error', (event) => {
        const message =
          event?.error instanceof Error ? event.error.message : '';
        if (message.toLowerCase().includes('webgl')) {
          setWebglError(message);
          return;
        }
        setBasemapOffline(true);
      });

      map.on('load', () => {
        setBasemapOffline(false);
      });

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map?.resize();
        });
        resizeObserver.observe(container);
      }

      mapRef.current = map;
      overlayRef.current = overlay;
      setWebglError(null);
    } catch (error) {
      setWebglError(
        error instanceof Error
          ? error.message
          : 'Falha ao inicializar contexto WebGL.',
      );
      if (overlay) {
        try {
          overlay.finalize();
        } catch {
          // ignore
        }
      }
      if (map) {
        try {
          map.remove();
        } catch {
          // ignore
        }
      }
      return;
    }

    return () => {
      resizeObserver?.disconnect();
      if (overlay) {
        try {
          if (map && map.hasControl(overlay)) {
            map.removeControl(overlay);
          }
          overlay.finalize();
        } catch {
          // ignore StrictMode double-unmount cleanup edge cases
        }
      }
      if (map) {
        try {
          map.remove();
        } catch {
          // ignore
        }
      }
      overlayRef.current = null;
      mapRef.current = null;
    };
  }, []);

  // Update deck.gl 2.5D ColumnLayer + selection ring ScatterplotLayer
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) {
      return;
    }

    const maxMwh = computeMaxHorizonMwh(ativos, safeHorizon);
    const hasSelection = Boolean(selectedAtivo);
    const mutableAtivos = [...ativos];
    const selectedData = selectedAtivo ? [selectedAtivo] : [];

    const columnsLayer = new ColumnLayer<PortfolioAtivoItem>({
      id: 'plants-columns',
      data: mutableAtivos,
      diskResolution: 12,
      radius: 26000,
      radiusUnits: 'meters',
      extruded: true,
      filled: true,
      pickable: true,
      autoHighlight: true,
      highlightColor: [34, 211, 238, 120],
      getPosition: (d) => [d.ativo.longitude, d.ativo.latitude],
      getElevation: (d) =>
        computeColumnElevation(d.mwh_previsto[safeHorizon] ?? 0, maxMwh),
      getFillColor: (d) =>
        buildColumnFillColor(
          d.risco_severo[safeHorizon] ?? 0,
          d.ativo.id_ons === selectedPlantId,
          hasSelection,
        ),
      updateTriggers: {
        getElevation: [safeHorizon, maxMwh],
        getFillColor: [safeHorizon, selectedPlantId],
      },
      onHover: (info: PickingInfo<PortfolioAtivoItem>) => {
        if (info.picked && info.object) {
          setHoverState({
            item: info.object,
            x: info.x,
            y: info.y,
          });
        } else {
          setHoverState(null);
        }
      },
      onClick: (info: PickingInfo<PortfolioAtivoItem>) => {
        if (info.object) {
          onSelectPlantRef.current(info.object.ativo.id_ons);
          return true;
        }
        return false;
      },
    });

    const outerGlowRing = new ScatterplotLayer<PortfolioAtivoItem>({
      id: 'selected-plant-glow',
      data: selectedData,
      stroked: true,
      filled: true,
      radiusUnits: 'meters',
      radiusMinPixels: 22,
      radiusMaxPixels: 52,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 2,
      getPosition: (d) => [d.ativo.longitude, d.ativo.latitude],
      getRadius: 48000,
      getLineColor: [34, 211, 238, 150],
      getFillColor: [34, 211, 238, 36],
      pickable: false,
    });

    const innerRing = new ScatterplotLayer<PortfolioAtivoItem>({
      id: 'selected-plant-ring',
      data: selectedData,
      stroked: true,
      filled: true,
      radiusUnits: 'meters',
      radiusMinPixels: 14,
      radiusMaxPixels: 34,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 2.5,
      getPosition: (d) => [d.ativo.longitude, d.ativo.latitude],
      getRadius: 34000,
      getLineColor: [255, 255, 255, 235],
      getFillColor: [34, 211, 238, 70],
      pickable: false,
    });

    overlay.setProps({
      layers: [outerGlowRing, innerRing, columnsLayer],
    });
  }, [ativos, safeHorizon, selectedPlantId, selectedAtivo]);

  // Smooth flyTo selected plant with ~52° pitch (respecting reduced motion)
  const selectedIdOns = selectedAtivo?.ativo.id_ons ?? null;
  const selectedLng = selectedAtivo?.ativo.longitude ?? null;
  const selectedLat = selectedAtivo?.ativo.latitude ?? null;

  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      selectedIdOns === null ||
      selectedLng === null ||
      selectedLat === null ||
      !Number.isFinite(selectedLng) ||
      !Number.isFinite(selectedLat)
    ) {
      return;
    }

    const reduced = prefersReducedMotionRef.current;
    map.flyTo({
      center: [selectedLng, selectedLat],
      zoom: PLANT_FLY_TO.zoom,
      pitch: PLANT_FLY_TO.pitch,
      bearing: PLANT_FLY_TO.bearing,
      duration: reduced ? 0 : PLANT_FLY_TO.duration,
      animate: !reduced,
    });
  }, [selectedIdOns, selectedLng, selectedLat]);

  const handleResetView = () => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const reduced = prefersReducedMotionRef.current;
    map.flyTo({
      center: BRAZIL_INITIAL_VIEW.center,
      zoom: BRAZIL_INITIAL_VIEW.zoom,
      pitch: BRAZIL_INITIAL_VIEW.pitch,
      bearing: BRAZIL_INITIAL_VIEW.bearing,
      duration: reduced ? 0 : 800,
      animate: !reduced,
    });
  };

  const tooltip = useMemo(() => {
    if (!hoverState) {
      return null;
    }
    return getHoverTooltipData(hoverState.item, safeHorizon, precoMwh);
  }, [hoverState, safeHorizon, precoMwh]);

  const containerWidth = containerRef.current?.clientWidth ?? 360;
  const containerHeight = containerRef.current?.clientHeight ?? 480;
  const tooltipLeft = hoverState
    ? Math.min(Math.max(12, hoverState.x + 14), Math.max(12, containerWidth - 248))
    : 12;
  const tooltipTop = hoverState
    ? Math.min(Math.max(12, hoverState.y - 16), Math.max(12, containerHeight - 135))
    : 12;

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-2xl border border-slate-400/15 bg-[#050C1A]"
      data-testid="brazil-map-container"
    >
      {webglError ? (
        <WebGlFallbackState
          reason={webglError}
          ativos={ativos}
          horizonIndex={safeHorizon}
          selectedPlantId={selectedPlantId}
          onSelectPlant={onSelectPlant}
        />
      ) : (
        <>
          <div
            ref={containerRef}
            aria-label="Mapa 2.5D do Brasil com previsão de curtailment por usina"
            className="h-full w-full"
          />

          {/* Reset Brazil camera button (positioned cleanly below NavigationControl) */}
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Centralizar mapa no Brasil"
            title="Centralizar mapa no Brasil"
            className="glass-pill absolute right-2.5 top-[160px] z-10 inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-200 shadow-lg transition hover:border-cyan-400/50 hover:text-cyan-200"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>

          {/* Non-fatal basemap tile warning */}
          {basemapOffline && (
            <div className="pointer-events-none absolute left-3 top-3 z-10 rounded-full border border-slate-400/25 bg-slate-950/80 px-3 py-1 text-[11px] text-slate-300">
              Mapa base offline · exibindo camadas 3D
            </div>
          )}

          {/* Hover Tooltip */}
          {hoverState && tooltip && (
            <div
              role="status"
              style={{ left: `${tooltipLeft}px`, top: `${tooltipTop}px` }}
              className="glass-card pointer-events-none absolute z-20 w-56 rounded-xl p-2.5 text-xs shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold text-slate-50 leading-snug line-clamp-2">
                  {tooltip.nome}
                </p>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold text-slate-950"
                  style={{ backgroundColor: tooltip.riskColor }}
                >
                  {tooltip.riskPct}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {tooltip.fonte} · {tooltip.estado} ({tooltip.subsistema})
              </p>
              <div className="mt-2 flex items-center justify-between border-t border-slate-400/15 pt-1.5 text-[11px]">
                <span className="text-slate-300">Corte previsto</span>
                <span className="font-semibold text-slate-100">
                  {tooltip.mwhLabel}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Impacto (est.)</span>
                <span
                  className={
                    tooltip.hasPrice
                      ? 'font-semibold text-cyan-300'
                      : 'text-amber-300'
                  }
                >
                  {tooltip.lossLabel}
                </span>
              </div>
            </div>
          )}
        </>
      )}

      {isLoading && <MapLoadingOverlay />}

      {!isLoading && ativos.length === 0 && !webglError && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <EmptyFilterState
            hasActiveFilters={hasActiveFilters}
            onClearFilters={onClearFilters ?? (() => undefined)}
          />
        </div>
      )}
    </div>
  );
}
