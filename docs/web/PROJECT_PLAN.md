# Project: FullIA Energy Web Frontend

## Survey Findings & Critical Repo Note
- **Repository**: `C:\Users\JOAOPAS\.gemini\antigravity\scratch\curtailment-forecast-br`
- **Git state**: `main` and `origin/jp` at `a223947`. `feat/api-backend` does **not** exist on `origin` or locally after `git fetch --all --prune`, and `api/` (`api/schemas.py`, `api/README.md`, `api/main.py`) is **absent** from all branches.
- **Branching rule**: Create `feat/web-frontend` from `main` (`a223947`), make small commits with `jpasx <joaopaulomac16@gmail.com>`, do **not** run `git push`, and warn caller/user that `api/` is absent.
- **Runtime tools**: Node `v26.13.0`, npm `11.20.0`, Google Chrome `158`, Microsoft Edge `158` are available. Standalone Python/uvicorn is not installed on PATH.
- **Visual reference**: `C:\Users\JOAOPAS\.gemini\antigravity\scratch\fullia-referencia.jpg` (outside repo — never commit). Textual specification (`ORIGINAL_REQUEST.md`) prevails wherever it differs from the image.

## Architecture & Code Layout
```
curtailment-forecast-br/
└── web/
    ├── .env.example              # VITE_API_URL=http://localhost:8000
    ├── .gitignore                # node_modules, dist, .env.local, etc.
    ├── index.html                # Inter font, title "FullIA Energy", dark background
    ├── package.json              # React, Vite, TS, Tailwind, TanStack Query, Recharts, MapLibre, deck.gl, Lucide
    ├── README.md                 # Setup, env vars, running with api/ or demo mock, build & test commands
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── main.tsx              # QueryClientProvider + App mount
        ├── index.css             # Tailwind + custom glass/scrollbar/focus-visible/a11y styles
        ├── App.tsx               # App state, query orchestration, responsive shell (<768, 768-1023, >=1024)
        ├── api/
        │   ├── types.ts          # Exact TypeScript interfaces matching R1 API schemas
        │   ├── client.ts         # Typed fetch client using VITE_API_URL (default http://localhost:8000)
        │   └── hooks.ts          # TanStack Query hooks (useHealth, useDatas, usePortfolio, usePrevisao)
        ├── constants/
        │   └── colors.ts         # SINGLE source of truth for risk (<0.40 cyan, 0.40-0.70 amber, >=0.70 coral) & causes (ENE/CNF/REL)
        ├── mocks/
        │   └── drivers.ts        # SHAP drivers mock [{rotulo, impacto}] ("Ilustrativo")
        ├── utils/
        │   ├── dates.ts          # Timezone-safe YYYY-MM-DD parsing & pt-BR weekday calculation
        │   ├── format.ts         # pt-BR numbers, compact BRL estimate formatting, MWh/GWh
        │   └── filters.ts        # Client-side filter & horizon KPI aggregation
        └── components/
            ├── Header.tsx        # Logo Fullia, search autocomplete, price input (localStorage, no default), info btn, disabled Vento toggle ("em breve"), DADOS DEMO badge
            ├── ControlsBar.tsx   # Replay date selector (/datas), filter chips (Todas, Solar, Eólica, Nordeste + dynamic/SIN regions), KPI strip
            ├── BrazilMap.tsx     # MapLibre GL (Carto dark-matter) + deck.gl ColumnLayer + selection ring + flyTo/pitch
            ├── TimelineBar.tsx   # Play/Pause (~1.2s loop, prefers-reduced-motion) + D+1..D+7 chips with pt-BR weekday
            ├── TopRiscosList.tsx # "Top Riscos (7d) · N usinas" sorted list + empty/loading states
            ├── PlantDetail.tsx   # Selected plant header/chips, 3 KPI cards, Recharts 7d chart (+ observado toggle), Causa Provável bar, SHAP drivers
            ├── BottomSheet.tsx   # Mobile (<768) & Tablet (768-1023) draggable peek/expanded sheet
            ├── InfoModal.tsx     # Modal ℹ + Footer attribution (aviso, ONS CC BY 4.0, planning disclaimer)
            └── StatusStates.tsx  # Skeleton loaders, error banner with retry, empty filter state
```

## Feature Inventory
Every Survey feature assigned a milestone (none unassigned):
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Git branch `feat/web-frontend` | Fetch remote, create `feat/web-frontend` from `main`, small commits, warn `api/` missing | M1 | `ORIGINAL_REQUEST.md` Contexto |
| 2 | `web/` scaffold & dependencies | React + Vite + TS + Tailwind + TanStack Query + Recharts + MapLibre + deck.gl + Inter font + `VITE_API_URL` | M1 | R1, R2 |
| 3 | API types, client & hooks | Exact R1 types (`/health`, `/datas`, `/portfolio`, `/previsao/{id_ons}`), typed client, TanStack Query hooks | M1 | R1 |
| 4 | Single color constants file | Risk (`<0.40` cyan, `0.40..0.70` amber, `>=0.70` red/coral) & causes (`ENE` amber, `CNF` blue, `REL` purple) | M1 | R2 |
| 5 | Date, format & SHAP mock utilities | Timezone-safe pt-BR weekday from `data_alvo`, compact BRL formatter, `mocks/drivers.ts` | M1, M3 | R2, R3 |
| 6 | Header & DEMO badge | `Fullia` logo, plant search/flyTo, Price input (no default, `localStorage`), `ℹ` modal trigger, disabled `Vento` (`em breve`), `DADOS DEMO` badge | M2 | R2, R4 |
| 7 | Replay date, filter chips & KPIs | `/datas` selector (default `ultima`), chips `Todas`, `Solar`, `Eólica`, `Nordeste` + other `subsistema` regions, KPI strip (alerts, GWh, R$ / `"informe o preço"`) | M2 | R2, R4 |
| 8 | 2.5D Brazil Map & selection ring | MapLibre Carto dark-matter + deck.gl `ColumnLayer` (height=MWh, color=risk), click select, `flyTo` + pitch + highlight ring | M2 | R1, R2, R3 |
| 9 | Floating Timeline & playback | Play/Pause (~1.2s loop, respects `prefers-reduced-motion`), `D+1..D+7` chips with pt-BR weekday | M2 | R2 |
| 10 | Top Riscos list | `"Top Riscos (7d) · N usinas"` sorted by horizon risk, name + MWh + numeric `%`, click selects plant | M3 | R2, R4 |
| 11 | Plant detail cards & Recharts 7d | Plant title + `fonte · estado · MW` chips, 3 cards (`Risco D+h`, `Volume`, `Impacto`), combo MWh + risk % chart with alert highlight & `"Mostrar observado"` | M3 | R3 |
| 12 | Cause stacked bar & SHAP block | `"Causa provável"` stacked ENE/CNF/REL %, `"Por que a IA alertou? (SHAP)"` from `mocks/drivers.ts` with `"Ilustrativo"` badge | M3 | R3 |
| 13 | Responsive layouts (`<768`, `768-1023`, `>=1024`) | Mobile draggable bottom sheet (peek/expanded), tablet spacious mobile layout, desktop 3-column layout without overlap/clipping | M4 | R4, AC |
| 14 | Modal/Footer, states, A11y & README | `ℹ` modal & footer (`aviso`, ONS CC BY 4.0, disclaimer), R$ estimate labels, skeletons/error+retry/empty states, `>=44px` targets, `focus-visible`, `aria-label`, `web/README.md` | M4 | R1, R4 |
| 15 | E2E & Responsive Verification | Playwright tests (Tiers 1-4 + Tier 5) with mock `:8000` API server at `390x844`, `768x1024`, `1440x900`, `npm run build` | E2E Track & M5 | AC |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Branch, Scaffold, Colors, API Client & Utils | Features #1-#5 (git branch `feat/web-frontend`, `web/` Vite+TS+Tailwind setup, `colors.ts`, `api/types.ts`, `api/client.ts`, `api/hooks.ts`, `dates.ts`, `format.ts`, `filters.ts`, `mocks/drivers.ts`) | none | DONE (`ff788d4`) |
| M2 | Map 2.5D, Header, Filters, KPIs & Timeline | Features #6-#9 (MapLibre + deck.gl `ColumnLayer` + selection ring, Header + Search + Price + Info + disabled Vento + DEMO badge, Date/Filter chips/KPIs, Timeline playback) | M1 | DONE (`3f521a7`) |
| M3 | Top Riscos & Plant Detail (Chart, Causes, SHAP) | Features #10-#12 (Top Riscos list, Plant detail header/3 cards, Recharts 7d combo + `"Mostrar observado"`, stacked cause bar, SHAP `"Ilustrativo"`) | M2 | IN_PROGRESS |
| M4 | Responsive Layouts, Polish, A11y & README | Features #13-#14 (`<768` draggable bottom sheet, `768-1023`, `>=1024` 3-col desktop, Info modal + footer, skeletons/error/empty states, `>=44px` touch targets, `web/README.md`) | M3 | PLANNED |
| E2E | E2E Testing Track (Playwright + Mock `:8000` API) | Feature #15 — Independent opaque-box E2E test suite (Tiers 1-4) + local mock R1 API server for `http://localhost:8000` | M1 (contract) | DONE (`TEST_READY.md`) |
| M5 | Final Verification, Tier 5 Hardening & Whole-Project Audit | Run full E2E suite on `390x844` & `1440x900` (0 console errors, no overlap/clipping), Tier 5 adversarial checks, `npm run build`, whole-project Forensic Audit | M4, E2E (`TEST_READY.md`) | PLANNED |

## Interface Contracts

### API Endpoints & Types (`web/src/api/types.ts`)
- Base URL: `import.meta.env.VITE_API_URL || "http://localhost:8000"`
- `GET /health`: `HealthResponse` `{ fonte_dados: "real" | "demo"; n_ativos: number; aviso: string }`
- `GET /datas`: `DatasResponse` `{ datas: string[]; primeira: string; ultima: string }`
- `GET /portfolio?data_emissao=&fonte=&preco_mwh=&limite=500`: `PortfolioResponse`
  `{ horizontes: number[]; total_mwh_por_horizonte: number[]; total_perda_estimada_reais: number | null; ativos: PortfolioAtivoItem[] }`
  where `AtivoInfo` = `{ id_ons: string; nome: string; fonte: string; estado: string; subsistema: string; latitude: number; longitude: number; potencia_mw: number }`
  and `PortfolioAtivoItem` = `{ ativo: AtivoInfo; risco_severo: number[]; mwh_previsto: number[]; alerta: boolean[] }` (7-element arrays indexed `0..6` for `D+1..D+7`).
- `GET /previsao/{id_ons}?data_emissao=&preco_mwh=`: `PrevisaoResponse`
  `{ ativo: AtivoInfo; total_mwh_previsto: number; total_perda_estimada_reais: number | null; dias: PrevisaoDia[] }`
  where `ObservadoInfo` = `{ houve_corte: boolean; corte_severo: boolean; mwh: number; causa: string | null }`
  and `PrevisaoDia` = `{ data_alvo: string; horizonte: number; prob_corte: number; prob_corte_severo: number; alerta: boolean; mwh_previsto: number; perda_estimada_reais: number | null; causas: { ENE: number; CNF: number; REL: number }; causa_provavel: string; observado: ObservadoInfo | null }`

### Color Constants (`web/src/constants/colors.ts`)
- Risk tiers (`risco_severo`):
  - `< 0.40`: Cyan (`#22D3EE` / `[34, 211, 238]`)
  - `>= 0.40 && < 0.70`: Amber (`#FBBF24` / `[251, 191, 36]`)
  - `>= 0.70`: Coral/Red (`#F87171` / `[248, 113, 113]`)
- Causes:
  - `ENE`: Amber (`#FBBF24`)
  - `CNF`: Blue (`#3B82F6`)
  - `REL`: Purple (`#8B5CF6`)

### SHAP Drivers Mock (`web/src/mocks/drivers.ts`)
- Type: `export interface ShapDriver { rotulo: string; impacto: number; }`
- Component `ShapDrivers` accepts `drivers: ShapDriver[]` and always renders a visible `"Ilustrativo"` badge.

### Visual Identity (`C:\Users\JOAOPAS\.gemini\antigravity\scratch\fullia-referencia.jpg`)
- Deep navy gradient background (`#050C1A` -> `#0C1930`), dark glass cards (`rgba(15, 25, 45, 0.76)` + `backdrop-blur-md` + `1px solid rgba(148, 163, 184, 0.16)`), Inter font, cyan `#22D3EE` accent.
- Textual spec overrides image where they differ (`Vento` toggle disabled with `"em breve"` tooltip; price input no default + `localStorage`; `ℹ` modal; `"DADOS DEMO"` badge; replay date selector; `"Mostrar observado"` toggle; `"Ilustrativo"` badge; R$ estimate labeling).
