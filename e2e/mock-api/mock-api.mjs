import http from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_AVISO,
  VALID_PROFILES,
  buildPortfolioResponse,
  buildPrevisaoResponse,
  getDatesForProfile,
  getPlantsForProfile,
} from './mock-data.mjs';

function createInitialState() {
  return {
    fonte_dados: 'demo',
    delayMs: 0,
    failRoutes: [],
    failOnceRoutes: [],
    profile: 'default',
    aviso: DEFAULT_AVISO,
    nAtivosOverride: null,
    datasOverride: null,
  };
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Content-Type': 'application/json; charset=utf-8',
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, CORS_HEADERS);
  res.end(JSON.stringify(payload));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function routeMatches(pathname, pattern) {
  if (!pattern) return false;
  if (pattern === '*') return true;
  if (pathname === pattern) return true;
  if (pattern.endsWith('*')) {
    return pathname.startsWith(pattern.slice(0, -1));
  }
  return pathname.startsWith(`${pattern}/`);
}

export function createMockServer() {
  let state = createInitialState();

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    // Mock control endpoints (no delay or fault injection applied)
    if (pathname === '/__mock/mode' && req.method === 'GET') {
      sendJson(res, 200, state);
      return;
    }

    if (pathname === '/__mock/mode' && req.method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { detail: 'JSON inválido' });
        return;
      }

      if (body.fonte_dados !== undefined) {
        if (body.fonte_dados !== 'demo' && body.fonte_dados !== 'real') {
          sendJson(res, 400, { detail: 'fonte_dados deve ser "demo" ou "real"' });
          return;
        }
        state.fonte_dados = body.fonte_dados;
      }
      if (body.delayMs !== undefined) {
        const delay = Number(body.delayMs);
        if (!Number.isFinite(delay) || delay < 0) {
          sendJson(res, 400, { detail: 'delayMs inválido' });
          return;
        }
        state.delayMs = delay;
      }
      if (body.failRoutes !== undefined) {
        state.failRoutes = Array.isArray(body.failRoutes) ? body.failRoutes.map(String) : [];
      }
      if (body.failOnceRoutes !== undefined) {
        state.failOnceRoutes = Array.isArray(body.failOnceRoutes)
          ? body.failOnceRoutes.map(String)
          : [];
      }
      if (body.profile !== undefined) {
        if (!VALID_PROFILES.includes(body.profile)) {
          sendJson(res, 400, { detail: `Perfil inválido: ${body.profile}` });
          return;
        }
        state.profile = body.profile;
      }
      if (body.aviso !== undefined) {
        state.aviso = String(body.aviso);
      }
      if (body.nAtivosOverride !== undefined) {
        state.nAtivosOverride =
          body.nAtivosOverride === null ? null : Number(body.nAtivosOverride);
      }
      if (body.datasOverride !== undefined) {
        state.datasOverride = Array.isArray(body.datasOverride)
          ? body.datasOverride.map(String)
          : null;
      }

      sendJson(res, 200, state);
      return;
    }

    if (pathname === '/__mock/reset' && req.method === 'POST') {
      state = createInitialState();
      sendJson(res, 200, state);
      return;
    }

    // Apply artificial delay for R1 API routes
    if (state.delayMs > 0) {
      await sleep(state.delayMs);
    }

    // Apply one-shot fault injection first
    const failOnceIdx = state.failOnceRoutes.findIndex((pat) => routeMatches(pathname, pat));
    if (failOnceIdx !== -1) {
      state.failOnceRoutes.splice(failOnceIdx, 1);
      sendJson(res, 503, { detail: `Falha simulada (failOnce) em ${pathname}` });
      return;
    }

    // Apply persistent fault injection
    if (state.failRoutes.some((pat) => routeMatches(pathname, pat))) {
      sendJson(res, 503, { detail: `Falha simulada em ${pathname}` });
      return;
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { detail: 'Method Not Allowed' });
      return;
    }

    if (pathname === '/health') {
      const nAtivos =
        state.nAtivosOverride !== null
          ? state.nAtivosOverride
          : getPlantsForProfile(state.profile).length;
      sendJson(res, 200, {
        fonte_dados: state.fonte_dados,
        n_ativos: nAtivos,
        aviso: state.aviso,
      });
      return;
    }

    if (pathname === '/datas') {
      const datesInfo = getDatesForProfile(state.profile, state.datasOverride);
      sendJson(res, 200, datesInfo);
      return;
    }

    if (pathname === '/portfolio') {
      const dataEmissao = url.searchParams.get('data_emissao');
      const fonte = url.searchParams.get('fonte');
      const precoMwh = url.searchParams.get('preco_mwh');
      const limite = url.searchParams.get('limite');

      const result = buildPortfolioResponse({
        profile: state.profile,
        dataEmissao,
        fonte,
        precoMwh,
        limite: limite ?? 500,
        datasOverride: state.datasOverride,
      });
      if (result.errorStatus) {
        sendJson(res, result.errorStatus, { detail: result.detail });
        return;
      }
      sendJson(res, 200, result.data);
      return;
    }

    if (pathname.startsWith('/previsao/')) {
      const rawId = pathname.slice('/previsao/'.length);
      const idOns = decodeURIComponent(rawId);
      if (!idOns || idOns.includes('/')) {
        sendJson(res, 404, { detail: `Ativo não encontrado: ${idOns}` });
        return;
      }
      const dataEmissao = url.searchParams.get('data_emissao');
      const precoMwh = url.searchParams.get('preco_mwh');

      const result = buildPrevisaoResponse({
        idOns,
        profile: state.profile,
        dataEmissao,
        precoMwh,
        datasOverride: state.datasOverride,
      });
      if (result.errorStatus) {
        sendJson(res, result.errorStatus, { detail: result.detail });
        return;
      }
      sendJson(res, 200, result.data);
      return;
    }

    sendJson(res, 404, { detail: `Rota não encontrada: ${pathname}` });
  });

  return server;
}

export async function startMockServer(port = Number(process.env.MOCK_API_PORT || 8000)) {
  const server = createMockServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    // Bind dual-stack (no explicit host) so both localhost IPv4 and IPv6 work on Windows
    server.listen(port, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    server,
    port: actualPort,
    baseUrl: `http://localhost:${actualPort}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.MOCK_API_PORT || 8000);
  const { baseUrl } = await startMockServer(port);
  console.log(`[mock-api] FullIA Energy R1 Mock API listening on ${baseUrl}`);
}
