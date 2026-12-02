import type { PortfolioAtivoItem } from '../api/types';
import { getRiskColor, getRiskRgb } from '../constants/colors';
import {
  computeEstimatedLossReais,
  formatCompactBrl,
  formatMwh,
  formatPercent,
} from './format';
import type { ThemeMode } from './theme';

export const GOOGLE_MAPS_LIGHT_STYLE =
  'https://tiles.openfreemap.org/styles/liberty';

export const CARTO_VOYAGER_STYLE =
  'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';

export const CARTO_DARK_MATTER_STYLE =
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

export function getMapStyleUrl(theme: ThemeMode): string {
  return theme === 'dark' ? CARTO_DARK_MATTER_STYLE : GOOGLE_MAPS_LIGHT_STYLE;
}

interface StyleableMap {
  getLayer?: (id: string) => unknown;
  getStyle?: () => { layers?: Array<{ id: string; type?: string }> } | undefined;
  setPaintProperty?: (layerId: string, name: string, value: unknown) => void;
  setLayoutProperty?: (layerId: string, name: string, value: unknown) => void;
}

/**
 * Restyles OpenFreeMap Liberty (primary, with natural physical relief) or Carto Voyager
 * (fallback) on load to closely match Google Maps' turquoise-aqua ocean, soft mint-green
 * vegetation & relief, clean country/state borders, and Portuguese place labels (`name:pt`).
 */
export function applyGoogleMapsLightPalette(map: StyleableMap | null | undefined): void {
  if (
    !map ||
    typeof map.getLayer !== 'function' ||
    typeof map.setPaintProperty !== 'function'
  ) {
    return;
  }

  const paint = (layerId: string, prop: string, value: unknown) => {
    try {
      if (map.getLayer?.(layerId)) {
        map.setPaintProperty?.(layerId, prop, value);
      }
    } catch {
      // Ignore individual layer mismatches across style revisions
    }
  };

  // Land base + natural shaded relief (OpenFreeMap Liberty)
  paint('background', 'background-color', '#E6F3EA');
  paint('natural_earth', 'raster-opacity', [
    'interpolate',
    ['exponential', 1.5],
    ['zoom'],
    0,
    0.85,
    6,
    0.35,
  ]);
  paint('natural_earth', 'raster-saturation', 0.25);
  paint('natural_earth', 'raster-hue-rotate', 10);
  paint('natural_earth', 'raster-brightness-min', 0.12);

  // Vegetation & parks in soft mint-green (OpenFreeMap Liberty + Carto Voyager fallback)
  paint('landcover_wood', 'fill-color', '#B6E5C6');
  paint('landcover_wood', 'fill-opacity', 0.72);
  paint('landcover_grass', 'fill-color', '#CCEED7');
  paint('landcover_grass', 'fill-opacity', 0.65);
  paint('park', 'fill-color', '#BFE9CE');
  paint('park', 'fill-opacity', 0.75);
  paint('park_outline', 'line-color', '#94D4AE');
  paint('landcover_sand', 'fill-color', '#F2EFE4');
  paint('landuse_residential', 'fill-color', '#F3F4F2');
  paint('landuse', 'fill-color', '#E8F4EB');
  paint('park_nature_reserve', 'fill-color', '#B7E5C6');
  paint('park_national_park', 'fill-color', '#ADE0BF');
  paint('landcover', 'fill-color', '#BEE8CC');

  // Google Maps turquoise-aqua ocean & waterways
  paint('water', 'fill-color', '#7BD2EC');
  paint('water_shadow', 'fill-color', '#6CC7E3');
  paint('waterway', 'line-color', '#7BD2EC');
  paint('waterway_river', 'line-color', '#7BD2EC');
  paint('waterway_other', 'line-color', '#86D6EE');
  paint('waterway_tunnel', 'line-color', '#9ADDF0');

  // Crisp country & Brazilian state borders
  paint('boundary_2', 'line-color', '#64748B');
  paint('boundary_2', 'line-opacity', 0.85);
  paint('boundary_3', 'line-color', '#7A8D84');
  paint('boundary_country_inner', 'line-color', '#64748B');
  paint('boundary_country_outline', 'line-color', '#94A3B8');
  paint('boundary_state', 'line-color', '#7A9086');

  // Switch place & water labels to Portuguese (`name:pt`) with crisp white halo
  if (typeof map.setLayoutProperty === 'function' && typeof map.getStyle === 'function') {
    const ptNameExpr = [
      'coalesce',
      ['get', 'name:pt'],
      ['get', 'name:latin'],
      ['get', 'name'],
    ];
    const layers = map.getStyle()?.layers ?? [];
    for (const layer of layers) {
      if (
        layer.type === 'symbol' &&
        (layer.id.startsWith('label_') ||
          layer.id.startsWith('water_name_') ||
          layer.id.startsWith('place_') ||
          layer.id.startsWith('watername_'))
      ) {
        try {
          map.setLayoutProperty(layer.id, 'text-field', ptNameExpr);
          if (layer.id.startsWith('label_state') || layer.id.startsWith('place_state')) {
            map.setPaintProperty(layer.id, 'text-color', '#374151');
            map.setPaintProperty(layer.id, 'text-halo-color', 'rgba(255,255,255,0.92)');
            map.setPaintProperty(layer.id, 'text-halo-width', 1.4);
          } else if (
            layer.id.startsWith('label_country') ||
            layer.id.startsWith('label_city') ||
            layer.id.startsWith('place_country') ||
            layer.id.startsWith('place_city') ||
            layer.id.startsWith('place_capital')
          ) {
            map.setPaintProperty(layer.id, 'text-color', '#1F2937');
            map.setPaintProperty(layer.id, 'text-halo-color', 'rgba(255,255,255,0.95)');
            map.setPaintProperty(layer.id, 'text-halo-width', 1.5);
          }
        } catch {
          // Ignore non-text symbol layers
        }
      }
    }
  }
}

export const BRAZIL_INITIAL_VIEW = {
  center: [-51.5, -14.5] as [number, number],
  zoom: 3.7,
  pitch: 42,
  bearing: -8,
} as const;

export const PLANT_FLY_TO = {
  zoom: 7.4,
  pitch: 52,
  bearing: -12,
  duration: 900,
} as const;

export const MAX_COLUMN_ELEVATION_METERS = 420_000;
export const MIN_POSITIVE_COLUMN_ELEVATION_METERS = 14_000;
export const TIMELINE_HORIZON_COUNT = 7;

/**
 * Computes a zoom-responsive column radius in meters so towers stay visible at
 * country scale (~16 km radius at zoom 3.7) and shrink cleanly when zooming in
 * (~2.8 km at zoom 7.4, down to 600 m at close park scale) without giant overlaps.
 */
export function computeColumnRadiusMeters(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) ? zoom : BRAZIL_INITIAL_VIEW.zoom;
  const scaled = 16_000 * Math.pow(2, -(safeZoom - BRAZIL_INITIAL_VIEW.zoom) * 0.68);
  return Math.round(Math.min(18_000, Math.max(600, scaled)));
}

/**
 * Scales 3D column height smoothly with zoom so towers remain well-proportioned
 * and stay within the viewport when flying into regional clusters.
 */
export function computeElevationScale(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) ? zoom : BRAZIL_INITIAL_VIEW.zoom;
  const scaled = Math.pow(2, -(safeZoom - BRAZIL_INITIAL_VIEW.zoom) * 0.55);
  return Number(Math.min(1, Math.max(0.08, scaled)).toFixed(3));
}

/**
 * Returns deterministic display positions `[longitude, latitude]` per `id_ons`.
 * Preserves exact coordinates for well-separated assets and applies a subtle radial
 * micro-offset (~900 m) only when two or more assets fall within ~500 m of each other,
 * preventing WebGL z-fighting while keeping every complex individually clickable.
 */
export function buildDisplayPositions(
  ativos: readonly PortfolioAtivoItem[],
): Map<string, [number, number]> {
  const result = new Map<string, [number, number]>();
  const buckets = new Map<string, PortfolioAtivoItem[]>();

  // ~0.005 deg grid (~550 m) groups only virtually coincident coordinates
  for (const item of ativos) {
    const lat = item.ativo.latitude;
    const lon = item.ativo.longitude;
    const key = `${Math.round(lat / 0.005)}:${Math.round(lon / 0.005)}`;
    const group = buckets.get(key);
    if (group) {
      group.push(item);
    } else {
      buckets.set(key, [item]);
    }
  }

  for (const group of buckets.values()) {
    if (group.length === 1) {
      const only = group[0];
      result.set(only.ativo.id_ons, [only.ativo.longitude, only.ativo.latitude]);
      continue;
    }

    const sorted = [...group].sort((a, b) =>
      a.ativo.id_ons.localeCompare(b.ativo.id_ons),
    );
    const n = sorted.length;
    // Gentle ~0.009 deg (~1 km) ring around shared centroid
    const ringDeg = Math.min(0.025, 0.009 + Math.max(0, n - 2) * 0.0018);
    sorted.forEach((item, idx) => {
      const angle = (2 * Math.PI * idx) / n;
      const latRad = (item.ativo.latitude * Math.PI) / 180;
      const cosLat = Math.max(0.2, Math.cos(latRad));
      const dLat = ringDeg * Math.sin(angle);
      const dLon = (ringDeg * Math.cos(angle)) / cosLat;
      result.set(item.ativo.id_ons, [
        item.ativo.longitude + dLon,
        item.ativo.latitude + dLat,
      ]);
    });
  }

  return result;
}

export interface HoverTooltipData {
  idOns: string;
  nome: string;
  fonte: string;
  estado: string;
  subsistema: string;
  risco: number;
  riskPct: string;
  riskColor: string;
  mwhLabel: string;
  lossLabel: string;
  hasPrice: boolean;
  alerta: boolean;
}

export function formatHorizonLabel(horizonte: number): string {
  return horizonte === 0 ? 'Hoje' : `D+${horizonte}`;
}

export function clampHorizonIndex(
  horizonIndex: number,
  count: number = TIMELINE_HORIZON_COUNT,
): number {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.trunc(count) : TIMELINE_HORIZON_COUNT;
  if (!Number.isFinite(horizonIndex)) {
    return 0;
  }
  return Math.min(safeCount - 1, Math.max(0, Math.trunc(horizonIndex)));
}

export function nextHorizonIndex(
  current: number,
  count: number = TIMELINE_HORIZON_COUNT,
): number {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.trunc(count) : TIMELINE_HORIZON_COUNT;
  return (clampHorizonIndex(current, safeCount) + 1) % safeCount;
}

export function computeMaxHorizonMwh(
  ativos: readonly PortfolioAtivoItem[],
  horizonIndex: number,
): number {
  const count = Math.max(TIMELINE_HORIZON_COUNT, ativos[0]?.mwh_previsto.length ?? 0);
  const h = clampHorizonIndex(horizonIndex, count);
  let max = 0;
  for (const item of ativos) {
    const val = item.mwh_previsto[h];
    if (typeof val === 'number' && Number.isFinite(val) && val > max) {
      max = val;
    }
  }
  return max;
}

/**
 * Computes the maximum predicted MWh across all 7 horizons (D+1..D+7) so that
 * animated timeline playback preserves consistent vertical scale from day to day.
 */
export function computePortfolioMax7dMwh(
  ativos: readonly PortfolioAtivoItem[],
): number {
  let max = 0;
  for (const item of ativos) {
    for (const val of item.mwh_previsto) {
      if (typeof val === 'number' && Number.isFinite(val) && val > max) {
        max = val;
      }
    }
  }
  return max;
}

export function computeColumnElevation(mwh: number, maxMwh: number): number {
  if (!Number.isFinite(mwh) || mwh <= 0 || !Number.isFinite(maxMwh) || maxMwh <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, mwh / maxMwh));
  return Math.max(
    MIN_POSITIVE_COLUMN_ELEVATION_METERS,
    ratio * MAX_COLUMN_ELEVATION_METERS,
  );
}

export function buildColumnFillColor(
  riscoSevero: number,
  isSelected: boolean,
  hasSelection: boolean,
): [number, number, number, number] {
  const [r, g, b] = getRiskRgb(riscoSevero);
  if (isSelected) {
    return [r, g, b, 255];
  }
  if (hasSelection) {
    return [r, g, b, 135];
  }
  return [r, g, b, 228];
}

export function getHoverTooltipData(
  item: PortfolioAtivoItem,
  horizonIndex: number,
  precoMwh: number | null,
): HoverTooltipData {
  const count = Math.max(TIMELINE_HORIZON_COUNT, item.risco_severo.length);
  const h = clampHorizonIndex(horizonIndex, count);
  const rawRisk = item.risco_severo[h];
  const risco = typeof rawRisk === 'number' && Number.isFinite(rawRisk) ? rawRisk : 0;
  const rawMwh = item.mwh_previsto[h];
  const mwh = typeof rawMwh === 'number' && Number.isFinite(rawMwh) ? rawMwh : 0;
  const hasPrice =
    typeof precoMwh === 'number' && Number.isFinite(precoMwh) && precoMwh > 0;
  const loss = computeEstimatedLossReais(mwh, hasPrice ? precoMwh : null);

  return {
    idOns: item.ativo.id_ons,
    nome: item.ativo.nome,
    fonte: item.ativo.fonte,
    estado: item.ativo.estado,
    subsistema: item.ativo.subsistema,
    risco,
    riskPct: formatPercent(risco),
    riskColor: getRiskColor(risco),
    mwhLabel: formatMwh(mwh),
    lossLabel: formatCompactBrl(loss),
    hasPrice,
    alerta: item.alerta[h] === true,
  };
}
