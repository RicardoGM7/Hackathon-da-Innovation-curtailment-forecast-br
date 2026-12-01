# FullIA Energy — Front-end Web

Interface web responsiva para o **FullIA Energy** (previsão de risco, volume em MWh e causa de *curtailment* em usinas solares e eólicas do Brasil, de `D+1` a `D+7`), construída em **React + Vite + TypeScript + Tailwind CSS + TanStack Query + Recharts + MapLibre GL JS + deck.gl**.

---

## Pré-requisitos

- **Node.js 20+** (testado com Node 26)
- **API compatível na porta `8000`**:
  - Backend real (`uvicorn api.main:app --reload --port 8000`), **ou**
  - **API mock incluída em `../e2e/`** (implementa exatamente o mesmo contrato `/health`, `/datas`, `/portfolio` e `/previsao/{id_ons}` em modo `"demo"`).

---

## Configuração (`.env`)

Copie `.env.example` para `.env.local` caso precise apontar para outra URL da API:

```powershell
Copy-Item .env.example .env.local
```

Variável suportada:

| Variável | Padrão | Descrição |
|---|---|---|
| `VITE_API_URL` | `http://localhost:8000` | URL base da API REST do FullIA Energy |

---

## Como Rodar em Desenvolvimento

### 1. Subir a API (Terminal 1)

Se estiver usando a API mock incluída no repositório (`e2e/`):

```powershell
cd ..\e2e
npm install
npm run start:mock
```

*(Ou, quando o backend Python `api/` estiver presente: `uvicorn api.main:app --reload --port 8000`.)*

### 2. Subir o Front-end (Terminal 2)

```powershell
cd web
npm install
npm run dev
```

Acesse `http://localhost:5173`.

---

## Scripts Disponíveis (`web/`)

| Comando | Descrição |
|---|---|
| `npm run dev` | Inicia o servidor Vite em modo desenvolvimento (`http://localhost:5173`) |
| `npm run build` | Executa `tsc --noEmit` + build de produção otimizado em `dist/` |
| `npm run preview` | Pré-visualiza o bundle de produção localmente |
| `npm run typecheck` | Verifica apenas os tipos TypeScript (`tsc --noEmit`) |
| `npm test` | Executa a suíte de testes unitários com Vitest |

---

## Testes E2E (Playwright)

Com a API mock (`:8000`) e o front-end (`:5173`) rodando:

```powershell
cd ..\e2e
npm test
```

A suíte executa 190 testes cobrindo funcionalidades, limites, combinações e cenários responsivos (`390x844`, `820x1180`, `1440x900`).

---

## Arquitetura e Decisões

- **Mapa 2.5D (`src/components/BrazilMap.tsx`)**: MapLibre GL JS com estilo Carto Dark Matter (sem chave de API) + deck.gl `ColumnLayer` (altura proporcional a `mwh_previsto`, cor pelo `risco_severo` centralizado em `src/constants/colors.ts`) e anel de destaque ao selecionar usina.
- **Responsividade (`src/App.tsx`, `src/components/BottomSheet.tsx`)**:
  - `< 768px` (mobile) e `768–1023px` (tablet): mapa em tela cheia com timeline flutuante e *bottom sheet* arrastável (`peek` / `expanded`) exibindo **Top Riscos** ou **Detalhes da Usina**.
  - `>= 1024px` (desktop): layout em 3 colunas (sidebar esquerda com controles, KPIs e Top Riscos; mapa 2.5D com timeline no centro; painel de detalhe da usina à direita).
- **Explicabilidade SHAP (`src/mocks/drivers.ts`, `src/components/ShapDrivers.tsx`)**: drivers alimentados por mock tipado com selo visível **`Ilustrativo`**.
- **Governança e Transparência**: selo **`DADOS DEMO`** quando `/health.fonte_dados === "demo"`, valores monetários sempre rotulados como **estimativa** (sem preço padrão, persistido em `localStorage`), modal `ℹ` e rodapé com `aviso`, **Dados: ONS (CC BY 4.0)** e aviso de apoio ao planejamento.
