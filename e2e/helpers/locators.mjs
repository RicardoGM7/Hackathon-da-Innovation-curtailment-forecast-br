/**
 * Strictly opaque-box ARIA / pt-BR locators matching TEST_INFRA.md.
 * Zero coupling to web/src/ internals, React components, or Tailwind classes.
 */

export const E2E_BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:5173';

export function attachErrorCollector(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const http5xx = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    // Only ignore aborted requests from intentional navigation/cancellation; capture real network failures on API/app
    const failureText = req.failure()?.errorText || '';
    if (!failureText.includes('ERR_ABORTED')) {
      failedRequests.push(`${req.method()} ${url}: ${failureText}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      http5xx.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    failedRequests,
    http5xx,
    clear() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      failedRequests.length = 0;
      http5xx.length = 0;
    },
    summary() {
      return {
        consoleErrors: [...consoleErrors],
        pageErrors: [...pageErrors],
        failedRequests: [...failedRequests],
        http5xx: [...http5xx],
      };
    },
  };
}

export function getBrandTitle(page) {
  return page.getByText(/Fullia/i).first();
}

export function getDemoBadge(page) {
  return page.getByText(/DADOS\s+DEMO/i).first();
}

export function getPriceInput(page) {
  return page
    .getByLabel(/pre[cç]o/i)
    .or(page.getByPlaceholder(/pre[cç]o|r\$\s*\/\s*mwh/i))
    .first();
}

export function getSearchInput(page) {
  return page
    .getByRole('combobox', { name: /buscar|usina|pesquis/i })
    .or(page.getByPlaceholder(/buscar|usina|nome|id/i))
    .or(page.getByLabel(/buscar|pesquis/i))
    .first();
}

export function getSearchDropdownOption(page, plantNameRegex) {
  const ariaOption = page.getByRole('option', { name: plantNameRegex });
  const listboxItem = page
    .getByRole('listbox')
    .locator('button, li, a, [role="option"], [role="listbox"] > div')
    .filter({ hasText: plantNameRegex });
  const headerItem = page
    .locator('header')
    .locator('button, li, a, [role="option"]')
    .filter({ hasText: plantNameRegex });
  const searchScopeItem = page
    .locator('div, form, section')
    .filter({ has: getSearchInput(page) })
    .filter({ hasNotText: /Top Riscos/i })
    .last()
    .locator('button, li, a, [role="option"]')
    .filter({ hasText: plantNameRegex });

  return ariaOption.or(listboxItem).or(headerItem).or(searchScopeItem).first();
}

export const KPI_BRL_REGEX =
  /R\$\s*\d[\d.,]*(?:\s*(?:mil|mi|bi|M|B|K))?(?![\d.,]|\s*\/\s*MWh)/i;

export function getKpiStrip(page) {
  return page
    .locator('section, article, div')
    .filter({ hasText: /Alertas/i })
    .filter({ hasText: /GWh/i })
    .filter({ hasNotText: /Top Riscos/i })
    .filter({ hasNotText: /D\+1[\s\S]*D\+7/i })
    .last();
}

export function getKpiAlertCard(page) {
  const alertOnlyCard = page
    .locator('section, article, div, span, p')
    .filter({ hasText: /Alertas/i })
    .filter({ hasText: /\d/ })
    .filter({ hasNotText: /GWh/i })
    .filter({ hasNotText: /Top Riscos/i })
    .filter({ hasNotText: /D\+[2-7]/i })
    .last();
  return alertOnlyCard.or(getKpiStrip(page)).last();
}

export function getKpiGwhCard(page) {
  const gwhOnlyCard = page
    .locator('section, article, div, span, p')
    .filter({ hasText: /GWh/i })
    .filter({ hasText: /\d/ })
    .filter({ hasNotText: /Alertas/i })
    .filter({ hasNotText: /Top Riscos/i })
    .filter({ hasNotText: /D\+[2-7]/i })
    .last();
  return gwhOnlyCard.or(getKpiStrip(page)).last();
}

export function getKpiBrlNode(page) {
  return getKpiStrip(page).getByText(KPI_BRL_REGEX).first();
}

export function getVentoToggle(page) {
  return page
    .getByRole('button', { name: /vento/i })
    .or(page.getByRole('switch', { name: /vento/i }))
    .or(page.locator('[aria-label*="vento" i], [title*="vento" i]'))
    .first();
}

export function getInfoButton(page) {
  return page
    .getByRole('button', { name: /info|sobre|aviso|ajuda|informações|ℹ/i })
    .first();
}

export function getInfoDialog(page) {
  return page.getByRole('dialog');
}

export function getEmissionDateControl(page) {
  return page
    .getByLabel(/data de emiss[aã]o|replay/i)
    .or(page.getByRole('combobox', { name: /data|emiss[aã]o|replay/i }))
    .or(page.locator('select').filter({ hasText: /202\d-\d{2}-\d{2}/ }))
    .first();
}

export async function selectEmissionDate(page, dateStr) {
  const control = getEmissionDateControl(page);
  const tagName = await control.evaluate((el) => el.tagName.toLowerCase());
  if (tagName === 'select') {
    await control.selectOption(dateStr);
    return;
  }
  await control.click();
  await page
    .getByRole('option', { name: new RegExp(dateStr) })
    .or(page.getByText(dateStr, { exact: true }))
    .first()
    .click();
}

export function getFilterChip(page, labelRegex) {
  return page.getByRole('button', { name: labelRegex }).first();
}

export function getMapCanvas(page) {
  return page.locator('.maplibregl-canvas, canvas').first();
}

export function getPlayButton(page) {
  return page
    .getByRole('button', { name: /play|iniciar|reproduzir|pausar|pause|animar/i })
    .first();
}

export function getHorizonChip(page, h) {
  return page.getByRole('button', { name: new RegExp(`D\\+${h}\\b`, 'i') }).first();
}

export function getTopRiscosHeading(page) {
  return page.getByText(/Top Riscos\s*\(7d\)/i).first();
}

export function getPlantListRow(page, plantNameRegex) {
  const semanticRow = page
    .locator('button, a, li, [role="listitem"], [role="button"], [tabindex]')
    .filter({ hasText: plantNameRegex })
    .filter({ hasText: /%|MWh/i })
    .filter({ hasNotText: /Top Riscos/i })
    .filter({ hasNotText: /Previs[aã]o 7 dias/i });

  const divRow = page
    .locator(
      'div:not(button *, a *, li *, [role="listitem"] *, [role="button"] *, [tabindex] *), article:not(button *, a *, li *, [role="listitem"] *, [role="button"] *, [tabindex] *)'
    )
    .filter({ hasText: plantNameRegex })
    .filter({ hasText: /\d+\s*%|MWh/i })
    .filter({ hasNotText: /Top Riscos/i })
    .filter({ hasNotText: /Previs[aã]o 7 dias/i })
    .filter({ hasNotText: /GWh/i })
    .filter({ hasNotText: /D\+[1-7]/i })
    .filter({ hasNot: page.locator('button, a, li, [role="listitem"], [role="button"], [tabindex]') });

  return semanticRow.first().or(divRow.last());
}

export function getMostrarObservadoToggle(page) {
  return page
    .getByRole('switch', { name: /mostrar observado/i })
    .or(page.getByRole('checkbox', { name: /mostrar observado/i }))
    .or(page.getByRole('button', { name: /mostrar observado/i }))
    .or(page.getByLabel(/mostrar observado/i))
    .first();
}

export function getRetryButton(page) {
  return page.getByRole('button', { name: /tentar de novo/i }).first();
}

export function getFooter(page) {
  return page.locator('footer').first();
}

export function getSheetToggleButton(page) {
  return page
    .getByRole('button', { name: /expandir|recolher|ver lista|ver detalhes|top riscos|arrastar|fechar/i })
    .first();
}

let gotoClearCounter = 0;

export async function gotoApp(page, { clearStorage = true, baseUrl = E2E_BASE_URL } = {}) {
  if (clearStorage) {
    const token = `fullia_cleared_${++gotoClearCounter}_${Date.now()}`;
    await page.addInitScript((key) => {
      try {
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, '1');
          localStorage.clear();
        }
      } catch {
        // ignore
      }
    }, token);
  }
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
}

export async function waitForAppReady(page) {
  await getBrandTitle(page).waitFor({ state: 'visible', timeout: 15000 });
  await getTopRiscosHeading(page).waitFor({ state: 'visible', timeout: 15000 });
}

export async function setPriceValue(page, value) {
  const input = getPriceInput(page);
  await input.click();
  await input.fill(String(value));
  await input.blur();
}

export async function openPlantFromList(page, plantRegex) {
  const row = getPlantListRow(page, plantRegex);
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await page.getByText(/Previs[aã]o 7 dias/i).first().waitFor({ state: 'visible', timeout: 10000 });
}

