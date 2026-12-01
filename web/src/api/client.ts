import type {
  DatasResponse,
  HealthResponse,
  PortfolioParams,
  PortfolioResponse,
  PrevisaoParams,
  PrevisaoResponse,
} from './types';

const rawApiUrl =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
    ? String(import.meta.env.VITE_API_URL)
    : 'http://localhost:8000';

export const API_BASE_URL = rawApiUrl.replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly detail?: unknown;

  constructor(
    message: string,
    status: number,
    statusText: string,
    detail?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.statusText = statusText;
    this.detail = detail;
  }
}

export type QueryParamValue = string | number | boolean | null | undefined;

export function buildQueryString(
  params: Record<string, QueryParamValue>,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      continue;
    }
    if (key === 'preco_mwh') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        continue;
      }
    }
    search.set(key, String(value));
  }

  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    signal,
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    let detail: unknown;
    let message = response.statusText || `Erro HTTP ${response.status}`;

    try {
      const body = (await response.json()) as {
        detail?: unknown;
        message?: unknown;
      };
      detail = body?.detail ?? body;
      if (typeof body?.detail === 'string' && body.detail.trim()) {
        message = body.detail;
      } else if (typeof body?.message === 'string' && body.message.trim()) {
        message = body.message;
      }
    } catch {
      // Ignore non-JSON error body
    }

    throw new ApiError(message, response.status, response.statusText, detail);
  }

  return (await response.json()) as T;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson<HealthResponse>('/health', signal);
}

export function fetchDatas(signal?: AbortSignal): Promise<DatasResponse> {
  return fetchJson<DatasResponse>('/datas', signal);
}

export function fetchPortfolio(
  params: PortfolioParams = {},
  signal?: AbortSignal,
): Promise<PortfolioResponse> {
  const qs = buildQueryString({
    data_emissao: params.data_emissao,
    fonte: params.fonte,
    preco_mwh: params.preco_mwh,
    limite: params.limite ?? 500,
  });
  return fetchJson<PortfolioResponse>(`/portfolio${qs}`, signal);
}

export function fetchPrevisao(
  idOns: string,
  params: PrevisaoParams = {},
  signal?: AbortSignal,
): Promise<PrevisaoResponse> {
  const qs = buildQueryString({
    data_emissao: params.data_emissao,
    preco_mwh: params.preco_mwh,
  });
  return fetchJson<PrevisaoResponse>(
    `/previsao/${encodeURIComponent(idOns)}${qs}`,
    signal,
  );
}
