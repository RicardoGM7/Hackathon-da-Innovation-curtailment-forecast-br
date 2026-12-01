# HANDOFF — Front-end FullIA Energy (continuar em outra máquina)

Última atualização: 01/12/2026. Trabalho feito pela equipe de agentes (Antigravity/Teamwork). Ela parou no meio da etapa M3 porque a cota de uso acabou.

## Onde está cada coisa
| O quê | Caminho |
|---|---|
| Front-end (React + Vite + TS + Tailwind + TanStack Query + Recharts + MapLibre + deck.gl) | `web/` |
| Testes E2E Playwright (190 testes) + **API mock** na porta 8000 | `e2e/` (ver `e2e/TEST_READY.md`) |
| Prompt aprovado (especificação completa) | `docs/web/PROMPT_APROVADO.md` |
| Plano da equipe (arquitetura, contratos, cores, milestones) | `docs/web/PROJECT_PLAN.md` |
| Imagem de referência (2 telas de celular) | `docs/web/fullia-referencia.jpg` |

> Os documentos antigos citam caminhos `C:\Users\JOAOPAS\...` da máquina anterior. Na máquina nova, use os caminhos relativos acima.

## Status
- [x] **M1** — scaffold, tipos idênticos aos schemas, cliente HTTP tipado, hooks, cores, formatação pt-BR (`ff788d4`)
- [x] **M2** — mapa 2.5D (Carto dark-matter + `ColumnLayer` + anel), Header (busca/flyTo, preço em localStorage, Vento desabilitado "em breve", selo DADOS DEMO), data de replay, chips, KPIs, timeline com play, modal ℹ e rodapé (`3f521a7`)
- [~] **M3** — `TopRiscosList`, `PlantDetail` (3 cards, gráfico 7 dias + "Mostrar observado", causas ENE/CNF/REL), `ShapDrivers` ("Ilustrativo") e testes já commitados (até `ec2c1b2`). **Falta**: a revisão final e o fechamento formal da etapa.
- [ ] **M4** — layouts responsivos: `<768px` com bottom sheet arrastável (peek/expandido), detalhe também em bottom sheet; `768–1023px` mobile com mais espaço; `>=1024px` em 3 colunas (sidebar | mapa + timeline | detalhe). Polimento de acessibilidade (alvos ≥44px, foco visível, aria-labels) e `web/README.md`. **`BottomSheet.tsx` ainda não existe.**
- [ ] **M5** — rodar a suíte E2E completa em 390x844 e 1440x900 (0 erros no console, sem cortes/sobreposição) e `npm run build`.

Último estado verificado: `npm run build` em `web/` **passa**. Há só um aviso de bundle grande (~2,6 MB), que dá para resolver com code-splitting no M5.

## Importante
- **Não existe `api/` nem a branch `feat/api-backend`** no repositório. O front segue os schemas do prompt, e para testar use a API mock em `e2e/mock-api/` (mesmo contrato, porta 8000).
- Branch de trabalho: `jp` (também espelhada em `feat/web-frontend` localmente).

## Como retomar (máquina nova)
```powershell
git clone https://github.com/RicardoGM7/Hackathon-da-Innovation-curtailment-forecast-br.git
cd Hackathon-da-Innovation-curtailment-forecast-br
git checkout jp

# Terminal 1 — API mock (porta 8000)
cd e2e; npm install; npm run start:mock

# Terminal 2 — front-end (http://localhost:5173)
cd web; npm install; npm run dev

# Testes
cd web; npm test            # unitários (vitest)
cd e2e; npm test            # E2E Playwright (usa o Chrome instalado; ou defina $env:E2E_BROWSER_PATH)
```
Requisitos: Node 20+ (foi usado o 26), Git e Google Chrome ou Edge (para os testes E2E).

## Próximo passo sugerido
Abrir o repositório no Antigravity e pedir, por exemplo:
> "Leia HANDOFF.md e docs/web/PROMPT_APROVADO.md e continue do M3 (revisão) → M4 → M5, usando a API mock em e2e/."

(ou usar `/teamwork` com esse pedido).
