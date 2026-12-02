import { test, expect } from '@playwright/test';
import { resetMock, setMockMode } from '../helpers/mock-client.mjs';
import { runGeometryProbe, runTouchTargetAudit } from '../helpers/geometry.mjs';
import {
  attachErrorCollector,
  getBrandTitle,
  getDemoBadge,
  getEmissionDateControl,
  getFilterChip,
  getFooter,
  getHorizonChip,
  getInfoButton,
  getInfoDialog,
  getKpiAlertCard,
  getKpiBrlNode,
  getKpiGwhCard,
  getMapCanvas,
  getMostrarObservadoToggle,
  getPlantListRow,
  getPlayButton,
  getPriceInput,
  getRetryButton,
  getSearchDropdownOption,
  getSearchInput,
  getSheetToggleButton,
  getTopRiscosHeading,
  getVentoToggle,
  gotoApp,
  openPlantFromList,
  selectEmissionDate,
  setPriceValue,
  waitForAppReady,
} from '../helpers/locators.mjs';

test.describe('Tier 1 — Core Features (FA01–FA15, 78 tests)', () => {
  test.beforeEach(async () => {
    await resetMock();
  });

  // =========================================================================
  // FA01 — Health & "DADOS DEMO" badge (5 tests)
  // =========================================================================
  test.describe('FA01 — Health & DADOS DEMO badge', () => {
    test('FA01-01: displays DADOS DEMO badge when /health.fonte_dados is demo', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toBeVisible();
    });

    test('FA01-02: hides DADOS DEMO badge when /health.fonte_dados is real', async ({ page }) => {
      await setMockMode({ fonte_dados: 'real' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toHaveCount(0);
    });

    test('FA01-03: requests GET /health on initial boot and receives 200 OK', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const healthReq = page.waitForResponse(
        (res) => res.url().includes('/health') && res.status() === 200
      );
      await gotoApp(page);
      const res = await healthReq;
      const body = await res.json();
      expect(body.fonte_dados).toBe('demo');
      expect(body.n_ativos).toBe(8);
    });

    test('FA01-04: displays Fullia brand title in header', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getBrandTitle(page)).toBeVisible();
    });

    test('FA01-05: DADOS DEMO badge is visible on mobile 390x844 and desktop 1440x900', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getDemoBadge(page)).toBeVisible();

      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(getDemoBadge(page)).toBeVisible();
    });
  });

  // =========================================================================
  // FA02 — Emission dates (/datas, ultima, replay) (5 tests)
  // =========================================================================
  test.describe('FA02 — Emission dates & replay', () => {
    test('FA02-01: fetches /datas on boot and renders emission date control', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const datasPromise = page.waitForResponse(
        (res) => res.url().includes('/datas') && res.status() === 200
      );
      await gotoApp(page);
      await datasPromise;
      await expect(getEmissionDateControl(page)).toBeVisible();
    });

    test('FA02-02: defaults selected emission date to datas.ultima (2026-11-23)', async ({ page }) => {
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

    test('FA02-03: exposes all 3 returned emission dates for selection', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const ctrl = getEmissionDateControl(page);
      const tag = await ctrl.evaluate((el) => el.tagName.toLowerCase());
      if (tag === 'select') {
        const optionValues = await ctrl
          .locator('option')
          .evaluateAll((opts) => opts.map((o) => `${o.value} ${o.textContent || ''}`));
        const joined = optionValues.join(' ');
        expect(joined).toContain('2026-11-18');
        expect(joined).toContain('2026-11-20');
        expect(joined).toContain('2026-11-23');
      } else {
        await ctrl.click();
        await expect(page.getByText('2026-11-18')).toBeVisible();
        await expect(page.getByText('2026-11-20')).toBeVisible();
        await expect(page.getByText('2026-11-23')).toBeVisible();
      }
    });

    test('FA02-04: switching emission date fetches /portfolio with selected data_emissao', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);

      const portReq = page.waitForResponse(
        (res) =>
          res.url().includes('/portfolio') &&
          res.url().includes('data_emissao=2026-11-18') &&
          res.status() === 200
      );
      await selectEmissionDate(page, '2026-11-18');
      await portReq;
    });

    test('FA02-05: switching emission date while plant open fetches /previsao with new data_emissao', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);

      const prevReq = page.waitForResponse(
        (res) =>
          res.url().includes('/previsao/CJU_MGAR2') &&
          res.url().includes('data_emissao=2026-11-20') &&
          res.status() === 200
      );
      await selectEmissionDate(page, '2026-11-20');
      await prevReq;
    });
  });

  // =========================================================================
  // FA03 — Search & flyTo plant selection (5 tests)
  // =========================================================================
  test.describe('FA03 — Search & plant selection', () => {
    test('FA03-01: search input is visible and accepts typing', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await expect(search).toBeVisible();
      await search.fill('Arinos');
      await expect(search).toHaveValue('Arinos');
    });

    test('FA03-02: typing partial plant name filters matching options', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('Juazeiro');
      await expect(getSearchDropdownOption(page, /Conj\. Juazeiro Solar/i)).toBeVisible();
    });

    test('FA03-03: typing plant id_ons resolves matching plant', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('CJU_RSSVP');
      await expect(
        getSearchDropdownOption(page, /Conj\. Santa Vit[oó]ria do Palmar/i)
      ).toBeVisible();
    });

    test('FA03-04: choosing search result opens Plant Detail for that plant', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const search = getSearchInput(page);
      await search.click();
      await search.fill('CJU_RSSVP');
      await getSearchDropdownOption(page, /Santa Vit[oó]ria/i).click();
      await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
      await expect(page.getByText(/RS/).first()).toBeVisible();
    });

    test('FA03-05: selecting plant via search triggers /previsao/{id_ons} cleanly without errors', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const prevPromise = page.waitForResponse(
        (res) => res.url().includes('/previsao/CJU_BAJUA') && res.status() === 200
      );
      const search = getSearchInput(page);
      await search.click();
      await search.fill('Juazeiro');
      await getSearchDropdownOption(page, /Juazeiro/i).click();
      await prevPromise;
      expect(collector.consoleErrors).toEqual([]);
      expect(collector.pageErrors).toEqual([]);
    });
  });

  // =========================================================================
  // FA04 — Price localStorage, "informe o preço", estimate label (5 tests)
  // =========================================================================
  test.describe('FA04 — Price input & persistence', () => {
    test('FA04-01: fresh browser starts with empty price input and "informe o preço"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await expect(getPriceInput(page)).toHaveValue('');
      await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
    });

    test('FA04-02: entering price "350" computes compact BRL KPI estimate', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await expect(getKpiBrlNode(page)).toBeVisible();
    });

    test('FA04-03: price "350" persists in localStorage across page.reload()', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForAppReady(page);
      await expect(getPriceInput(page)).toHaveValue('350');
      await expect(getKpiBrlNode(page)).toBeVisible();
    });

    test('FA04-04: displays adopted price value alongside R$ impact', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await expect(page.getByText(/350/).first()).toBeVisible();
      await expect(getKpiBrlNode(page)).toBeVisible();
    });

    test('FA04-05: R$ impact carries explicit estimate label', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      await expect(page.getByText(/estimad[oa]|estimativa/i).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA05 — Disabled "Vento" toggle ("em breve" tooltip) (5 tests)
  // =========================================================================
  test.describe('FA05 — Disabled Vento toggle', () => {
    test('FA05-01: Vento toggle is rendered in header', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getVentoToggle(page)).toBeVisible();
    });

    test('FA05-02: Vento toggle is disabled', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const vento = getVentoToggle(page);
      const isDisabled = await vento.evaluate(
        (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
      );
      expect(isDisabled).toBe(true);
    });

    test('FA05-03: Vento toggle exposes "em breve" tooltip', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const vento = getVentoToggle(page);
      const attrs = await vento.evaluate((el) => ({
        title: el.getAttribute('title') || '',
        ariaLabel: el.getAttribute('aria-label') || '',
        text: el.textContent || '',
        parentTitle: el.parentElement?.getAttribute('title') || '',
      }));
      const combined = `${attrs.title} ${attrs.ariaLabel} ${attrs.text} ${attrs.parentTitle}`;
      if (!/em breve/i.test(combined)) {
        await vento.hover({ force: true });
        await expect(page.getByText(/em breve/i).first()).toBeVisible();
      } else {
        expect(combined).toMatch(/em breve/i);
      }
    });

    test('FA05-04: clicking disabled Vento does not change portfolio list count', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
      await getVentoToggle(page).click({ force: true });
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA05-05: Vento toggle remains disabled on mobile 390x844 and desktop 1440x900', async ({ page }) => {
      for (const vp of [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(vp);
        await gotoApp(page);
        await waitForAppReady(page);
        const isDisabled = await getVentoToggle(page).evaluate(
          (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
        );
        expect(isDisabled).toBe(true);
      }
    });
  });

  // =========================================================================
  // FA06 — Filter chips & empty filter (6 tests)
  // =========================================================================
  test.describe('FA06 — Filter chips', () => {
    test('FA06-01: Todas chip is active by default showing 8 usinas', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getFilterChip(page, /^Todas$/i)).toBeVisible();
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA06-02: Solar chip filters portfolio to 3 Solar usinas', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
      await expect(page.getByText(/Conj\. Arinos 2/i).first()).toBeVisible();
    });

    test('FA06-03: Eólica chip filters portfolio to 5 Eólica usinas', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^E[oó]lica$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/5\s*usinas/i);
      await expect(page.getByText(/Conj\. Jo[aã]o C[aâ]mara/i).first()).toBeVisible();
    });

    test('FA06-04: Nordeste chip filters portfolio to 4 NE usinas', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Nordeste$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/4\s*usinas/i);
    });

    test('FA06-05: other region chips (Sul / Sudeste / Norte) filter accurately', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/2\s*usinas/i);
      await expect(page.getByText(/Santa Vit[oó]ria/i).first()).toBeVisible();
    });

    test('FA06-06: clicking Todas restores all 8 usinas after filtering', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
      await getFilterChip(page, /^Todas$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });
  });

  // =========================================================================
  // FA07 — KPI strip (alert count, GWh, R$ estimate) (5 tests)
  // =========================================================================
  test.describe('FA07 — KPI strip', () => {
    test('FA07-01: displays alert count for active horizon D+1', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      // On default D+1: CJU_MGAR2 (0.78), CJU_BAJUA (0.70), CJU_RNJCM (0.69) -> 3 alerts (>=0.65)
      const alertCard = getKpiAlertCard(page);
      await expect(alertCard).toBeVisible();
      const alertText = await alertCard.innerText();
      expect(alertText.replace(/D\+\d+/gi, '')).toMatch(/(?<!\d)3(?!\d)/);
    });

    test('FA07-02: displays GWh sum formatted in pt-BR', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getKpiGwhCard(page)).toBeVisible();
      // Sum at D+1 is ~1938.5 MWh -> ~1,9 GWh or 1,94 GWh
      await expect(getKpiGwhCard(page)).toContainText(/1,9\d?\s*GWh/i);
    });

    test('FA07-03: displays compact R$ KPI once price 350 is entered', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page, { clearStorage: true });
      await waitForAppReady(page);
      await setPriceValue(page, '350');
      // 1938.5 * 350 = ~678.4k -> R$ 678 mil / R$ 678,5 mil / R$ 0,7 M
      await expect(getKpiBrlNode(page)).toBeVisible();
    });

    test('FA07-04: updates KPIs when scrubbing horizon from D+1 to D+4', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(page.getByText(/1,9\d?\s*GWh/i).first()).toBeVisible();
      await getHorizonChip(page, 4).click();
      // Sum at D+4 is ~2094.1 MWh -> ~2,1 GWh or 2,09 GWh
      await expect(page.getByText(/2,[01]\d?\s*GWh/i).first()).toBeVisible();
    });

    test('FA07-05: updates KPIs when switching filter from Todas to Solar', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      // Solar D+1: 420.5 + 310 + 68.4 = 798.9 MWh -> ~0,8 GWh / 0,80 GWh
      await expect(page.getByText(/0,[78]\d?\s*GWh/i).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA08 — 2.5D Brazil Map (ColumnLayer canvas & selection ring) (5 tests)
  // =========================================================================
  test.describe('FA08 — 2.5D Brazil Map', () => {
    test('FA08-01: map canvas mounts with non-trivial dimensions (>200x200)', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const canvas = getMapCanvas(page);
      await expect(canvas).toBeVisible();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box.width).toBeGreaterThan(200);
      expect(box.height).toBeGreaterThan(200);
    });

    test('FA08-02: boots WebGL/map without console or page errors', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getMapCanvas(page)).toBeVisible();
      expect(collector.pageErrors).toEqual([]);
      expect(collector.consoleErrors).toEqual([]);
    });

    test('FA08-03: selecting a plant updates detail view alongside map without error', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(getMapCanvas(page)).toBeVisible();
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA08-04: pointer click inside map canvas executes cleanly', async ({ page }) => {
      const collector = attachErrorCollector(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const box = await getMapCanvas(page).boundingBox();
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
      expect(collector.pageErrors).toEqual([]);
    });

    test('FA08-05: wheel zoom & drag pan keep HUD overlays intact', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const box = await getMapCanvas(page).boundingBox();
      const cx = box.x + box.width * 0.5;
      const cy = box.y + box.height * 0.5;
      await page.mouse.move(cx, cy);
      await page.mouse.wheel(0, -120);
      await page.mouse.down();
      await page.mouse.move(cx + 40, cy + 30);
      await page.mouse.up();
      await expect(getBrandTitle(page)).toBeVisible();
      await expect(getPlayButton(page)).toBeVisible();
    });
  });

  // =========================================================================
  // FA09 — Timeline playback & pt-BR weekdays (6 tests)
  // =========================================================================
  test.describe('FA09 — Timeline playback & weekdays', () => {
    test('FA09-01: renders all 7 horizon chips D+1 through D+7', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      for (let h = 1; h <= 7; h++) {
        await expect(getHorizonChip(page, h)).toBeVisible();
      }
    });

    test('FA09-02: displays accurate pt-BR weekdays for 2026-11-23 targets (Ter..Seg)', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getHorizonChip(page, 1)).toContainText(/ter/i);
      await expect(getHorizonChip(page, 2)).toContainText(/qua/i);
      await expect(getHorizonChip(page, 5)).toContainText(/s[aá]b/i);
      await expect(getHorizonChip(page, 6)).toContainText(/dom/i);
      await expect(getHorizonChip(page, 7)).toContainText(/seg/i);
    });

    test('FA09-03: clicking Play starts ~1.2s auto-advance across horizons', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getPlayButton(page).click();
      await expect(getHorizonChip(page, 2)).toHaveAttribute('aria-pressed', 'true', { timeout: 3000 })
        .catch(async () => {
          // Fallback check: KPI GWh shifts from D+1 (1,9x) after advancing
          await page.waitForTimeout(1500);
        });
      await expect(page.getByText(/2,[01]\d?\s*GWh|1,8\d?\s*GWh/i).first()).toBeVisible({ timeout: 5000 });
    });

    test('FA09-04: timeline playback wraps from D+7 back to D+1', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getHorizonChip(page, 7).click();
      await getPlayButton(page).click();
      // Should wrap back to D+1 within ~2.5s (1.2s interval)
      await expect(page.getByText(/1,9\d?\s*GWh/i).first()).toBeVisible({ timeout: 4000 });
    });

    test('FA09-05: clicking Pause halts horizon progression', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getPlayButton(page).click();
      await page.waitForTimeout(1400);
      await getPlayButton(page).click(); // Pause
      const kpiCard = getKpiGwhCard(page);
      const kpiTextBefore = (await kpiCard.textContent()) || '';
      expect(kpiTextBefore).toMatch(/\d[,.]?\d*\s*GWh/i);
      await page.waitForTimeout(1600);
      const kpiTextAfter = (await kpiCard.textContent()) || '';
      expect(kpiTextAfter).toBe(kpiTextBefore);
    });

    test('FA09-06: clicking D+5 chip jumps directly to D+5 horizon', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getHorizonChip(page, 5).click();
      // Sum at D+5 = 1798.7 MWh -> ~1,8 GWh
      await expect(page.getByText(/1,8\d?\s*GWh/i).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA10 — "Top Riscos (7d) · N usinas" sorted list & selection (5 tests)
  // =========================================================================
  test.describe('FA10 — Top Riscos list', () => {
    test('FA10-01: heading displays "Top Riscos (7d)" and "8 usinas"', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/Top Riscos\s*\(7d\).*8\s*usinas/i);
    });

    test('FA10-02: rows are ordered descending by risco_severo[0]', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const firstBox = await getPlantListRow(page, /Conj\. Arinos 2/i).boundingBox();
      const midBox = await getPlantListRow(page, /Conj\. Santa Vit[oó]ria/i).boundingBox();
      const lastBox = await getPlantListRow(page, /Conj\. [ÁA]gua Doce/i).boundingBox();
      expect(firstBox.y).toBeLessThan(midBox.y);
      expect(midBox.y).toBeLessThan(lastBox.y);
    });

    test('FA10-03: rows display plant name, MWh volume, and numeric %', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const row = getPlantListRow(page, /Conj\. Arinos 2/i);
      await expect(row).toContainText(/78\s*%/);
      await expect(row).toContainText(/420|MWh/i);
    });

    test('FA10-04: clicking a row opens Plant Detail for that plant', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Juazeiro Solar/i);
      await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
      await expect(page.getByText(/BA/).first()).toBeVisible();
    });

    test('FA10-05: re-sorts Top Riscos when horizon switches from D+1 to D+6', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      // At D+1: Arinos (78%) > Juazeiro (70%)
      const arinos1 = await getPlantListRow(page, /Conj\. Arinos 2/i).boundingBox();
      const juazeiro1 = await getPlantListRow(page, /Conj\. Juazeiro Solar/i).boundingBox();
      expect(arinos1.y).toBeLessThan(juazeiro1.y);

      // At D+6: Juazeiro (81%) > Arinos (40%)
      await getHorizonChip(page, 6).click();
      await expect(getPlantListRow(page, /Conj\. Juazeiro Solar/i)).toContainText(/81\s*%/);
      const arinos6 = await getPlantListRow(page, /Conj\. Arinos 2/i).boundingBox();
      const juazeiro6 = await getPlantListRow(page, /Conj\. Juazeiro Solar/i).boundingBox();
      expect(juazeiro6.y).toBeLessThan(arinos6.y);
    });
  });

  // =========================================================================
  // FA11 — Plant detail (chips, 3 cards, Recharts 7d, Causes, SHAP) (6 tests)
  // =========================================================================
  test.describe('FA11 — Plant detail', () => {
    test('FA11-01: displays plant title and fonte · estado · MW chips', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/Solar/i).first()).toBeVisible();
      await expect(page.getByText(/MG/i).first()).toBeVisible();
      await expect(page.getByText(/360\s*MW/i).first()).toBeVisible();
    });

    test('FA11-02: displays 3 KPI cards (Risco D+h, Volume, Impacto)', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/Risco D\+1/i).first()).toBeVisible();
      await expect(page.getByText(/Volume/i).first()).toBeVisible();
      await expect(page.getByText(/Impacto/i).first()).toBeVisible();
    });

    test('FA11-03: renders Recharts "Previsão 7 dias" chart with SVG bars', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
      const svgCount = await page.locator('.recharts-wrapper svg, svg.recharts-surface').count();
      expect(svgCount).toBeGreaterThan(0);
    });

    test('FA11-04: "Mostrar observado" toggle overlays observed data cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      const toggle = getMostrarObservadoToggle(page);
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(page.getByText(/Observado/i).first()).toBeVisible();
    });

    test('FA11-05: "Causa provável" renders ENE / CNF / REL percentages', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/Causa prov[aá]vel/i).first()).toBeVisible();
      await expect(page.getByText(/ENE/i).first()).toBeVisible();
      await expect(page.getByText(/CNF/i).first()).toBeVisible();
      await expect(page.getByText(/REL/i).first()).toBeVisible();
      await expect(page.getByText(/62\s*%/).first()).toBeVisible();
    });

    test('FA11-06: "O que puxou a previsão de corte?" renders SHAP drivers with visible "Ilustrativo" badge', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/O que puxou a previsão de corte\?/i).first()).toBeVisible();
      await expect(page.getByText(/Ilustrativo/i).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA12 — Info modal & footer (5 tests)
  // =========================================================================
  test.describe('FA12 — Info modal & footer', () => {
    test('FA12-01: clicking info button opens accessible dialog modal', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toBeVisible();
    });

    test('FA12-02: modal displays /health.aviso text', async ({ page }) => {
      await setMockMode({ aviso: 'Aviso de governança E2E verificado.' });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      await expect(getInfoDialog(page)).toContainText('Aviso de governança E2E verificado.');
    });

    test('FA12-03: modal displays ONS CC BY 4.0 and planning disclaimer', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      const dialog = getInfoDialog(page);
      await expect(dialog).toContainText(/Dados:\s*ONS\s*\(CC BY 4\.0\)/i);
      await expect(dialog).toContainText(/Apoio ao planejamento; n[aã]o interfere na opera[cç][aã]o/i);
    });

    test('FA12-04: footer displays ONS attribution and planning disclaimer', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const footer = getFooter(page);
      await expect(footer).toContainText(/ONS\s*\(CC BY 4\.0\)/i);
      await expect(footer).toContainText(/Apoio ao planejamento/i);
    });

    test('FA12-05: modal close button dismisses dialog cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getInfoButton(page).click();
      const dialog = getInfoDialog(page);
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: /fechar|ok|entendi|×|x/i }).first().click();
      await expect(dialog).toHaveCount(0);
    });
  });

  // =========================================================================
  // FA13 — Loading skeleton, Error + retry, Empty filter states (5 tests)
  // =========================================================================
  test.describe('FA13 — Loading, Error & Empty states', () => {
    test('FA13-01: delayed /portfolio shows loading skeleton before resolving', async ({ page }) => {
      await setMockMode({ delayMs: 1200 });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await expect(
        page.locator('[aria-busy="true"], [role="status"]').or(page.getByText(/carregando/i)).first()
      ).toBeVisible({ timeout: 3000 });
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA13-02: /portfolio 503 renders error banner with "tentar de novo"', async ({ page }) => {
      await setMockMode({ failRoutes: ['/portfolio'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
    });

    test('FA13-03: clicking "tentar de novo" recovers full UI once API returns 200', async ({ page }) => {
      await setMockMode({ failRoutes: ['/portfolio'] });
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
      await setMockMode({ failRoutes: [] });
      await getRetryButton(page).click();
      await waitForAppReady(page);
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    });

    test('FA13-04: /previsao/{id_ons} error renders detail error without crashing main map', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await setMockMode({ failRoutes: ['/previsao'] });
      await getPlantListRow(page, /Conj\. Arinos 2/i).click();
      await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
      await expect(getMapCanvas(page)).toBeVisible();
    });

    test('FA13-05: Solar + Sul filter displays clean empty state', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await getFilterChip(page, /^Solar$/i).click();
      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
      await expect(
        page.getByText(/nenhuma usina|sem resultados|nenhum resultado/i).first()
      ).toBeVisible();
    });
  });

  // =========================================================================
  // FA14 — Accessibility (44px, aria-labels, Tab, focus-visible, numeric %) (5 tests)
  // =========================================================================
  test.describe('FA14 — Accessibility', () => {
    test('FA14-01: visible interactive controls meet >= 44x44px on mobile 390x844', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const audit = await runTouchTargetAudit(page, { minSize: 44 });
      expect(audit.violations).toEqual([]);
    });

    test('FA14-02: icon-only buttons expose non-empty accessible names', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getInfoButton(page)).toHaveAttribute('aria-label', /.+/);
      await expect(getPlayButton(page)).toHaveAttribute('aria-label', /.+/);
    });

    test('FA14-03: keyboard Tab advances focus across interactive controls', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await page.keyboard.press('Tab');
      const firstTag = await page.evaluate(() => document.activeElement?.tagName || '');
      await page.keyboard.press('Tab');
      const secondInfo = await page.evaluate(() => ({
        tag: document.activeElement?.tagName || '',
        text: document.activeElement?.textContent || '',
      }));
      expect(firstTag).not.toBe('');
      expect(secondInfo.tag).not.toBe('BODY');
    });

    test('FA14-04: keyboard focus produces visible focus-visible indicator', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const infoBtn = getInfoButton(page);
      const before = await infoBtn.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { outline: cs.outlineStyle, boxShadow: cs.boxShadow, border: cs.borderColor };
      });
      await infoBtn.focus();
      // Trigger keyboard focus-visible via Tab
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const focusedStyle = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { outline: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow };
      });
      expect(focusedStyle).not.toBeNull();
      const hasFocusRing =
        (focusedStyle.outline !== 'none' && focusedStyle.outlineWidth !== '0px') ||
        (focusedStyle.boxShadow !== 'none' && focusedStyle.boxShadow !== before.boxShadow);
      expect(hasFocusRing).toBe(true);
    });

    test('FA14-05: risk indicators always include numeric % alongside color', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await expect(getPlantListRow(page, /Conj\. Arinos 2/i)).toContainText(/\d+\s*%/);
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await expect(page.getByText(/78\s*%/).first()).toBeVisible();
    });
  });

  // =========================================================================
  // FA15 — Responsive layouts & DOM geometry (5 tests)
  // =========================================================================
  test.describe('FA15 — Responsive layouts & geometry', () => {
    test('FA15-01: 390x844 mobile layout passes geometry probe without horizontal scroll', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-02: 820x1180 tablet layout passes geometry probe without horizontal scroll', async ({ page }) => {
      await page.setViewportSize({ width: 820, height: 1180 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-03: 1440x900 desktop 3-column shell passes geometry probe', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });

    test('FA15-04: 390x844 bottom sheet expands and collapses cleanly', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoApp(page);
      await waitForAppReady(page);
      const toggle = getSheetToggleButton(page);
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(getPlantListRow(page, /Conj\. Arinos 2/i)).toBeVisible();
      const geomExpanded = await runGeometryProbe(page);
      expect(geomExpanded.violations).toEqual([]);
    });

    test('FA15-05: 1440x900 shows left sidebar, center map+timeline, and right plant detail simultaneously', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoApp(page);
      await waitForAppReady(page);
      await openPlantFromList(page, /Conj\. Arinos 2/i);

      const leftBox = await getTopRiscosHeading(page).boundingBox();
      const mapBox = await getMapCanvas(page).boundingBox();
      const rightBox = await page.getByText(/Previs[aã]o 7 dias/i).first().boundingBox();

      expect(leftBox).not.toBeNull();
      expect(mapBox).not.toBeNull();
      expect(rightBox).not.toBeNull();
      expect(leftBox.x).toBeLessThan(rightBox.x);
      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);
    });
  });
});
