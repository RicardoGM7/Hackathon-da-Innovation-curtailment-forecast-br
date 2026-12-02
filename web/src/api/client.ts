import type {
  ChatRequestPayload,
  DatasResponse,
  HealthResponse,
  PortfolioParams,
  PortfolioResponse,
  PrevisaoParams,
  PrevisaoResponse,
} from './types';

const rawApiUrl =
  (typeof import.meta !== 'undefined'
    ? String(import.meta.env?.VITE_API_URL ?? '').trim()
    : '') || 'http://localhost:8000';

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

export interface ChatStreamCallbacks {
  onMeta?: (data: { interaction_id?: string; model?: string }) => void;
  onDelta?: (text: string) => void;
  onTool?: (data: { name: string; status: string }) => void;
  onDone?: (data: { interaction_id?: string | null }) => void;
  onError?: (message: string) => void;
}

export async function streamChat(
  payload: ChatRequestPayload,
  callbacks: ChatStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/chat`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let message = response.statusText || `Erro HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: unknown; message?: unknown };
      if (typeof body?.detail === 'string' && body.detail.trim()) {
        message = body.detail;
      } else if (typeof body?.message === 'string' && body.message.trim()) {
        message = body.message;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(message, response.status, response.statusText);
  }

  if (!response.body) {
    throw new Error('Resposta de streaming indisponível neste navegador.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) {
      return;
    }

    const rawData = dataLines.join('\n');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      if (eventName === 'delta') {
        callbacks.onDelta?.(rawData);
      }
      return;
    }

    if (eventName === 'meta') {
      callbacks.onMeta?.({
        interaction_id:
          typeof parsed.interaction_id === 'string' ? parsed.interaction_id : undefined,
        model: typeof parsed.model === 'string' ? parsed.model : undefined,
      });
    } else if (eventName === 'delta') {
      if (typeof parsed.text === 'string' && parsed.text.length > 0) {
        callbacks.onDelta?.(parsed.text);
      }
    } else if (eventName === 'tool') {
      callbacks.onTool?.({
        name: typeof parsed.name === 'string' ? parsed.name : 'consulta',
        status: typeof parsed.status === 'string' ? parsed.status : 'running',
      });
    } else if (eventName === 'done') {
      callbacks.onDone?.({
        interaction_id:
          typeof parsed.interaction_id === 'string' ? parsed.interaction_id : null,
      });
    } else if (eventName === 'error') {
      callbacks.onError?.(
        typeof parsed.message === 'string'
          ? parsed.message
          : 'Erro ao processar resposta da IA.',
      );
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      if (part.trim()) {
        processBlock(part);
      }
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
}
