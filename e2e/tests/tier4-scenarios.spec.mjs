import { test, expect } from '@playwright/test';
import { resetMock, setMockMode } from '../helpers/mock-client.mjs';
import {
  inspectRowRiskBadgeBuckets,
  runGeometryProbe,
  runTouchTargetAudit,
} from '../helpers/geometry.mjs';
import {
  attachErrorCollector,
  getDemoBadge,
  getFilterChip,
  getFooter,
  getHorizonChip,
  getInfoButton,
  getInfoDialog,
  getKpiBrlNode,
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

function assertCleanTelemetry(collector) {
  expect(collector.consoleErrors).toEqual([]);
  expect(collector.pageErrors).toEqual([]);
  expect(collector.failedRequests).toEqual([]);
  expect(collector.http5xx).toEqual([]);
}

test.describe('Tier 4 — Real-World Hackathon Demo Scenarios (D1–D10, 10 tests)', () => {
  test.beforeEach(async () => {
    await resetMock();
  });

  test('D1: Judge Desktop First Impression (1440x900)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);

    await expect(getDemoBadge(page)).toBeVisible();
    await expect(getMapCanvas(page)).toBeVisible();
    await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();

    await setPriceValue(page, '380');
    await expect(getKpiBrlNode(page)).toBeVisible();
    await expect(page.getByText(/estimad[oa]|estimativa/i).first()).toBeVisible();

    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D2: Judge Mobile Pitch Visual Ref (390x844)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);

    // Peek geometry
    const peekGeom = await runGeometryProbe(page);
    expect(peekGeom.violations).toEqual([]);

    // Expand sheet
    const sheetBtn = getSheetToggleButton(page);
    if (await sheetBtn.isVisible().catch(() => false)) {
      await sheetBtn.click();
    }
    const expandedGeom = await runGeometryProbe(page);
    expect(expandedGeom.violations).toEqual([]);

    // Select >=70% coral plant
    const arinosRow = getPlantListRow(page, /Conj\. Arinos 2/i);
    const buckets = await inspectRowRiskBadgeBuckets(arinosRow);
    expect(buckets).toContain('coral');
    expect(buckets).not.toContain('cyan');
    await openPlantFromList(page, /Conj\. Arinos 2/i);

    await expect(page.getByText(/Risco D\+1/i).first()).toBeVisible();
    await expect(page.getByText(/Causa prov[aá]vel/i).first()).toBeVisible();
    await expect(page.getByText(/Ilustrativo/i).first()).toBeVisible();

    const detailGeom = await runGeometryProbe(page);
    expect(detailGeom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D3: Tablet Companion Demo (820x1180)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 820, height: 1180 });
    await gotoApp(page);
    await waitForAppReady(page);

    await getFilterChip(page, /^Nordeste$/i).click();
    await expect(getTopRiscosHeading(page)).toContainText(/4\s*usinas/i);
    await getHorizonChip(page, 4).click();
    await openPlantFromList(page, /Conj\. Juazeiro Solar/i);
    await expect(page.getByText(/Risco D\+4/i).first()).toBeVisible();

    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D4: Replay Proof "Provar a Previsão" (1440x900 & 390x844)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await gotoApp(page);
      await waitForAppReady(page);

      await selectEmissionDate(page, '2026-11-18');
      await openPlantFromList(page, /Conj\. Arinos 2/i);
      await getMostrarObservadoToggle(page).click();
      await expect(page.getByText(/Observado/i).first()).toBeVisible();

      const geom1 = await runGeometryProbe(page);
      expect(geom1.violations).toEqual([]);

      await selectEmissionDate(page, '2026-11-23');
      const geom2 = await runGeometryProbe(page);
      expect(geom2.violations).toEqual([]);
    }
    assertCleanTelemetry(collector);
  });

  test('D5: Animated Timeline Storytelling (1440x900, America/Sao_Paulo)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);

    await expect(getHorizonChip(page, 1)).toContainText(/ter/i);
    await getPlayButton(page).click();
    await page.waitForTimeout(2600);
    await getPlayButton(page).click(); // Pause

    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D6: Search FlyTo & Reload Persistence (1440x900)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);

    await setPriceValue(page, '420');
    const search = getSearchInput(page);
    await search.click();
    await search.fill('CJU_RSSVP');
    await getSearchDropdownOption(page, /Santa Vit[oó]ria/i).click();
    await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await expect(getPriceInput(page)).toHaveValue('420');

    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D7: Filter Drill-Down & Empty Recovery (390x844 & 1440x900)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await gotoApp(page);
      await waitForAppReady(page);

      await getFilterChip(page, /^Solar$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);

      await getFilterChip(page, /^Sul$|^S$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
      const emptyGeom = await runGeometryProbe(page);
      expect(emptyGeom.violations).toEqual([]);

      await getFilterChip(page, /^Todas$/i).click();
      await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
      const restoredGeom = await runGeometryProbe(page);
      expect(restoredGeom.violations).toEqual([]);
    }
    assertCleanTelemetry(collector);
  });

  test('D8: Governance, Attribution & Roadmap (1440x900 & 390x844)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await gotoApp(page);
      await waitForAppReady(page);

      await expect(getDemoBadge(page)).toBeVisible();
      const vento = getVentoToggle(page);
      const isDisabled = await vento.evaluate(
        (el) => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
      );
      expect(isDisabled).toBe(true);

      await getInfoButton(page).click();
      const dialog = getInfoDialog(page);
      await expect(dialog).toContainText(/ONS\s*\(CC BY 4\.0\)/i);
      await expect(dialog).toContainText(/Apoio ao planejamento/i);
      const modalGeom = await runGeometryProbe(page);
      expect(modalGeom.violations).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(getFooter(page)).toContainText(/ONS\s*\(CC BY 4\.0\)/i);
      const closedGeom = await runGeometryProbe(page);
      expect(closedGeom.violations).toEqual([]);
    }
    assertCleanTelemetry(collector);
  });

  test('D9: Network Outage & Recovery (1440x900)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await setMockMode({ delayMs: 300, failRoutes: ['/portfolio'] });
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);

    await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
    await setMockMode({ delayMs: 0, failRoutes: [] });
    collector.clear();

    await getRetryButton(page).click();
    await waitForAppReady(page);
    await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);

    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    assertCleanTelemetry(collector);
  });

  test('D10: A11y & Reduced Motion Audit (390x844 & 1440x900)', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await gotoApp(page);
      await waitForAppReady(page);

      const touch = await runTouchTargetAudit(page, { minSize: 44 });
      expect(touch.violations).toEqual([]);

      const geom = await runGeometryProbe(page);
      expect(geom.violations).toEqual([]);

      await expect(getPlantListRow(page, /Conj\. Arinos 2/i)).toContainText(/\d+\s*%/);
    }
    assertCleanTelemetry(collector);
  });
});
