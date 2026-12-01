import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { startMockServer } from '../mock-api/mock-api.mjs';
import { getChromiumLaunchOptions, resolveBrowserExecutable } from './browser.mjs';
import {
  classifyRiskColor,
  inspectRowRiskBadgeBuckets,
  runGeometryProbe,
  runTouchTargetAudit,
} from './geometry.mjs';
import {
  getKpiAlertCard,
  getKpiBrlNode,
  getKpiGwhCard,
  getPlantListRow,
  getSearchDropdownOption,
  gotoApp,
} from './locators.mjs';

function buildCleanHtml(mockBaseUrl) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FullIA Dry Harness Clean</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow-x: hidden; background: #050C1A; color: #F8FAFC; font-family: sans-serif; }
    #map-canvas { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0; }
    .hud-layer { position: fixed; inset: 0; pointer-events: none; z-index: 10; display: flex; flex-direction: column; justify-content: space-between; padding: 12px; gap: 12px; }
    .card { pointer-events: auto; background: rgba(15, 25, 45, 0.85); border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 14px; padding: 12px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    button, input { min-width: 44px; min-height: 44px; padding: 8px 14px; border-radius: 10px; border: 1px solid #334155; background: #0F172A; color: #F8FAFC; font-size: 14px; }
    .scroll-list { max-height: 96px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .div-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-radius: 10px; border: 1px solid #334155; background: #0F172A; cursor: pointer; min-height: 44px; }
    .kpi-strip { display: flex; gap: 8px; flex-wrap: wrap; }
    .kpi-card { background: rgba(15, 25, 45, 0.9); border: 1px solid rgba(148, 163, 184, 0.2); border-radius: 10px; padding: 8px 12px; }
    .dialog-backdrop { position: fixed; inset: 0; z-index: 50; background: rgba(2, 6, 23, 0.75); display: none; align-items: center; justify-content: center; padding: 16px; }
    .dialog-backdrop.open { display: flex; }
  </style>
</head>
<body>
  <canvas id="map-canvas"></canvas>
  <div class="hud-layer">
    <header class="card row">
      <h1>Fullia</h1>
      <span id="cors-status">Carregando...</span>
      <span>Preço adotado: R$ 1000/MWh</span>
      <div class="search-box" style="position: relative;">
        <input id="search-input" type="text" placeholder="Buscar usina ou ID" aria-label="Buscar usina" />
        <button id="search-opt-svp" type="button" data-search-opt="1">Conj. Santa Vitória do Palmar</button>
      </div>
      <button id="open-modal-btn" type="button" aria-label="Informações">ℹ</button>
    </header>
    <div class="card kpi-strip">
      <div class="kpi-card"><div>Alertas</div><div>0</div></div>
      <div class="kpi-card"><div>Volume</div><div>1,94 GWh</div></div>
      <div class="kpi-card"><div>Impacto estimado</div><div>R$ 678 mil</div></div>
    </div>
    <div class="card row">
      <button type="button">D+1 ter.</button>
      <button type="button">D+3 qui.</button>
    </div>
    <section class="card" style="max-width: 340px;">
      <h2>Top Riscos (7d)</h2>
      <div class="scroll-list">
        <button type="button" data-sidebar-row="1">Conj. Santa Vitória do Palmar — 40%</button>
        <div class="div-row" id="div-row-039">
          <span>Conj. Limiar 039</span>
          <span style="color: rgb(59, 130, 246);">Solar</span>
          <span style="color: rgb(34, 211, 238);">39%</span>
        </div>
        <button type="button">Conj. Arinos 2 500 kV — 78%</button>
        <button type="button">Conj. Juazeiro Solar — 70%</button>
        <button type="button">Conj. Paulino Neves — 39%</button>
        <button type="button">Item Fora da Área Visível — 19%</button>
      </div>
    </section>
  </div>
  <div id="info-dialog" class="dialog-backdrop" role="dialog" aria-modal="true" aria-label="Sobre">
    <div class="card" style="max-width: 320px; display: flex; flex-direction: column; gap: 10px;">
      <h3>Dados: ONS (CC BY 4.0)</h3>
      <p>Apoio ao planejamento; não interfere na operação do sistema elétrico.</p>
      <button id="close-modal-btn" type="button">Fechar</button>
    </div>
  </div>
  <script>
    const canvas = document.getElementById('map-canvas');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    window.__webglOk = Boolean(gl);
    if (gl) {
      gl.clearColor(0.02, 0.05, 0.1, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    document.getElementById('open-modal-btn').addEventListener('click', () => {
      document.getElementById('info-dialog').classList.add('open');
    });
    document.getElementById('close-modal-btn').addEventListener('click', () => {
      document.getElementById('info-dialog').classList.remove('open');
    });

    (async () => {
      try {
        const [hRes, pRes] = await Promise.all([
          fetch('${mockBaseUrl}/health'),
          fetch('${mockBaseUrl}/portfolio'),
        ]);
        const health = await hRes.json();
        const portfolio = await pRes.json();
        window.__corsData = { health, count: portfolio.ativos.length };
        document.getElementById('cors-status').textContent =
          health.fonte_dados === 'demo' ? 'DADOS DEMO · ' + portfolio.ativos.length + ' usinas' : 'REAL';
      } catch (err) {
        window.__corsError = String(err);
      }
    })();
  </script>
</body>
</html>`;
}

const BROKEN_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>FullIA Dry Harness Broken</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #050C1A; color: #F8FAFC; font-family: sans-serif; }
    #btn-a { position: fixed; top: 20px; left: 20px; width: 120px; height: 48px; }
    #btn-b { position: fixed; top: 36px; left: 80px; width: 120px; height: 48px; }
    #btn-small { position: fixed; top: 120px; left: 20px; width: 28px; height: 28px; }
    #btn-clipped { position: fixed; top: 180px; right: -30px; width: 140px; height: 48px; }
    #card-pad-1 { position: fixed; top: 260px; left: 20px; width: 180px; height: 80px; padding: 20px; border: 1px solid #334155; background: rgba(15,25,45,0.85); }
    #card-pad-2 { position: fixed; top: 260px; left: 195px; width: 180px; height: 80px; padding: 20px; border: 1px solid #334155; background: rgba(15,25,45,0.85); }
    #btn-vert-clip { position: fixed; top: 370px; left: 20px; width: 100px; height: 44px; overflow: hidden; font-size: 14px; line-height: 20px; }
    #btn-ellipsis-clip { position: fixed; top: 430px; left: 20px; width: 76px; height: 44px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 14px; }
    #trap-row-039 { position: fixed; top: 500px; left: 20px; width: 260px; height: 44px; display: flex; justify-content: space-between; align-items: center; }
  </style>
</head>
<body>
  <button id="btn-a" type="button">Sobreposto A</button>
  <button id="btn-b" type="button">Sobreposto B</button>
  <button id="btn-small" type="button">Mini</button>
  <button id="btn-clipped" type="button">Cortado</button>
  <div id="card-pad-1" class="card"><h3>Card 1</h3></div>
  <div id="card-pad-2" class="card"><h3>Card 2</h3></div>
  <button id="btn-vert-clip" type="button">Texto Longo Que Quebra Em Varias Linhas Cortadas</button>
  <button id="btn-ellipsis-clip" type="button">Texto Muito Longo Cortado Ellipsis</button>
  <div id="trap-row-039">
    <span style="color: rgb(34, 211, 238);">Solar</span>
    <span style="background: rgb(248, 113, 113);">39%</span>
  </div>
</body>
</html>`;

async function startStaticHarnessServer(mockBaseUrl) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/broken') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(BROKEN_HTML);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildCleanHtml(mockBaseUrl));
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const addr = server.address();
  return {
    baseUrl: `http://localhost:${addr.port}`,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function runDryValidation() {
  const exePath = resolveBrowserExecutable();
  console.log(`[dry-check] Browser executable: ${exePath}`);

  const mock = await startMockServer(0);
  const harness = await startStaticHarnessServer(mock.baseUrl);
  let browser;

  try {
    browser = await chromium.launch(getChromiumLaunchOptions());
    console.log(`[dry-check] Chromium launched: ${browser.version()}`);

    // 1. Clean layout + WebGL + CORS + Off-screen scrolled item + Open dialog checks across mobile & desktop
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      const context = await browser.newContext({ viewport: vp, timezoneId: 'America/Sao_Paulo' });
      const page = await context.newPage();
      const errors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));

      await page.goto(`${harness.baseUrl}/clean`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__corsData), { timeout: 5000 });

      const webglOk = await page.evaluate(() => window.__webglOk);
      assert.equal(webglOk, true, `Expected WebGL context to initialize on ${vp.width}x${vp.height}`);

      const corsData = await page.evaluate(() => window.__corsData);
      assert.equal(corsData.health.fonte_dados, 'demo');
      assert.equal(corsData.count, 8);

      const cleanGeom = await runGeometryProbe(page);
      assert.equal(
        cleanGeom.ok,
        true,
        `Expected clean geometry probe to pass on ${vp.width}x${vp.height}, got: ${JSON.stringify(cleanGeom.violations)}`
      );

      const touchAudit = await runTouchTargetAudit(page, { minSize: 44 });
      assert.equal(
        touchAudit.ok,
        true,
        `Expected touch audit to pass on ${vp.width}x${vp.height}, got: ${JSON.stringify(touchAudit.violations)}`
      );

      // Open dialog -> layer partitioning must prevent false-positive overlap with base UI
      await page.getByRole('button', { name: 'Informações' }).click();
      const dialogGeom = await runGeometryProbe(page);
      assert.equal(
        dialogGeom.ok,
        true,
        `Expected dialog-open geometry probe to pass on ${vp.width}x${vp.height}, got: ${JSON.stringify(dialogGeom.violations)}`
      );

      assert.deepEqual(errors, [], `Unexpected console/page errors: ${errors.join('; ')}`);
      await context.close();
      console.log(
        `[dry-check] Clean viewport ${vp.width}x${vp.height}: WebGL=OK, CORS=OK, Geometry(base+dialog)=OK, Touch(>=44px)=OK`
      );
    }

    // 2. Deliberate failure fixture checks (overlap, card-padding overlap, vertical/ellipsis clip, viewport clip, <44px touch target, color trap)
    const brokenContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const brokenPage = await brokenContext.newPage();
    await brokenPage.goto(`${harness.baseUrl}/broken`, { waitUntil: 'load' });

    const brokenGeom = await runGeometryProbe(brokenPage);
    assert.equal(brokenGeom.ok, false, 'Expected broken fixture geometry probe to fail');
    const types = new Set(brokenGeom.violations.map((v) => v.type));
    assert.ok(types.has('sibling-overlap'), 'Expected sibling-overlap detection');
    assert.ok(types.has('viewport-clip-x'), 'Expected viewport-clip-x detection');
    assert.ok(types.has('text-truncation'), 'Expected text-truncation detection');

    const cardPadOverlap = brokenGeom.violations.some(
      (v) =>
        v.type === 'sibling-overlap' &&
        ((v.a.desc.includes('Card 1') && v.b.desc.includes('Card 2')) ||
          (v.a.desc.includes('Card 2') && v.b.desc.includes('Card 1'))) &&
        v.overlapPx.ix === 5
    );
    assert.ok(cardPadOverlap, `Expected 5px card-padding overlap detection, got: ${JSON.stringify(brokenGeom.violations)}`);

    const vertClip = brokenGeom.violations.some(
      (v) => v.type === 'text-truncation' && v.detail.includes('vertical clip')
    );
    assert.ok(vertClip, `Expected vertical text clip detection, got: ${JSON.stringify(brokenGeom.violations)}`);

    const ellipsisClip = brokenGeom.violations.some(
      (v) => v.type === 'text-truncation' && v.detail.includes('ellipsis clip')
    );
    assert.ok(ellipsisClip, `Expected ellipsis clip detection, got: ${JSON.stringify(brokenGeom.violations)}`);

    const brokenTouch = await runTouchTargetAudit(brokenPage, { minSize: 44 });
    assert.equal(brokenTouch.ok, false, 'Expected broken fixture touch target audit to fail');
    assert.ok(
      brokenTouch.violations.some((v) => v.width === 28 && v.height === 28),
      'Expected 28x28 button violation'
    );

    // Risk badge isolation trap (#trap-row-039 has cyan Solar tag + coral 39% badge -> must return ['coral'], NOT ['cyan', 'coral'])
    const trapBuckets = await inspectRowRiskBadgeBuckets(brokenPage.locator('#trap-row-039'));
    assert.deepEqual(trapBuckets, ['coral'], `Expected isolated coral badge only, got: ${JSON.stringify(trapBuckets)}`);

    await brokenContext.close();

    // 3. Color classifier checks (#3B82F6 blue vs #22D3EE cyan)
    assert.equal(classifyRiskColor('rgb(59, 130, 246)'), 'blue');
    assert.equal(classifyRiskColor('rgb(34, 211, 238)'), 'cyan');
    assert.equal(classifyRiskColor('rgb(251, 191, 36)'), 'amber');
    assert.equal(classifyRiskColor('rgb(248, 113, 113)'), 'coral');

    // 4. gotoApp({ clearStorage: true }) + page.reload() persistence + locator scoping checks
    const persistCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const persistPage = await persistCtx.newPage();
    await persistPage.goto(`${harness.baseUrl}/clean`, { waitUntil: 'domcontentloaded' });
    await persistPage.evaluate(() => localStorage.setItem('stale_before_goto', 'old'));

    await gotoApp(persistPage, { clearStorage: true, baseUrl: `${harness.baseUrl}/clean` });
    const clearedOnInitialGoto = await persistPage.evaluate(() => localStorage.getItem('stale_before_goto'));
    assert.equal(clearedOnInitialGoto, null, 'Expected gotoApp(clearStorage: true) to clear pre-existing localStorage');

    await persistPage.evaluate(() => localStorage.setItem('fullia_preco_mwh', '350'));
    await persistPage.reload({ waitUntil: 'domcontentloaded' });
    const survivedReload = await persistPage.evaluate(() => localStorage.getItem('fullia_preco_mwh'));
    assert.equal(survivedReload, '350', 'Expected localStorage to survive page.reload() after gotoApp(clearStorage: true)');

    // Locator scoping checks on /clean
    const alertText = await getKpiAlertCard(persistPage).innerText();
    assert.match(alertText.replace(/D\+\d+/gi, ''), /(?<!\d)0(?!\d)/);
    const gwhText = (await getKpiGwhCard(persistPage).textContent()) || '';
    assert.match(gwhText, /1,94\s*GWh/i);
    const brlText = (await getKpiBrlNode(persistPage).textContent()) || '';
    assert.equal(brlText.trim(), 'R$ 678 mil', `Expected KPI BRL node, got "${brlText}"`);

    const divRow = getPlantListRow(persistPage, /Conj\. Limiar 039/i);
    const divRowText = (await divRow.textContent()) || '';
    assert.match(divRowText, /39%/);
    const divRowBuckets = await inspectRowRiskBadgeBuckets(divRow);
    assert.deepEqual(divRowBuckets, ['cyan'], `Expected cyan badge on clean 039 row with #3B82F6 Solar tag, got ${JSON.stringify(divRowBuckets)}`);

    const searchOpt = getSearchDropdownOption(persistPage, /Santa Vit[oó]ria/i);
    const isSearchOpt = await searchOpt.evaluate((el) => el.hasAttribute('data-search-opt'));
    assert.equal(isSearchOpt, true, 'Expected getSearchDropdownOption to select header search option, not sidebar row');

    await persistCtx.close();

    console.log(
      '[dry-check] Broken fixture detection: sibling-overlap=DETECTED, card-padding-5px=DETECTED, vertical-clip=DETECTED, ellipsis-clip=DETECTED, viewport-clip-x=DETECTED, <44px=DETECTED'
    );
    console.log(
      '[dry-check] Color/Persistence/Locators: #3B82F6=blue, #22D3EE=cyan, badge-isolation=OK, localStorage-reload=PERSISTED, KPI/search/div-row-scoping=OK'
    );
    console.log('[dry-check] ALL DRY-VALIDATION CHECKS PASSED');
  } finally {
    if (browser) await browser.close();
    await harness.close();
    await mock.close();
  }
}

runDryValidation().catch((err) => {
  console.error('[dry-check] FAILED:', err);
  process.exit(1);
});
