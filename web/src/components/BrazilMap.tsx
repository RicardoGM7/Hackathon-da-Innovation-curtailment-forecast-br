import { useEffect, useMemo, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibregl from 'maplibre-gl';
import { MapLibreOverlay } from '@deck.gl/maplibre';
import { ColumnLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { PickingInfo } from '@deck.gl/core';
import { Layers, Moon, RotateCcw, Sun } from 'lucide-react';
import type { PortfolioAtivoItem } from '../api/types';
import {
  BRAZIL_INITIAL_VIEW,
  CARTO_VOYAGER_STYLE,
  GOOGLE_MAPS_LIGHT_STYLE,
  PLANT_FLY_TO,
  applyGoogleMapsLightPalette,
  buildColumnFillColor,
  buildDisplayPositions,
  clampHorizonIndex,
  computeColumnElevation,
  computeColumnRadiusMeters,
  computeElevationScale,
  computePortfolioMax7dMwh,
  getHoverTooltipData,
  getMapStyleUrl,
} from '../utils/map';
import type { ThemeMode } from '../utils/theme';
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
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  mobileCleanOverlay?: boolean;
  hideMobileFabs?: boolean;
  isLoading?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}

interface HoverState {
  item: PortfolioAtivoItem;
  x: number;
  y: number;
}

function easeCubicInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function buildThemedColumnColor(
  riscoSevero: number,
  isSelected: boolean,
  hasSelection: boolean,
  theme: ThemeMode,
): [number, number, number, number] {
  if (theme === 'dark') {
    return buildColumnFillColor(riscoSevero, isSelected, hasSelection);
  }
  // Slightly richer saturation on crisp bright Daylight basemap
  let rgb: [number, number, number] = [14, 165, 233]; // sky-500 (low)
  if (riscoSevero >= 0.7) {
    rgb = [239, 68, 68]; // red-500 (high)
  } else if (riscoSevero >= 0.4) {
    rgb = [245, 158, 11]; // amber-500 (medium)
  }
  const alpha = isSelected ? 255 : hasSelection ? 145 : 236;
  return [rgb[0], rgb[1], rgb[2], alpha];
}

export function BrazilMap({
  ativos,
  horizonIndex,
  selectedPlantId,
  onSelectPlant,
  prefersReducedMotion,
  precoMwh,
  theme = 'light',
  onToggleTheme,
  mobileCleanOverlay = false,
  hideMobileFabs = false,
  isLoading = false,
  hasActiveFilters = false,
  onClearFilters,
}: BrazilMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const appliedStyleRef = useRef<string>(getMapStyleUrl(theme));

  const onSelectPlantRef = useRef(onSelectPlant);
  onSelectPlantRef.current = onSelectPlant;

  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;

  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  const mobileCleanOverlayRef = useRef<boolean>(mobileCleanOverlay);
  mobileCleanOverlayRef.current = mobileCleanOverlay;

  const [webglError, setWebglError] = useState<string | null>(null);
  const [basemapOffline, setBasemapOffline] = useState(false);
  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [mapZoom, setMapZoom] = useState<number>(BRAZIL_INITIAL_VIEW.zoom);
  const [is3D, setIs3D] = useState<boolean>(true);
  const [introTowersVisible, setIntroTowersVisible] = useState<boolean>(
    prefersReducedMotion,
  );
  const hasPlayedIntroRef = useRef<boolean>(false);
  const introCancelledRef = useRef<boolean>(false);

  const horizonCount = Math.max(7, ativos[0]?.risco_severo.length ?? 0);
  const safeHorizon = clampHorizonIndex(horizonIndex, horizonCount);

  const displayPositions = useMemo(
    () => buildDisplayPositions(ativos),
    [ativos],
  );

  const selectedAtivo = useMemo(
    () =>
      selectedPlantId
        ? ativos.find((item) => item.ativo.id_ons === selectedPlantId) ?? null
        : null,
    [ativos, selectedPlantId],
  );

  // Dismiss hover tooltip when switching to mobile mode or selecting a plant
  useEffect(() => {
    setHoverState(null);
  }, [mobileCleanOverlay, selectedPlantId]);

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
    const initialStyle = getMapStyleUrl(theme);
    appliedStyleRef.current = initialStyle;

    try {
      const startCinematic = !prefersReducedMotionRef.current;
      map = new maplibregl.Map({
        container,
        style: initialStyle,
        center: startCinematic ? [-46.5, -15.5] : BRAZIL_INITIAL_VIEW.center,
        zoom: startCinematic ? 2.25 : BRAZIL_INITIAL_VIEW.zoom,
        pitch: startCinematic ? 0 : BRAZIL_INITIAL_VIEW.pitch,
        bearing: startCinematic ? -14 : BRAZIL_INITIAL_VIEW.bearing,
        minZoom: 1.8,
        maxZoom: 13,
        maxPitch: 65,
        attributionControl: false,
      });

      const cancelIntro = () => {
        introCancelledRef.current = true;
      };
      map.on('dragstart', cancelIntro);
      map.on('wheel', cancelIntro);
      map.on('touchstart', cancelIntro);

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
        // Fallback smoothly to Carto Voyager if OpenFreeMap fails to load in light mode
        if (
          themeRef.current === 'light' &&
          appliedStyleRef.current === GOOGLE_MAPS_LIGHT_STYLE &&
          map &&
          typeof map.setStyle === 'function'
        ) {
          appliedStyleRef.current = CARTO_VOYAGER_STYLE;
          map.setStyle(CARTO_VOYAGER_STYLE);
          return;
        }
        setBasemapOffline(true);
      });

      map.on('load', () => {
        setBasemapOffline(false);
        if (themeRef.current === 'light') {
          applyGoogleMapsLightPalette(map);
        }
        // Cinematic 3D fly-in from South America overview into tilted 3D Brazil view
        if (
          !hasPlayedIntroRef.current &&
          !introCancelledRef.current &&
          !prefersReducedMotionRef.current &&
          map &&
          typeof map.flyTo === 'function'
        ) {
          hasPlayedIntroRef.current = true;
          const currentMap = map;
          window.setTimeout(() => {
            if (!introCancelledRef.current && mapRef.current === currentMap) {
              currentMap.flyTo({
                center: BRAZIL_INITIAL_VIEW.center,
                zoom: BRAZIL_INITIAL_VIEW.zoom,
                pitch: is3DRef.current ? BRAZIL_INITIAL_VIEW.pitch : 0,
                bearing: is3DRef.current ? BRAZIL_INITIAL_VIEW.bearing : 0,
                duration: 3000,
                curve: 1.35,
                essential: false,
              });
            }
          }, 120);
        }
      });

      map.on('style.load', () => {
        if (themeRef.current === 'light') {
          applyGoogleMapsLightPalette(map);
        }
      });

      map.on('zoom', () => {
        if (map && typeof map.getZoom === 'function') {
          const quantized = Math.round(map.getZoom() * 4) / 4;
          setMapZoom((prev) => (prev === quantized ? prev : quantized));
        }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap Carto Voyager (Daylight Google Maps style) <-> Carto Dark Matter (Black map) on theme switch
  useEffect(() => {
    const map = mapRef.current;
    const nextStyle = getMapStyleUrl(theme);
    if (!map || appliedStyleRef.current === nextStyle) {
      return;
    }
    appliedStyleRef.current = nextStyle;
    if (typeof map.setStyle === 'function') {
      map.setStyle(nextStyle);
    }
  }, [theme]);

  // Trigger 3D towers rising smoothly from the ground once data arrives
  useEffect(() => {
    if (introTowersVisible || ativos.length === 0) {
      return;
    }
    if (prefersReducedMotion) {
      setIntroTowersVisible(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setIntroTowersVisible(true);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [ativos.length, introTowersVisible, prefersReducedMotion]);

  // Update deck.gl layers (sleek 3D towers or crisp 2D Google-Maps-style pins + selection rings)
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) {
      return;
    }

    const maxMwh = computePortfolioMax7dMwh(ativos);
    const hasSelection = Boolean(selectedAtivo);
    const mutableAtivos = [...ativos];
    const selectedData = selectedAtivo ? [selectedAtivo] : [];
    const columnRadius = computeColumnRadiusMeters(mapZoom);
    const elevationScale = computeElevationScale(mapZoom);
    const resolvePos = (d: PortfolioAtivoItem): [number, number] =>
      displayPositions.get(d.ativo.id_ons) ?? [d.ativo.longitude, d.ativo.latitude];

    const handleHover = (info: PickingInfo<PortfolioAtivoItem>) => {
      if (mobileCleanOverlayRef.current) {
        setHoverState(null);
        return;
      }
      if (info.picked && info.object) {
        setHoverState({
          item: info.object,
          x: info.x,
          y: info.y,
        });
      } else {
        setHoverState(null);
      }
    };

    const handleClick = (info: PickingInfo<PortfolioAtivoItem>) => {
      if (info.object) {
        setHoverState(null);
        onSelectPlantRef.current(info.object.ativo.id_ons);
        return true;
      }
      return false;
    };

    const columnTransitions = prefersReducedMotion
      ? undefined
      : {
          getElevation: {
            duration: 950,
            easing: easeCubicInOut,
          },
          getFillColor: {
            duration: 450,
            easing: easeCubicInOut,
          },
        };

    const markerTransitions = prefersReducedMotion
      ? undefined
      : {
          getRadius: {
            duration: 550,
            easing: easeCubicInOut,
          },
          getFillColor: {
            duration: 450,
            easing: easeCubicInOut,
          },
        };

    const primaryLayer = is3D
      ? new ColumnLayer<PortfolioAtivoItem>({
          id: 'plants-columns',
          data: mutableAtivos,
          diskResolution: 18,
          radius: columnRadius,
          radiusUnits: 'meters',
          elevationScale,
          extruded: true,
          filled: true,
          pickable: true,
          autoHighlight: true,
          highlightColor:
            theme === 'dark' ? [34, 211, 238, 120] : [14, 165, 233, 130],
          getPosition: resolvePos,
          getElevation: (d) =>
            introTowersVisible
              ? computeColumnElevation(d.mwh_previsto[safeHorizon] ?? 0, maxMwh)
              : 0,
          getFillColor: (d) =>
            buildThemedColumnColor(
              d.risco_severo[safeHorizon] ?? 0,
              d.ativo.id_ons === selectedPlantId,
              hasSelection,
              theme,
            ),
          transitions: columnTransitions,
          updateTriggers: {
            getPosition: [displayPositions],
            getElevation: [safeHorizon, maxMwh, introTowersVisible],
            getFillColor: [safeHorizon, selectedPlantId, theme],
          },
          onHover: handleHover,
          onClick: handleClick,
        })
      : new ScatterplotLayer<PortfolioAtivoItem>({
          id: 'plants-markers-2d',
          data: mutableAtivos,
          stroked: true,
          filled: true,
          pickable: true,
          autoHighlight: true,
          highlightColor: [14, 165, 233, 135],
          radiusUnits: 'pixels',
          radiusMinPixels: 6,
          radiusMaxPixels: 18,
          lineWidthUnits: 'pixels',
          lineWidthMinPixels: 2,
          getPosition: resolvePos,
          getRadius: (d) => {
            const mwh = d.mwh_previsto[safeHorizon] ?? 0;
            const norm = maxMwh > 0 ? Math.sqrt(Math.max(0, mwh) / maxMwh) : 0;
            const base = 6 + norm * 10;
            return d.ativo.id_ons === selectedPlantId ? base + 3 : base;
          },
          getFillColor: (d) =>
            buildThemedColumnColor(
              d.risco_severo[safeHorizon] ?? 0,
              d.ativo.id_ons === selectedPlantId,
              hasSelection,
              theme,
            ),
          getLineColor:
            theme === 'dark' ? [15, 23, 42, 240] : [255, 255, 255, 255],
          transitions: markerTransitions,
          updateTriggers: {
            getPosition: [displayPositions],
            getRadius: [safeHorizon, maxMwh, selectedPlantId],
            getFillColor: [safeHorizon, selectedPlantId, theme],
            getLineColor: [theme],
          },
          onHover: handleHover,
          onClick: handleClick,
        });

    const outerGlowRing = new ScatterplotLayer<PortfolioAtivoItem>({
      id: 'selected-plant-glow',
      data: selectedData,
      stroked: true,
      filled: true,
      radiusUnits: 'meters',
      radiusMinPixels: 18,
      radiusMaxPixels: 42,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 2,
      getPosition: resolvePos,
      getRadius: Math.round(columnRadius * 2.1),
      getLineColor:
        theme === 'dark' ? [34, 211, 238, 165] : [14, 165, 233, 185],
      getFillColor:
        theme === 'dark' ? [34, 211, 238, 36] : [14, 165, 233, 45],
      pickable: false,
    });

    const innerRing = new ScatterplotLayer<PortfolioAtivoItem>({
      id: 'selected-plant-ring',
      data: selectedData,
      stroked: true,
      filled: true,
      radiusUnits: 'meters',
      radiusMinPixels: 11,
      radiusMaxPixels: 28,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 2.5,
      getPosition: resolvePos,
      getRadius: Math.round(columnRadius * 1.45),
      getLineColor: [255, 255, 255, 245],
      getFillColor:
        theme === 'dark' ? [34, 211, 238, 70] : [14, 165, 233, 60],
      pickable: false,
    });

    overlay.setProps({
      layers: [outerGlowRing, innerRing, primaryLayer],
    });
  }, [ativos, safeHorizon, selectedPlantId, selectedAtivo, mapZoom, displayPositions, is3D, theme, prefersReducedMotion, introTowersVisible]);

  // Smooth flyTo selected plant (respecting 2D/3D mode and reduced motion)
  const selectedIdOns = selectedAtivo?.ativo.id_ons ?? null;
  const selectedLng = selectedAtivo?.ativo.longitude ?? null;
  const selectedLat = selectedAtivo?.ativo.latitude ?? null;
  const is3DRef = useRef(is3D);
  is3DRef.current = is3D;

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
      pitch: is3DRef.current ? PLANT_FLY_TO.pitch : 0,
      bearing: is3DRef.current ? PLANT_FLY_TO.bearing : 0,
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
      pitch: is3D ? BRAZIL_INITIAL_VIEW.pitch : 0,
      bearing: is3D ? BRAZIL_INITIAL_VIEW.bearing : 0,
      duration: reduced ? 0 : 800,
      animate: !reduced,
    });
  };

  const handleToggle3D = () => {
    const next3D = !is3D;
    setIs3D(next3D);
    const map = mapRef.current;
    if (map && typeof map.easeTo === 'function') {
      const reduced = prefersReducedMotionRef.current;
      map.easeTo({
        pitch: next3D ? (selectedAtivo ? PLANT_FLY_TO.pitch : BRAZIL_INITIAL_VIEW.pitch) : 0,
        bearing: next3D ? BRAZIL_INITIAL_VIEW.bearing : 0,
        duration: reduced ? 0 : 500,
      });
    }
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
      className={`map-fullbleed ${
        mobileCleanOverlay ? 'map-mobile-clean' : ''
      } ${
        selectedAtivo ? 'map-has-detail' : ''
      } relative h-full w-full overflow-hidden ${
        mobileCleanOverlay
          ? 'rounded-none border-0'
          : 'rounded-2xl lg:rounded-none border border-slate-900/10 lg:border-0'
      } bg-[#7BD2EC] dark:border-slate-400/15 dark:bg-[#050C1A]`}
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

          {/* Mobile Google-Maps right FAB stack (Theme -> 3D/2D -> Recenter) vs Desktop/Standalone controls */}
          {mobileCleanOverlay ? (
            !hideMobileFabs && (
              <div className="absolute right-3 bottom-[168px] z-10 flex flex-col gap-2 lg:hidden">
                {onToggleTheme && (
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    aria-pressed={theme === 'dark'}
                    aria-label={
                      theme === 'dark'
                        ? 'Ativar modo claro (mapa Daylight)'
                        : 'Ativar modo escuro (mapa preto)'
                    }
                    title={
                      theme === 'dark'
                        ? 'Mudar para modo claro'
                        : 'Mudar para modo escuro'
                    }
                    data-testid="mobile-theme-fab"
                    className="glass-pill inline-flex h-11 w-11 min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-full text-slate-700 transition hover:border-sky-500/50 hover:text-sky-600 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
                  >
                    {theme === 'dark' ? (
                      <Sun className="h-4.5 w-4.5 text-amber-300" aria-hidden="true" />
                    ) : (
                      <Moon className="h-4.5 w-4.5 text-slate-700" aria-hidden="true" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleToggle3D}
                  aria-pressed={is3D}
                  aria-label={is3D ? 'Alternar mapa para visão 2D' : 'Alternar mapa para torres 3D'}
                  title={is3D ? 'Mudar para visão 2D (pinos)' : 'Mudar para visão 3D (torres)'}
                  className="glass-pill inline-flex h-11 w-11 min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-full text-[11px] font-bold tracking-tight text-slate-700 transition hover:border-sky-500/50 hover:text-sky-600 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
                >
                  <Layers className="h-3.5 w-3.5 mb-0.5" aria-hidden="true" />
                  <span>{is3D ? '3D' : '2D'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetView}
                  aria-label="Centralizar mapa no Brasil"
                  title="Centralizar mapa no Brasil"
                  className="glass-pill inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-700 transition hover:border-sky-500/50 hover:text-sky-600 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )
          ) : null}

          {/* Desktop / Standalone 2D/3D + Reset buttons (stacked on the right) */}
          <div
            className={`${
              mobileCleanOverlay ? 'hidden lg:flex' : 'flex'
            } absolute top-[154px] lg:top-[224px] z-10 flex-col gap-2 ${
              selectedAtivo ? 'right-2.5 lg:right-[416px]' : 'right-2.5 lg:right-4'
            }`}
          >
            <button
              type="button"
              onClick={handleToggle3D}
              aria-pressed={is3D}
              aria-label={is3D ? 'Alternar mapa para visão 2D' : 'Alternar mapa para torres 3D'}
              title={is3D ? 'Mudar para visão 2D (pinos)' : 'Mudar para visão 3D (torres)'}
              className="glass-pill inline-flex h-11 w-11 min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl text-[11px] font-bold tracking-tight text-slate-700 transition hover:border-sky-500/50 hover:text-sky-600 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
            >
              <Layers className="h-3.5 w-3.5 mb-0.5" aria-hidden="true" />
              <span>{is3D ? '3D' : '2D'}</span>
            </button>

            <button
              type="button"
              onClick={handleResetView}
              aria-label="Centralizar mapa no Brasil"
              title="Centralizar mapa no Brasil"
              className="glass-pill inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition hover:border-sky-500/50 hover:text-sky-600 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-200"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Non-fatal basemap tile warning */}
          {basemapOffline && (
            <div className="glass-pill pointer-events-none absolute left-16 top-3 z-10 rounded-full px-3 py-1 text-[11px] text-slate-700 dark:text-slate-300">
              Mapa base offline · exibindo camadas {is3D ? '3D' : '2D'}
            </div>
          )}

          {/* Hover Tooltip (desktop only — on mobile, tapping opens the BottomSheet card directly) */}
          {!mobileCleanOverlay && hoverState && tooltip && (
            <div
              role="status"
              style={{ left: `${tooltipLeft}px`, top: `${tooltipTop}px` }}
              className="glass-card animate-fade-in pointer-events-none absolute z-30 w-56 rounded-xl p-2.5 text-xs shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold text-slate-900 dark:text-slate-50 leading-snug line-clamp-2">
                  {tooltip.nome}
                </p>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold text-slate-950"
                  style={{ backgroundColor: tooltip.riskColor }}
                >
                  {tooltip.riskPct}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {tooltip.fonte} · {tooltip.estado} ({tooltip.subsistema})
              </p>
              <div className="mt-2 flex items-center justify-between border-t border-slate-900/10 dark:border-slate-400/15 pt-1.5 text-[11px]">
                <span className="text-slate-600 dark:text-slate-300">Corte previsto</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {tooltip.mwhLabel}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">Impacto (est.)</span>
                <span
                  className={
                    tooltip.hasPrice
                      ? 'font-semibold text-sky-700 dark:text-cyan-300'
                      : 'text-amber-600 dark:text-amber-300'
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
        <div className="pointer-events-none absolute inset-0 z-10 hidden lg:flex items-center justify-center">
          <EmptyFilterState
            hasActiveFilters={hasActiveFilters}
            onClearFilters={onClearFilters ?? (() => undefined)}
          />
        </div>
      )}
    </div>
  );
}
