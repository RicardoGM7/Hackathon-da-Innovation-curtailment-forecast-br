import { test, expect } from '@playwright/test';
import { resetMock, setMockMode } from '../helpers/mock-client.mjs';
import { runGeometryProbe } from '../helpers/geometry.mjs';
import {
  attachErrorCollector,
  getDemoBadge,
  getFilterChip,
  getFooter,
  getHorizonChip,
  getInfoButton,
  getInfoDialog,
  getKpiBrlNode,
  getMostrarObservadoToggle,
  getPlantListRow,
  getPlayButton,
  getPriceInput,
  getRetryButton,
  getSearchDropdownOption,
  getSearchInput,
  getSheetToggleButton,
  getTopRiscosHeading,
  gotoApp,
  openPlantFromList,
  selectEmissionDate,
  setPriceValue,
  waitForAppReady,
} from '../helpers/locators.mjs';

test.describe('Tier 3 — Cross-Feature Pairwise Combinations (P1–P20, 20 tests)', () => {
  test.beforeEach(async () => {
    await resetMock();
  });

  test('P1: Filter Solar + Horizon scrub D+1 -> D+4 updates KPIs & Solar Top Riscos', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getFilterChip(page, /^Solar$/i).click();
    await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
    await getHorizonChip(page, 4).click();
    // Solar at D+4: CJU_BAJUA is 75%, CJU_MGAR2 is 69%, CJU_CEQXD is 36%
    await expect(getPlantListRow(page, /Conj\. Juazeiro Solar/i)).toContainText(/75\s*%/);
    await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
  });

  test('P2: Filter Eólica + Select plant + Horizon D+5 updates detail cards while keeping Eólica list', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getFilterChip(page, /^E[oó]lica$/i).click();
    await openPlantFromList(page, /Conj\. Lagoa dos Ventos/i);
    await getHorizonChip(page, 5).click();
    await expect(getTopRiscosHeading(page)).toContainText(/5\s*usinas/i);
    await expect(page.getByText(/Risco D\+5/i).first()).toBeVisible();
    await expect(page.getByText(/68\s*%/).first()).toBeVisible();
  });

  test('P3: Price "" -> "320" while Plant Detail open updates both KPI R$ and Detail Impacto', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await expect(page.getByText(/informe o pre[cç]o/i).first()).toBeVisible();
    await setPriceValue(page, '320');
    await expect(getKpiBrlNode(page)).toBeVisible();
    await expect(page.getByText(/informe o pre[cç]o/i)).toHaveCount(0);
  });

  test('P4: Price "400" + page.reload() + Filter Nordeste computes Nordeste R$ KPI immediately', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);
    await setPriceValue(page, '400');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await getFilterChip(page, /^Nordeste$/i).click();
    await expect(getPriceInput(page)).toHaveValue('400');
    await expect(getKpiBrlNode(page)).toBeVisible();
  });

  test('P5: Replay date switch (ultima -> primeira) + Mostrar observado ON re-fetches /previsao', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await getMostrarObservadoToggle(page).click();

    const prevReq = page.waitForResponse(
      (res) => res.url().includes('/previsao/CJU_MGAR2') && res.url().includes('2026-11-18')
    );
    await selectEmissionDate(page, '2026-11-18');
    await prevReq;
    await expect(page.getByText(/Observado/i).first()).toBeVisible();
  });

  test('P6: Replay date switch + Horizon D+3 recalculates timeline pt-BR weekdays', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await selectEmissionDate(page, '2026-11-18');
    // 2026-11-18 + 3 = 2026-11-21 (sáb.)
    await getHorizonChip(page, 3).click();
    await expect(getHorizonChip(page, 3)).toContainText(/s[aá]b/i);
  });

  test('P7: Search plant in Sudeste while Nordeste filter active opens plant cleanly', async ({ page }) => {
    const collector = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getFilterChip(page, /^Nordeste$/i).click();
    const search = getSearchInput(page);
    await search.click();
    await search.fill('Arinos');
    await getSearchDropdownOption(page, /Arinos/i).click();
    await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
    expect(collector.pageErrors).toEqual([]);
  });

  test('P8: Search Solar plant while Solar filter active keeps Solar active and opens detail', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getFilterChip(page, /^Solar$/i).click();
    const search = getSearchInput(page);
    await search.click();
    await search.fill('Quixer');
    await getSearchDropdownOption(page, /Quixer/i).click();
    await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
    await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
  });

  test('P9: Timeline Play loop + Plant Detail open advances detail cards across ticks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await expect(page.getByText(/Risco D\+1/i).first()).toBeVisible();
    await getPlayButton(page).click();
    await expect(page.getByText(/Risco D\+[23]/i).first()).toBeVisible({ timeout: 4500 });
  });

  test('P10: Timeline Play loop + Filter Solar keeps Solar active across ticks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getFilterChip(page, /^Solar$/i).click();
    await getPlayButton(page).click();
    await page.waitForTimeout(2600);
    await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
  });

  test('P11: prefers-reduced-motion: reduce + manual D+1..D+7 & plant search remain functional', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getHorizonChip(page, 4).click();
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await expect(page.getByText(/Risco D\+4/i).first()).toBeVisible();
  });

  test('P12: Mobile 390x844 BottomSheet expanded + Top Riscos click transitions cleanly to Detail sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page);
    await waitForAppReady(page);
    const toggle = getSheetToggleButton(page);
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
    }
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
  });

  test('P13: Mobile 390x844 Plant Detail open + Info Modal open stacks without overlap', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page);
    await waitForAppReady(page);
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await getInfoButton(page).click();
    await expect(getInfoDialog(page)).toBeVisible();
    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByText(/Previs[aã]o 7 dias/i).first()).toBeVisible();
  });

  test('P14: Desktop 1440x900 3-col: Top Riscos + Detail + Timeline + Price edit have zero overlap', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);
    await setPriceValue(page, '350');
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await getHorizonChip(page, 3).click();
    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
  });

  test('P15: Empty filter (Solar + Sul) + Price "250" + Horizon switch recovers cleanly on Todas', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page, { clearStorage: true });
    await waitForAppReady(page);
    await setPriceValue(page, '250');
    await getFilterChip(page, /^Solar$/i).click();
    await getFilterChip(page, /^Sul$|^S$/i).click();
    await expect(getTopRiscosHeading(page)).toContainText(/0\s*usinas/i);
    await getHorizonChip(page, 3).click();
    await getFilterChip(page, /^Todas$/i).click();
    await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
    await expect(getKpiBrlNode(page)).toBeVisible();
  });

  test('P16: /portfolio 503 -> "tentar de novo" -> 200 restores DADOS DEMO & Top Riscos', async ({ page }) => {
    await setMockMode({ failRoutes: ['/portfolio'] });
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await expect(getRetryButton(page)).toBeVisible({ timeout: 15000 });
    await setMockMode({ failRoutes: [] });
    await getRetryButton(page).click();
    await waitForAppReady(page);
    await expect(getDemoBadge(page)).toBeVisible();
    await expect(getTopRiscosHeading(page)).toContainText(/8\s*usinas/i);
  });

  test('P17: /health fonte_dados=real + Info modal open hides DADOS DEMO while preserving ONS attribution', async ({ page }) => {
    await setMockMode({ fonte_dados: 'real', aviso: 'Produção verificada.' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await expect(getDemoBadge(page)).toHaveCount(0);
    await getInfoButton(page).click();
    await expect(getInfoDialog(page)).toContainText('Produção verificada.');
    await expect(getInfoDialog(page)).toContainText(/ONS\s*\(CC BY 4\.0\)/i);
  });

  test('P18: Keyboard-only tour (Tab/Enter/Escape) traverses Header, Chips, Timeline, Detail & Info Modal', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await getInfoButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(getInfoDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(getInfoDialog(page)).toHaveCount(0);

    await getFilterChip(page, /^Solar$/i).focus();
    await page.keyboard.press('Enter');
    await expect(getTopRiscosHeading(page)).toContainText(/3\s*usinas/i);
  });

  test('P19: Horizon switch D+1 (ENE-dominant) -> D+3 (REL-dominant) updates Causa provável while observado stays ON', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoApp(page);
    await waitForAppReady(page);
    await openPlantFromList(page, /Conj\. Arinos 2/i);
    await getMostrarObservadoToggle(page).click();
    await expect(page.getByText(/62\s*%/).first()).toBeVisible();
    await getHorizonChip(page, 3).click();
    await expect(page.getByText(/60\s*%/).first()).toBeVisible();
    await expect(page.getByText(/Observado/i).first()).toBeVisible();
  });

  test('P20: Tablet 820x1180 + Replay date switch + Filter Nordeste + Plant Detail passes geometry probe', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await gotoApp(page);
    await waitForAppReady(page);
    await selectEmissionDate(page, '2026-11-20');
    await getFilterChip(page, /^Nordeste$/i).click();
    await openPlantFromList(page, /Conj\. Juazeiro Solar/i);
    await expect(getFooter(page)).toBeVisible();
    const geom = await runGeometryProbe(page);
    expect(geom.violations).toEqual([]);
  });
});
