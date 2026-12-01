import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockServer } from './mock-api.mjs';

let instance;
let baseUrl;

before(async () => {
  instance = await startMockServer(0);
  baseUrl = instance.baseUrl;
});

after(async () => {
  if (instance) {
    await instance.close();
  }
});

async function resetMock() {
  const res = await fetch(`${baseUrl}/__mock/reset`, { method: 'POST' });
  assert.equal(res.status, 200);
  return res.json();
}

describe('FullIA Energy R1 Mock API Contract', () => {
  it('handles CORS preflight OPTIONS with 204 and wildcard origin', async () => {
    const res = await fetch(`${baseUrl}/portfolio`, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-methods') || '', /GET/);
  });

  it('GET /health returns valid R1 HealthResponse with CORS headers', async () => {
    await resetMock();
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const data = await res.json();
    assert.equal(data.fonte_dados, 'demo');
    assert.equal(data.n_ativos, 8);
    assert.equal(typeof data.aviso, 'string');
    assert.ok(data.aviso.length > 20);
  });

  it('GET /datas returns 3 emission dates with primeira and ultima', async () => {
    await resetMock();
    const res = await fetch(`${baseUrl}/datas`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.datas, ['2026-11-18', '2026-11-20', '2026-11-23']);
    assert.equal(data.primeira, '2026-11-18');
    assert.equal(data.ultima, '2026-11-23');
  });

  it('GET /portfolio covers NE/SE/S/N, required plants, 0 Solar in S, and boundary riscos', async () => {
    await resetMock();
    const res = await fetch(`${baseUrl}/portfolio`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.deepEqual(data.horizontes, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(data.total_mwh_por_horizonte.length, 7);
    assert.equal(data.total_perda_estimada_reais, null);
    assert.equal(data.ativos.length, 8);

    const subsistemas = new Set(data.ativos.map((a) => a.ativo.subsistema));
    assert.deepEqual([...subsistemas].sort(), ['N', 'NE', 'S', 'SE']);

    const arinos = data.ativos.find((a) => a.ativo.nome === 'Conj. Arinos 2 500 kV');
    assert.ok(arinos);
    assert.equal(arinos.ativo.fonte, 'Solar');
    assert.equal(arinos.ativo.estado, 'MG');
    assert.equal(arinos.ativo.subsistema, 'SE');

    const svp = data.ativos.find((a) => a.ativo.nome === 'Conj. Santa Vitória do Palmar');
    assert.ok(svp);
    assert.equal(svp.ativo.fonte, 'Eólica');
    assert.equal(svp.ativo.estado, 'RS');
    assert.equal(svp.ativo.subsistema, 'S');

    // 0 Solar plants in S so Solar + Sul is deterministically empty
    const solarInS = data.ativos.filter(
      (a) => a.ativo.fonte === 'Solar' && a.ativo.subsistema === 'S'
    );
    assert.equal(solarInS.length, 0);

    // Boundary risco_severo values at D+1
    const d1Risks = data.ativos.map((a) => a.risco_severo[0]);
    for (const threshold of [0.39, 0.4, 0.69, 0.7]) {
      assert.ok(d1Risks.includes(threshold), `Expected D+1 risco_severo to include ${threshold}`);
    }
  });

  it('GET /portfolio respects fonte filter (case/accent-insensitive) and limite', async () => {
    await resetMock();
    const solarRes = await fetch(`${baseUrl}/portfolio?fonte=solar`);
    const solar = await solarRes.json();
    assert.equal(solar.ativos.length, 3);
    assert.ok(solar.ativos.every((a) => a.ativo.fonte === 'Solar'));

    const eolicaRes = await fetch(`${baseUrl}/portfolio?fonte=EOLICA`);
    const eolica = await eolicaRes.json();
    assert.equal(eolica.ativos.length, 5);
    assert.ok(eolica.ativos.every((a) => a.ativo.fonte === 'Eólica'));

    const limRes = await fetch(`${baseUrl}/portfolio?limite=3`);
    const lim = await limRes.json();
    assert.equal(lim.ativos.length, 3);
  });

  it('computes dynamic preco_mwh when > 0 and returns null for empty, <= 0, or NaN', async () => {
    await resetMock();
    for (const invalid of ['', '0', '-150', 'abc', '   ']) {
      const url = `${baseUrl}/portfolio?preco_mwh=${encodeURIComponent(invalid)}`;
      const res = await fetch(url);
      const data = await res.json();
      assert.equal(data.total_perda_estimada_reais, null, `Expected null for "${invalid}"`);
    }

    const validRes = await fetch(`${baseUrl}/portfolio?preco_mwh=350`);
    const valid = await validRes.json();
    const totalMwh = valid.total_mwh_por_horizonte.reduce((a, b) => a + b, 0);
    assert.ok(valid.total_perda_estimada_reais > 0);
    assert.ok(Math.abs(valid.total_perda_estimada_reais - totalMwh * 350) < 1);
  });

  it('maintains single-source-of-truth parity between /portfolio and /previsao/{id_ons}', async () => {
    await resetMock();
    const portRes = await fetch(`${baseUrl}/portfolio?data_emissao=2026-11-20&preco_mwh=420`);
    const port = await portRes.json();

    for (const item of port.ativos) {
      const prevRes = await fetch(
        `${baseUrl}/previsao/${encodeURIComponent(item.ativo.id_ons)}?data_emissao=2026-11-20&preco_mwh=420`
      );
      assert.equal(prevRes.status, 200);
      const prev = await prevRes.json();

      assert.deepEqual(prev.ativo, item.ativo);
      assert.equal(prev.dias.length, 7);
      assert.deepEqual(
        prev.dias.map((d) => d.prob_corte_severo),
        item.risco_severo
      );
      assert.deepEqual(
        prev.dias.map((d) => d.mwh_previsto),
        item.mwh_previsto
      );
      assert.deepEqual(
        prev.dias.map((d) => d.alerta),
        item.alerta
      );

      for (const dia of prev.dias) {
        const causeSum = Number((dia.causas.ENE + dia.causas.CNF + dia.causas.REL).toFixed(2));
        assert.equal(causeSum, 1);
        const maxVal = Math.max(dia.causas.ENE, dia.causas.CNF, dia.causas.REL);
        assert.equal(dia.causas[dia.causa_provavel], maxVal);
        assert.equal(
          dia.perda_estimada_reais,
          Number((dia.mwh_previsto * 420).toFixed(2))
        );
      }

      // Default 2026-11-20 has 5 observed days and 2 null days
      assert.ok(prev.dias[0].observado !== null);
      assert.ok(prev.dias[4].observado !== null);
      assert.equal(prev.dias[5].observado, null);
      assert.equal(prev.dias[6].observado, null);
    }
  });

  it('returns 404 on unknown id_ons and unknown data_emissao', async () => {
    await resetMock();
    const r1 = await fetch(`${baseUrl}/previsao/UNKNOWN_PLANT_999`);
    assert.equal(r1.status, 404);
    assert.equal(r1.headers.get('access-control-allow-origin'), '*');

    const r2 = await fetch(`${baseUrl}/portfolio?data_emissao=2099-01-01`);
    assert.equal(r2.status, 404);

    const r3 = await fetch(`${baseUrl}/previsao/CJU_MGAR2?data_emissao=2099-01-01`);
    assert.equal(r3.status, 404);
  });

  it('supports /__mock/mode, /__mock/reset, fault injection, delayMs, and all 7 profiles', async () => {
    await resetMock();

    // Update mode: real + custom aviso + failOnceRoutes
    const modeRes = await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fonte_dados: 'real',
        aviso: 'Aviso customizado de teste',
        failOnceRoutes: ['/portfolio'],
      }),
    });
    assert.equal(modeRes.status, 200);

    const h1 = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(h1.fonte_dados, 'real');
    assert.equal(h1.aviso, 'Aviso customizado de teste');

    // failOnceRoutes fails first call then auto-recovers
    const pFail = await fetch(`${baseUrl}/portfolio`);
    assert.equal(pFail.status, 503);
    assert.equal(pFail.headers.get('access-control-allow-origin'), '*');
    const pOk = await fetch(`${baseUrl}/portfolio`);
    assert.equal(pOk.status, 200);

    // Persistent failRoutes + delay
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ failRoutes: ['/datas'], delayMs: 40 }),
    });
    const t0 = Date.now();
    const dFail = await fetch(`${baseUrl}/datas`);
    const elapsed = Date.now() - t0;
    assert.equal(dFail.status, 503);
    assert.ok(elapsed >= 25);

    // Switch through all 7 profiles
    await resetMock();

    // all-null-observado
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'all-null-observado' }),
    });
    const nullPrev = await (await fetch(`${baseUrl}/previsao/CJU_MGAR2`)).json();
    assert.ok(nullPrev.dias.every((d) => d.observado === null));

    // large-270
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'large-270' }),
    });
    const largePort = await (await fetch(`${baseUrl}/portfolio`)).json();
    assert.equal(largePort.ativos.length, 270);
    assert.equal(
      largePort.ativos.filter((a) => a.ativo.fonte === 'Solar' && a.ativo.subsistema === 'S').length,
      0
    );

    // zero-alerts
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'zero-alerts' }),
    });
    const zeroPort = await (await fetch(`${baseUrl}/portfolio`)).json();
    assert.ok(zeroPort.ativos.every((a) => a.alerta.every((flag) => flag === false)));

    // timezone-edge
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'timezone-edge' }),
    });
    const tzDatas = await (await fetch(`${baseUrl}/datas`)).json();
    assert.deepEqual(tzDatas.datas, ['2024-02-28', '2025-11-01', '2025-12-31', '2026-03-14']);
    assert.equal(tzDatas.primeira, '2024-02-28');
    assert.equal(tzDatas.ultima, '2026-03-14');
    assert.equal(tzDatas.ultima, tzDatas.datas[tzDatas.datas.length - 1]);
    const tzPrev = await (await fetch(`${baseUrl}/previsao/CJU_MGAR2`)).json();
    assert.equal(tzPrev.dias[0].data_alvo, '2026-03-15');

    // single-date
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'single-date' }),
    });
    const singleDatas = await (await fetch(`${baseUrl}/datas`)).json();
    assert.deepEqual(singleDatas.datas, ['2026-11-23']);

    // risk-extremes
    await fetch(`${baseUrl}/__mock/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: 'risk-extremes' }),
    });
    const extPort = await (await fetch(`${baseUrl}/portfolio`)).json();
    const extD1 = extPort.ativos.map((a) => a.risco_severo[0]);
    for (const v of [0.0, 0.39, 0.4, 0.69, 0.7, 1.0]) {
      assert.ok(extD1.includes(v), `risk-extremes missing ${v}`);
    }

    // Reset restores default
    const afterReset = await resetMock();
    assert.equal(afterReset.profile, 'default');
    assert.equal(afterReset.fonte_dados, 'demo');
    assert.equal(afterReset.delayMs, 0);
  });

  it('guarantees ultima === datas[last] and ultima >= every date in datas across all 7 profiles', async () => {
    const profiles = [
      'default',
      'all-null-observado',
      'large-270',
      'zero-alerts',
      'timezone-edge',
      'single-date',
      'risk-extremes',
    ];
    for (const profile of profiles) {
      await fetch(`${baseUrl}/__mock/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile }),
      });
      const d = await (await fetch(`${baseUrl}/datas`)).json();
      assert.ok(Array.isArray(d.datas) && d.datas.length > 0, `${profile} datas non-empty`);
      assert.equal(d.ultima, d.datas[d.datas.length - 1], `${profile} ultima === datas[last]`);
      for (const dt of d.datas) {
        assert.ok(d.ultima >= dt, `${profile}: ultima (${d.ultima}) >= ${dt}`);
        assert.ok(d.primeira <= dt, `${profile}: primeira (${d.primeira}) <= ${dt}`);
      }
    }
    await resetMock();
  });
});
