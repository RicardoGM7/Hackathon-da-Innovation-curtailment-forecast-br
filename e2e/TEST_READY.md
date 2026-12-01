# E2E Test Suite Ready

## Locations
- **E2E Suite Root**: `C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\e2e-suite`
- **Mock API Server**: `C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\e2e-suite\mock-api\mock-api.mjs`
- **Test Infra Plan**: `C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\.agents\teamwork\TEST_INFRA.md`
- **Playwright Config**: `C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\e2e-suite\playwright.config.mjs`

## Test Runner
- **Start Mock R1 API Server (Terminal 1, port 8000)**:
  ```powershell
  Set-Location 'C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\e2e-suite'
  npm run start:mock
  ```
  (Listens dual-stack on port `8000` by default; override via `$env:MOCK_API_PORT`.)
- **Start Frontend Dev Server (Terminal 2, port 5173)**:
  ```powershell
  Set-Location 'C:\Users\JOAOPAS\.gemini\antigravity\scratch\curtailment-forecast-br\web'
  npm run dev
  ```
- **Run Full E2E Suite against `http://localhost:5173` (Terminal 3)**:
  ```powershell
  Set-Location 'C:\Users\JOAOPAS\.gemini\antigravity\brain\5a2878ef-6d33-4520-a2db-7d1bccbe3209\scratch\e2e-suite'
  npm test
  ```
  (Tier shortcuts: `npm run test:tier1`, `npm run test:tier2`, `npm run test:tier3`, `npm run test:tier4`; Mock API self-test: `npm run test:mock`; Browser/WebGL/CORS/Geometry dry-check: `npm run dry-check`; override target URL via `$env:E2E_BASE_URL`.)
- **Expected**: All **190** Playwright tests across Tiers 1–4 pass with exit code `0`, using system Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`, Edge fallback) and SwiftShader WebGL flags, with zero bundled Playwright browsers downloaded.

## Coverage Summary
| Tier | Count | Description |
|------|------:|-------------|
| 1. Feature Coverage (`tier1-features.spec.mjs`) | 78 | `>= 5` happy/core tests per feature across `FA01–FA15` |
| 2. Boundary & Corner (`tier2-boundaries.spec.mjs`) | 82 | Risk thresholds (`0.39`/`0.40`/`0.69`/`0.70`/`0.00`/`1.00`), price/storage, `Solar+Sul` empty filter, null `observado`, timezone-safe pt-BR weekdays (`America/Sao_Paulo` & `UTC`), `prefers-reduced-motion`, `>=44px` touch targets, breakpoint edges |
| 3. Cross-Feature (`tier3-combinations.spec.mjs`) | 20 | Pairwise combinations (`P1–P20`) across filters, timeline, search, detail, price, replay date, error recovery, keyboard tour |
| 4. Real-World Application (`tier4-scenarios.spec.mjs`) | 10 | Hackathon demo scenarios (`D1–D10`) at `390x844`, `820x1180`, `1440x900` with `0` console/page/5xx errors + `runGeometryProbe` & `runTouchTargetAudit` |
| **Total** | **190** | Plus `10/10` `node:test` R1 Mock API contract self-tests |

## Feature Checklist
| Feature | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---------|:------:|:------:|:------:|:------:|
| FA01. Health & `"DADOS DEMO"` badge | 5 | 5 | ✓ | ✓ |
| FA02. Emission dates (`/datas`, `ultima`, replay) | 5 | 5 | ✓ | ✓ |
| FA03. Search & `flyTo` plant selection | 5 | 5 | ✓ | ✓ |
| FA04. Price `localStorage`, `"informe o preço"`, estimate label | 5 | 7 | ✓ | ✓ |
| FA05. Disabled `"Vento"` toggle (`"em breve"` tooltip) | 5 | 5 | ✓ | ✓ |
| FA06. Filter chips (`Todas`, `Solar`, `Eólica`, `Nordeste`, regions) & empty | 6 | 6 | ✓ | ✓ |
| FA07. KPI strip (alert count, GWh, R$ estimate) | 5 | 6 | ✓ | ✓ |
| FA08. 2.5D Brazil Map (`ColumnLayer` canvas & selection ring) | 5 | 5 | ✓ | ✓ |
| FA09. Timeline playback (~1.2s loop, pause, D+1..D+7 weekday, reduced-motion) | 6 | 6 | ✓ | ✓ |
| FA10. `"Top Riscos (7d) · N usinas"` sorted list & selection | 5 | 5 | ✓ | ✓ |
| FA11. Plant detail (chips, 3 cards, Recharts 7d + `"Mostrar observado"`, causes, SHAP `"Ilustrativo"`) | 6 | 7 | ✓ | ✓ |
| FA12. Info `ℹ` modal & footer (`aviso`, ONS CC BY 4.0, disclaimer) | 5 | 5 | ✓ | ✓ |
| FA13. Loading (skeleton), Error (`"tentar de novo"`), Empty filter states | 5 | 5 | ✓ | ✓ |
| FA14. A11y (`>=44px` touch targets, `aria-label`, `focus-visible`, numeric `%` + color) | 5 | 5 | ✓ | ✓ |
| FA15. Responsive layouts & DOM geometry (`390x844`, `820x1180`, `1440x900`) | 5 | 5 | ✓ | ✓ |

## Pre-Publish Dry-Validation & M5 Integration Notes
- Independently verified before publish: `npm run test:mock` (`10/10` pass), `npx playwright test --list` (`190 tests in 4 files`), `npm run dry-check` (`ALL DRY-VALIDATION CHECKS PASSED` on Chrome `158.0.8127.38`), `Test-Path "$env:LOCALAPPDATA\ms-playwright"` (`False`), Reviewer (`APPROVE`), Challenger (`CONFIRMED`), Forensic Auditor (`CLEAN`).
- **M5 Live Integration Notes** (opaque-box locator adjustments if needed when `web/` is tested live):
  1. If `web/` renders `"D+3"` inside KPI strip text (e.g. `"Alertas D+3"`), relax `getKpiStrip` in `helpers/locators.mjs` from `hasNotText: /D\+3/i` to `hasNotText: /D\+1[\s\S]*D\+7/i`.
  2. If `web/` places `text-overflow: ellipsis` on an inner `<span>` inside `<button>`, extend `runGeometryProbe` to inspect child `span` truncation inside buttons.
  3. If `web/` nests wrapper `<div>`s inside `[role="listbox"]` without `role="option"`, add `role="option"` or widen `getSearchDropdownOption` in `helpers/locators.mjs`.
