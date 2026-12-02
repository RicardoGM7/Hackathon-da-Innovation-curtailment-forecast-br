import { describe, expect, it } from 'vitest';
import type { PortfolioAtivoItem } from '../../api/types';
import {
  BRAZIL_INITIAL_VIEW,
  CARTO_DARK_MATTER_STYLE,
  GOOGLE_MAPS_LIGHT_STYLE,
  buildDisplayPositions,
  computeColumnRadiusMeters,
  computeElevationScale,
  getMapStyleUrl,
} from '../map';

function makeItem(id_ons: string, latitude: number, longitude: number): PortfolioAtivoItem {
  return {
    ativo: {
      id_ons,
      nome: id_ons,
      fonte: 'Eólica',
      estado: 'RN',
      subsistema: 'NE',
      latitude,
      longitude,
      potencia_mw: 100,
    },
    risco_severo: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
    mwh_previsto: [100, 100, 100, 100, 100, 100, 100],
    alerta: [false, false, false, false, false, false, false],
  };
}

describe('utils/map.ts — zoom-adaptive radius, elevation scale, and micro-separation', () => {
  it('shrinks column radius and elevation scale monotonically as zoom increases', () => {
    const rCountry = computeColumnRadiusMeters(BRAZIL_INITIAL_VIEW.zoom);
    const rRegional = computeColumnRadiusMeters(6.0);
    const rDetail = computeColumnRadiusMeters(7.4);
    const rClose = computeColumnRadiusMeters(11.0);

    expect(rCountry).toBe(16_000);
    expect(rRegional).toBeLessThan(rCountry);
    expect(rDetail).toBeLessThan(rRegional);
    expect(rDetail).toBeLessThan(3_500);
    expect(rClose).toBeGreaterThanOrEqual(600);

    const eCountry = computeElevationScale(BRAZIL_INITIAL_VIEW.zoom);
    const eDetail = computeElevationScale(7.4);
    expect(eCountry).toBe(1);
    expect(eDetail).toBeLessThan(0.35);
    expect(eDetail).toBeGreaterThan(0.15);
  });

  it('preserves exact coordinates for separated complexes and offsets nearly coincident pairs', () => {
    const separated = makeItem('CJU_SEP', -5.15, -35.78);
    const pairA = makeItem('CJU_RNABR', -4.9501, -37.1201);
    const pairB = makeItem('CJU_RNFLO', -4.9502, -37.1202);

    const pos = buildDisplayPositions([separated, pairA, pairB]);
    expect(pos.get('CJU_SEP')).toEqual([-35.78, -5.15]);

    const pA = pos.get('CJU_RNABR')!;
    const pB = pos.get('CJU_RNFLO')!;
    const distDeg = Math.hypot(pA[0] - pB[0], pA[1] - pB[1]);
    expect(distDeg).toBeGreaterThan(0.01);
  });

  it('selects Google Maps light style for light mode and Dark Matter black map for dark mode', () => {
    expect(getMapStyleUrl('light')).toBe(GOOGLE_MAPS_LIGHT_STYLE);
    expect(getMapStyleUrl('dark')).toBe(CARTO_DARK_MATTER_STYLE);
  });
});
