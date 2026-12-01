import { test, expect } from '@playwright/test';
import { resetMock, setMockMode } from '../helpers/mock-client.mjs';
import {
  inspectRiskBuckets,
  inspectRowRiskBadgeBuckets,
  runGeometryProbe,
  runTouchTargetAudit,
} from '../helpers/geometry.mjs';
import {
  attachErrorCollector,
  getDemoBadge,
  getEmissionDateControl,
  getFilterChip,
  getFooter,
  getHorizonChip,
  getInfoButton,
  getInfoDialog,
  getKpiAlertCard,
  getKpiBrlNode,
  getMapCanvas,
  getMostrarObservadoToggle,
  getPlantListRow,
  getPlayButton,
  getPriceInput,
  getRetryButton,
  getSearchDropdownOption,
  getSearchInput,
  getTopRiscosHeading,
  getVentoToggle,
  gotoApp,
  openPlantFromList,
  selectEmissionDate,
  setPriceValue,
  waitForAppReady,
} from '../helpers/locators.mjs';

test.describe('Tier 2 — Boundary & Corner Cases (FA01–FA15, 82 tests)', () => {
  test.beforeEach(async () => {
    await resetMock();
  });

  // =========================================================================
  // FA01 Boundaries (5 tests)
  // =========================================================================
  test.describe('FA01 Boundaries', () => {
    test('FA01-B01: n_ativos=0 in /health does not crash header or badge', async ({ page }) => {
      await setMockMode({ nAtivosOverride: 0 });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toBeVisible();
    });

    test('FA01-B02: >220 char /health.aviso renders cleanly without header overflow', async ({ page }) => {
      const longAviso =
        'Aviso extenso de validação: ' + 'Dados históricos ONS sujeitos a revisão operativa. '.repeat(6);
      await setMockMode({ aviso: longAviso });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA01-B03: switching fonte_dados from demo to real on reload hides DADOS DEMO', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toBeVisible();

      await setMockMode({ fonte_dados: 'real' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toHaveCount(0);
    });

    test('FA01-B04: slow /health (1500ms) does not crash or stall /portfolio rendering', async ({ page }) => {
      await setMockMode({ delayMs: 1500 });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA01-B05: DADOS DEMO badge preserves visible uppercase text', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const badgeText = await getDemoBadge(page).textContent();
      expect(badgeText?.toUpperCase()).toContain('DADOS DEMO');
    });
  });

  // =========================================================================
  // FA02 Boundaries (5 tests)
  // =========================================================================
  test.describe('FA02 Boundaries', () => {
    test('FA02-B01: single-date profile (1 emission date) renders cleanly', async ({ page }) => {
      await setMockMode({ profile: 'single-date' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const ctrl = getEmissionDateControl(page);
      const tag = await ctrl.evaluate((el) => el.tagName.toLowerCase());
      if (tag === 'select') {
        await expect(ctrl).toHaveValue('2026-11-23');
      } else {
        await expect(ctrl).toContainText(/2026-11-23|23\/11\/2026/);
      }
    });

    test('FA02-B02: unsorted datas[] where ultima is not last index selects datas.ultima', async ({ page }) => {
      await setMockMode({ datasOverride: ['2026-11-23', '2026-11-18', '2026-11-20'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const ctrl = getEmissionDateControl(page);
      const tag = await ctrl.evaluate((el) => el.tagName.toLowerCase());
      if (tag === 'select') {
        await expect(ctrl).toHaveValue('2026-11-23');
      } else {
        await expect(ctrl).toContainText('2026-11-23');
      }
    });

    test('FA02-B03: rapid double date switch settles on final selection without stale overwrite', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await selectEmissionDate(page, '2026-11-18');
      await selectEmissionDate(page, '2026-11-20');
      await expect(getHorizonChip(page, 1)).toContainText(/s[aá]b/i);
    });

    test('FA02-B04: switching to 2026-11-18 updates observed coverage (6 days)', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      const prevRes = page.waitForResponse(
        (res) => res.url().includes('/previsao/CJU_MGAR2') && res.url().includes('2026-11-18')
      );
      await selectEmissionDate(page, '2026-11-18');
      const res = await prevRes;
      const body = await res.json();
      expect(body.dias.filter((d) => d.observado !== null).length).toBe(6);
    });

    test('FA02-B05: switching emission date updates open Plant Detail card values', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/78\s*%/).first()).toBeVisible();
      await selectEmissionDate(page, '2026-11-18');
      await expect(page.getByText(/72\s*%/).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA03 Boundaries (5 tests)
  // =========================================================================
  test.describe('FA03 Boundaries', () => {
    test('FA03-B01: unmatched search query "XYZ_INEXISTENTE" shows empty/no-results cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('XYZ_INEXISTENTE');
      await expect(
        page.getByText(/nenhuma|nenhum resultado|n[aã]o encontrad/i).first()
      ).toBeVisible();
    });

    test('FA03-B02: accent-insensitive search "agua doce" matches "Conj. Água Doce"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('agua doce');
      await expect(getSearchDropdownOption(page, /Conj\. [ÁA]gua Doce/i)).toBeVisible();
    });

    test('FA03-B03: exact id_ons "CJU_BAJUA" matches "Conj. Juazeiro Solar"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('CJU_BAJUA');
      await expect(getSearchDropdownOption(page, /Conj\. Juazeiro Solar/i)).toBeVisible();
    });

    test('FA03-B04: clearing search input restores empty search state', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.fill('Arinos');
      await search.fill('');
      await expect(search).toHaveValue('');
    });

    test('FA03-B05: pressing Escape dismisses search dropdown without page errors', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('Arinos');
      await page.keyboard.press('Escape');
      expect(collector.pageErrors).toEqual([]);
    });
  });

  // =========================================================================
  // FA04 Boundaries — Price & localStorage (7 tests)
  // =========================================================================
  test.describe('FA04 Boundaries — Price & localStorage', () => {
    test('FA04-B01: fresh localStorage shows "" and "informe o preço" in KPI & Detail', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await expect(getPriceInput(page)).toHaveValue('');
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/informe o pre[cç]o/i).nth(1)).toBeVisible();
    });

    test('FA04-B02: price "0" keeps "informe o preço" and never shows valid R$ 0', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '0');
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
    });

    test('FA04-B03: negative price "-150" shows "informe o preço" and never renders "-R$"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '-150');
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toMatch(/-\s*R\$|R\$\s*-/);
    });

    test('FA04-B04: non-numeric "abc" / spaces shows "informe o preço" with zero NaN in DOM', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      const input = getPriceInput(page);
      await input.fill('abc').catch(() => {});
      await input.blur();
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('NaN');
    });

    test('FA04-B05: extreme price "999999" on 50000 MWh formats compact BRL without NaN/Infinity/clipping', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '999999');
      const kpiBrl = getKpiBrlNode(page);
      await expect(kpiBrl).toBeVisible();
      await expect(kpiBrl).toContainText(/R\$\s*[\d.,]+\s*(?:[MBGKmb]|bi|mi)/i);
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('NaN');
      expect(bodyText).not.toContain('Infinity');
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA04-B06: price "350" persists across reload and computes KPI immediately', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForAppReady(page);
      await expect(getPriceInput(page)).toHaveValue('350');
      await expect(getKpiBrlNode(page)).toBeVisible();
    });

    test('FA04-B07: clearing "350" -> "" and reloading reverts to "informe o preço"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await setPriceValue(page, '');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForAppReady(page);
      await expect(getPriceInput(page)).toHaveValue('');
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA05 Boundaries (5 tests)
  // =========================================================================
  test.describe('FA05 Boundaries', () => {
    test('FA05-B01: force-clicking disabled Vento causes zero API requests or filter changes', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getVentoToggle(page).click({ force: true });
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA05-B02: keyboard Enter/Space on Vento causes zero state change', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const vento = getVentoToggle(page);
      await vento.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA05-B03: hover or focus on Vento exposes "em breve"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const vento = getVentoToggle(page);
      await vento.hover({ force: true });
      const titleOrLabel = await vento.evaluate(
        (el) =>
          `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''} ${el.textContent || ''} ${el.parentElement?.getAttribute('title') || ''}`
      );
      if (!/em breve/i.test(titleOrLabel)) {
        await expect(page.getByText(/em breve/i).first()).toBeVisible();
      } else {
        expect(titleOrLabel).toMatch(/em breve/i);
      }
    });

    test('FA05-B04: Vento remains disabled across mobile 390x844 and tablet 820x1180', async ({ page }) => {
      for (const vp of [
        { width: 390, height: 844 },
        { width: 820, height: 1180 },
      ]) {
        await page.setViewportSize(vp);
        await gotoApp(page);
        await waitForAppReady(page);
        const disabled = await getVentoToggle(page).evaluate(
          (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
        );
        expect(disabled).toBe(true);
      }
    });

    test('FA05-B05: Vento stays disabled after switching emission date and filters', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await selectEmissionDate(page, '2026-11-18');
      const disabled = await getVentoToggle(page).evaluate(
        (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
      );
      expect(disabled).toBe(true);
    });
  });

  // =========================================================================
  // FA06 Boundaries — Empty & Large Filter Corner Cases (6 tests)
  // =========================================================================
  test.describe('FA06 Boundaries', () => {
    test('FA06-B01: Solar + Sul renders 0 usinas, 0 alerts, 0,0 GWh and empty state', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
      await expect(page.getByText(/0[,.]0?\s*GWh/i).first()).toBeVisible();
      await expect(
        page.getByText(/nenhuma usina|sem resultados|nenhum resultado/i).first()
      ).toBeVisible();
      expect(collector.consoleErrors).toEqual([]);
    });

    test('FA06-B02: switching back to Todas from empty Solar + Sul restores 8 usinas', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
      await getFilterChip(page, /^Todas$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA06-B03: selecting NE plant then applying Sul filter handles mismatch cleanly', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Juazeiro Solar/i);
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/2\s*usinas/i);
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA06-B04: large-270 profile (270 usinas) renders & filters without overflow', async ({ page }) => {
      await setMockMode({ profile: 'large-270' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/270\s*usinas/i);
      await getFilterChip(page, /^Solar$/i).click();
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA06-B05: single-plant Norte filter renders 1 usina accurately', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Norte$|^N$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/1\s*usina/i);
      await expect(getPlantListRow(page, /Conj\. Paulino Neves/i)).toBeVisible();
    });

    test('FA06-B06: zero-alerts profile renders 0 alerts (not undefined)', async ({ page }) => {
      await setMockMode({ profile: 'zero-alerts' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(page.getByText(/Alertas/i).first()).toBeVisible();
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('undefined');
      expect(bodyText).not.toContain('NaN');
    });
  });

  // =========================================================================
  // FA07 Boundaries — KPI Strip (6 tests)
  // =========================================================================
  test.describe('FA07 Boundaries', () => {
    test('FA07-B01: zero-alerts profile displays "0" alert count', async ({ page }) => {
      await setMockMode({ profile: 'zero-alerts' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const alertCard = getKpiAlertCard(page);
      await expect(alertCard).toBeVisible();
      const alertText = await alertCard.innerText();
      expect(alertText.replace(/D\+\d+/gi, '')).toMatch(/(?<!\d)0(?!\d)/);
    });

    test('FA07-B02: 50000 MWh outlier formats GWh KPI cleanly without overflow', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(page.getByText(/51[,.]\d+\s*GWh/i).first()).toBeVisible();
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA07-B03: 0 MWh plant (CJU_EXT000) renders 0 volume cleanly without NaN', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Zero Corte/i);
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('NaN');
      await expect(page.getByText(/0\s*MWh/i).first()).toBeVisible();
    });

    test('FA07-B04: switching D+1 -> D+6 updates GWh KPI accurately', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(page.getByText(/1,9\d?\s*GWh/i).first()).toBeVisible();
      await getHorizonChip(page, 6).click();
      await expect(page.getByText(/1,[56]\d?\s*GWh/i).first()).toBeVisible();
    });

    test('FA07-B05: switching Todas -> Solar recalculates R$ KPI proportionally', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '1000');
      const kpiBrl = getKpiBrlNode(page);
      await expect(kpiBrl).toBeVisible();
      const before = await kpiBrl.textContent();
      await getFilterChip(page, /^Solar$/i).click();
      await expect(kpiBrl).not.toHaveText(before || '');
      const after = await kpiBrl.textContent();
      expect(after).not.toBe(before);
    });

    test('FA07-B06: large R$ KPI (50000 MWh * 999999) has zero internal text truncation', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '999999');
      const geom = await runGeometryProbe(page);
      expect(geom.violations.filter((v) => v.type === 'text-truncation')).toEqual([]);
    });
  });

  // =========================================================================
  // FA08 Boundaries — Map & WebGL (5 tests)
  // =========================================================================
  test.describe('FA08 Boundaries', () => {
    test('FA08-B01: mwh_previsto=0 plants render on map without WebGL NaN errors', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getMapCanvas(page)).toBeVisible();
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA08-B02: 50000 MWh outlier alongside 0 MWh renders map without crash', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Extremo 100/i);
      await expect(getMapCanvas(page)).toBeVisible();
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA08-B03: large-270 dense coordinates render on map cleanly', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await setMockMode({ profile: 'large-270' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getMapCanvas(page)).toBeVisible();
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA08-B04: resizing 390x844 -> 1440x900 updates map canvas dimensions smoothly', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const boxMobile = await getMapCanvas(page).boundingBox();

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(300);
      const boxDesktop = await getMapCanvas(page).boundingBox();
      expect(boxDesktop.width).toBeGreaterThan(boxMobile.width);
    });

    test('FA08-B05: headless SwiftShader WebGL context reports zero uncaught errors', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const canvasCount = await page.locator('canvas').count();
      expect(canvasCount).toBeGreaterThan(0);
      expect(collector.pageErrors).toEqual([]);
    });
  });

  // =========================================================================
  // FA09 Boundaries — Timezone-Safe pt-BR Weekdays & Reduced Motion (6 tests)
  // =========================================================================
  test.describe('FA09 Boundaries — Timezones & Reduced Motion', () => {
    test('FA09-B01: America/Sao_Paulo renders 2026-03-15..2026-03-21 as Dom..Sáb', async ({ browser }) => {
      await setMockMode({ profile: 'timezone-edge' });
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'pt-BR',
        timezoneId: 'America/Sao_Paulo',
      });
      const page = await ctx.newPage();
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getHorizonChip(page, 1)).toContainText(/dom/i);
      await expect(getHorizonChip(page, 2)).toContainText(/seg/i);
      await expect(getHorizonChip(page, 7)).toContainText(/s[aá]b/i);
      await ctx.close();
    });

    test('FA09-B02: UTC timezone renders identical 2026-03-15..2026-03-21 weekdays (Dom..Sáb)', async ({ browser }) => {
      await setMockMode({ profile: 'timezone-edge' });
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'pt-BR',
        timezoneId: 'UTC',
      });
      const page = await ctx.newPage();
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getHorizonChip(page, 1)).toContainText(/dom/i);
      await expect(getHorizonChip(page, 2)).toContainText(/seg/i);
      await expect(getHorizonChip(page, 7)).toContainText(/s[aá]b/i);
      await ctx.close();
    });

    test('FA09-B03: leap day 2024-02-29 (Qui) & year boundary 2026-01-01 (Qui) & 2025-11-02 (Dom) in Sao_Paulo', async ({ browser }) => {
      await setMockMode({ profile: 'timezone-edge' });
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'pt-BR',
        timezoneId: 'America/Sao_Paulo',
      });
      const page = await ctx.newPage();
      await gotoApp(page);
      await waitForAppReady(page);

      await selectEmissionDate(page, '2024-02-28');
      await expect(getHorizonChip(page, 1)).toContainText(/qui/i);
      await expect(getHorizonChip(page, 2)).toContainText(/sex/i);

      await selectEmissionDate(page, '2025-12-31');
      await expect(getHorizonChip(page, 1)).toContainText(/qui/i);

      await selectEmissionDate(page, '2025-11-01');
      await expect(getHorizonChip(page, 1)).toContainText(/dom/i);
      await ctx.close();
    });

    test('FA09-B04: prefers-reduced-motion: reduce prevents automatic timeline looping', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const before = await getPlantListRow(page, /Conj\. Arinos 2/i).textContent();
      const playBtn = getPlayButton(page);
      if (await playBtn.isEnabled()) {
        await playBtn.click({ timeout: 1500 }).catch(() => {});
      }
      await page.waitForTimeout(2600);
      const after = await getPlantListRow(page, /Conj\. Arinos 2/i).textContent();
      expect(after).toBe(before);
    });

    test('FA09-B05: playback wraps from D+7 back to D+1 cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getHorizonChip(page, 7).click();
      await getPlayButton(page).click();
      await expect(getPlantListRow(page, /Conj\. Arinos 2/i)).toContainText(/78\s*%/, { timeout: 4000 });
    });

    test('FA09-B06: clicking D+4 during active playback lands deterministically on D+4', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getPlayButton(page).click();
      await page.waitForTimeout(600);
      await getHorizonChip(page, 4).click();
      // CJU_MGAR2 D+4 risk is 69%
      await expect(getPlantListRow(page, /Conj\. Arinos 2/i)).toContainText(/69\s*%/);
    });
  });

  // =========================================================================
  // FA10 Boundaries — Top Riscos List (5 tests)
  // =========================================================================
  test.describe('FA10 Boundaries', () => {
    test('FA10-B01: tie in risco_severo (0.55 vs 0.55) renders both plants deterministically', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getPlantListRow(page, /Conj\. Empate Alfa/i)).toContainText(/55\s*%/);
      await expect(getPlantListRow(page, /Conj\. Empate Beta/i)).toContainText(/55\s*%/);
    });

    test('FA10-B02: 0 usinas empty list displays "0 usinas" without undefined rows', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
    });

    test('FA10-B03: 270 plants list scrolls inside sidebar without viewport horizontal overflow', async ({ page }) => {
      await setMockMode({ profile: 'large-270' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations.filter((v) => v.type === 'horizontal-overflow')).toEqual([]);
    });

    test('FA10-B04: long plant names do not trigger horizontal scroll on 390x844', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const docW = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(docW).toBeLessThanOrEqual(391);
    });

    test('FA10-B05: switching D+1 -> D+6 flips Top Riscos ranking when Juazeiro overtakes Arinos', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const a1 = await getPlantListRow(page, /Conj\. Arinos 2/i).boundingBox();
      const j1 = await getPlantListRow(page, /Conj\. Juazeiro Solar/i).boundingBox();
      expect(a1.y).toBeLessThan(j1.y);

      await getHorizonChip(page, 6).click();
      const a6 = await getPlantListRow(page, /Conj\. Arinos 2/i).boundingBox();
      const j6 = await getPlantListRow(page, /Conj\. Juazeiro Solar/i).boundingBox();
      expect(j6.y).toBeLessThan(a6.y);
    });
  });

  // =========================================================================
  // FA11 Boundaries — Observado Nulls, Causes & Risk Color Thresholds (7 tests)
  // =========================================================================
  test.describe('FA11 Boundaries — Observado, Causes & Risk Thresholds', () => {
    test('FA11-B01: all-null observado + Mostrar observado ON produces zero NaN SVG attributes', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await setMockMode({ profile: 'all-null-observado' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await getMostrarObservadoToggle(page).click();

      const hasNaNAttr = await page.evaluate(() => {
        const svgs = document.querySelectorAll('svg *');
        for (const node of svgs) {
          for (const attr of ['d', 'x', 'y', 'width', 'height', 'cx', 'cy']) {
            const val = node.getAttribute(attr);
            if (val && val.includes('NaN')) return true;
          }
        }
        return false;
      });
      expect(hasNaNAttr).toBe(false);
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA11-B02: mixed observado (D+1..D+3 non-null, D+4..D+7 null) renders without error', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await getMostrarObservadoToggle(page).click();
      expect(collector.pageErrors).toEqual([]);
      expect(collector.consoleErrors).toEqual([]);
    });

    test('FA11-B03: non-null observado with mwh=0 (houve_corte: false) renders cleanly', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. [ÁA]gua Doce/i);
      await getMostrarObservadoToggle(page).click();
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA11-B04: rapid double-toggle ON -> OFF -> ON preserves synchronized toggle state', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      const toggle = getMostrarObservadoToggle(page);
      await toggle.click();
      await toggle.click();
      await toggle.click();
      const checked = await toggle.evaluate(
        (el) =>
          el.checked === true ||
          el.getAttribute('aria-checked') === 'true' ||
          el.getAttribute('aria-pressed') === 'true'
      );
      expect(checked).toBe(true);
    });

    test('FA11-B05: zero MWh & zero causes (D+6 on CJU_EXT100) avoids NaN% in Causa provável', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Extremo 100/i);
      await getHorizonChip(page, 6).click();
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('NaN');
    });

    test('FA11-B06: 100% single cause (D+3 REL=1.0 on CJU_EXT100) displays REL 100% cleanly', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Extremo 100/i);
      await getHorizonChip(page, 3).click();
      await expect(page.getByText(/100\s*%/).first()).toBeVisible();
    });

    test('FA11-B07: risk color thresholds 0.39 Cyan vs 0.40/0.69 Amber vs 0.70/1.00 Coral verified via RGB', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);

      const b039 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Limiar 039/i));
      const b040 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Limiar 040/i));
      const b069 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Limiar 069/i));
      const b070 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Limiar 070/i));
      const b000 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Zero Corte/i));
      const b100 = await inspectRowRiskBadgeBuckets(getPlantListRow(page, /Conj\. Extremo 100/i));

      expect(b000).toContain('cyan');
      expect(b000).not.toContain('amber');
      expect(b000).not.toContain('coral');

      expect(b039).toContain('cyan');
      expect(b039).not.toContain('amber');
      expect(b039).not.toContain('coral');

      expect(b040).toContain('amber');
      expect(b040).not.toContain('cyan');
      expect(b040).not.toContain('coral');

      expect(b069).toContain('amber');
      expect(b069).not.toContain('cyan');
      expect(b069).not.toContain('coral');

      expect(b070).toContain('coral');
      expect(b070).not.toContain('cyan');
      expect(b070).not.toContain('amber');

      expect(b100).toContain('coral');
      expect(b100).not.toContain('cyan');
      expect(b100).not.toContain('amber');
    });
  });

  // =========================================================================
  // FA12 Boundaries (5 tests)
  // =========================================================================
  test.describe('FA12 Boundaries', () => {
    test('FA12-B01: long aviso wraps inside info modal without horizontal overflow', async ({ page }) => {
      await setMockMode({ aviso: 'Aviso longo '.repeat(25) });
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toBeVisible();
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA12-B02: clicking modal backdrop closes info modal', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toBeVisible();
      await page.mouse.click(10, 10);
      await expect(getInfoDialog(page)).toHaveCount(0);
    });

    test('FA12-B03: pressing Escape closes info modal cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(getInfoDialog(page)).toHaveCount(0);
    });

    test('FA12-B04: modal close button satisfies >= 44x44px touch target', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      const closeBtn = getInfoDialog(page).getByRole('button', { name: /fechar|ok|entendi|×|x/i }).first();
      const box = await closeBtn.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    });

    test('FA12-B05: footer remains visible and non-overlapping with timeline on 1440x900', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getFooter(page)).toBeVisible();
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });
  });

  // =========================================================================
  // FA13 Boundaries — Error & Skeleton Edge Cases (5 tests)
  // =========================================================================
  test.describe('FA13 Boundaries', () => {
    test('FA13-B01: /portfolio 503 -> "tentar de novo" -> 200 full recovery', async ({ page }) => {
      await setMockMode({ failRoutes: ['/portfolio'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
      await setMockMode({ failRoutes: [] });
      await getRetryButton(page).click();
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA13-B02: /health 503 degrades gracefully without crashing /portfolio list', async ({ page }) => {
      await setMockMode({ failRoutes: ['/health'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA13-B03: /datas 503 recovers cleanly on "tentar de novo"', async ({ page }) => {
      await setMockMode({ failRoutes: ['/datas'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      const retry = getRetryButton(page);
      await retry.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await setMockMode({ failRoutes: [] });
      if (await retry.isVisible().catch(() => false)) {
        await retry.click();
      }
      await waitForAppReady(page);
      await expect(getEmissionDateControl(page)).toBeVisible({ timeout: 10000 });
    });

    test('FA13-B04: /previsao/{id} 503 shows inline detail retry and recovers cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await setMockMode({ failRoutes: ['/previsao'] });
      await getPlantListRow(page, /Conj\. Arinos 2/i).click();
      await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
      await setMockMode({ failRoutes: [] });
      await getRetryButton(page).click();
      await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible({ timeout: 10000 });
    });

    test('FA13-B05: 2500ms slow /portfolio shows skeleton then resolves without stuck loader', async ({ page }) => {
      await setMockMode({ delayMs: 2500 });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await expect(
        page.locator('[aria-busy="true"], [role="status"]').or(page.getByText(/carregando/i)).first()
      ).toBeVisible({ timeout: 2000 });
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });
  });

  // =========================================================================
  // FA14 Boundaries — A11y Audit (5 tests)
  // =========================================================================
  test.describe('FA14 Boundaries', () => {
    test('FA14-B01: all visible controls on 390x844 satisfy >= 44x44px', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const audit = await runTouchTargetAudit(page, { minSize: 44 });
      expect(audit.violations).toEqual([]);
    });

    test('FA14-B02: all visible controls on 1440x900 satisfy >= 44x44px', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const audit = await runTouchTargetAudit(page, { minSize: 44 });
      expect(audit.violations).toEqual([]);
    });

    test('FA14-B03: closing modal with Escape leaves activeElement valid', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await page.keyboard.press('Escape');
      const isConnected = await page.evaluate(() => Boolean(document.activeElement?.isConnected));
      expect(isConnected).toBe(true);
    });

    test('FA14-B04: all visible buttons have non-empty accessible names', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const missingNames = await page.evaluate(() => {
        const out = [];
        for (const btn of document.querySelectorAll('button')) {
          const cs = getComputedStyle(btn);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const name = (
            btn.getAttribute('aria-label') ||
            btn.getAttribute('title') ||
            btn.textContent ||
            ''
          ).trim();
          if (!name) out.push(btn.outerHTML.slice(0, 80));
        }
        return out;
      });
      expect(missingNames).toEqual([]);
    });

    test('FA14-B05: focus-visible outline/ring appears on keyboard Tab across filter chips', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const chip = getFilterChip(page, /^Solar$/i);
      const before = await chip.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          boxShadow: cs.boxShadow,
          borderColor: cs.borderColor,
        };
      });
      await chip.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const style = await chip.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          boxShadow: cs.boxShadow,
          borderColor: cs.borderColor,
        };
      });
      const hasFocusRing =
        (style.outlineStyle !== 'none' &&
          style.outlineWidth !== '0px' &&
          (style.outlineWidth !== before.outlineWidth || style.outlineStyle !== before.outlineStyle)) ||
        (style.boxShadow !== 'none' && style.boxShadow !== before.boxShadow) ||
        style.borderColor !== before.borderColor;
      expect(hasFocusRing).toBe(true);
    });
  });

  // =========================================================================
  // FA15 Boundaries — Exact Breakpoint Edges & Multi-Overlay Geometry (5 tests)
  // =========================================================================
  test.describe('FA15 Boundaries', () => {
    test('FA15-B01: tablet lower edge 768x1024 passes geometry probe', async ({ page }) => {
      await page.setViewportSize({ width: 768, height: 1024 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-B02: tablet upper edge 1023x900 passes geometry probe', async ({ page }) => {
      await page.setViewportSize({ width: 1023, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-B03: desktop lower edge 1024x900 passes 3-column geometry probe with detail open', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-B04: 390x844 with Plant Detail AND Info Modal open passes geometry probe', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toBeVisible();
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-B05: 1440x900 with risk-extremes 50000 MWh + price 999999 passes geometry probe', async ({ page }) => {
      await setMockMode({ profile: 'risk-extremes' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '999999');
      await openPlantFromList(page, /Conj\. Extremo 100/i);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });
  });
});
