import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  fetchDatas,
  fetchHealth,
  fetchPortfolio,
  fetchPrevisao,
} from './client';
import type { PortfolioParams, PrevisaoParams } from './types';

export const queryKeys = {
  health: ['health'] as const,
  datas: ['datas'] as const,
  portfolio: (params: PortfolioParams) => ['portfolio', params] as const,
  previsao: (idOns: string | null, params: PrevisaoParams) =>
    ['previsao', idOns, params] as const,
};

export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 60_000,
    retry: 2,
  });
}

export function useDatas() {
  return useQuery({
    queryKey: queryKeys.datas,
    queryFn: ({ signal }) => fetchDatas(signal),
    staleTime: 5 * 60_000,
    retry: 2,
  });
}

export function usePortfolio(
  params: PortfolioParams = {},
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.portfolio(params),
    queryFn: ({ signal }) => fetchPortfolio(params, signal),
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function usePrevisao(
  idOns: string | null,
  params: PrevisaoParams = {},
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: queryKeys.previsao(idOns, params),
    queryFn: ({ signal }) => fetchPrevisao(idOns!, params, signal),
    enabled: Boolean(idOns) && (options?.enabled ?? true),
    staleTime: 30_000,
  });
}
