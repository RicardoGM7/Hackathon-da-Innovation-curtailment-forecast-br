# FullIA Energy

**Plataforma de previsão probabilística de *curtailment* (*constrained-off*) para conjuntos solares e eólicos no Brasil — Hoje até `D+7`.**

> **7º lugar geral entre 40 equipes** no **Hackathon da Innovation**  
> **Demo ao vivo:** https://fullia-energy.vercel.app

---

## Sobre o Projeto

No Brasil, parques solares e eólicos frequentemente sofrem **curtailment (*constrained-off*)** — cortes compulsórios de geração determinados pelo ONS mesmo quando há sol ou vento disponíveis, por excesso de oferta energética (`ENE`), segurança operativa da rede (`CNF`) ou gargalos físicos de transmissão (`REL`).

O **FullIA Energy** combina dados públicos oficiais do **ONS** com previsões meteorológicas do modelo global **ECMWF (`ecmwf_ifs025`)** para antecipar **quando**, **quanto** e **por quê** cada conjunto renovável tem risco de sofrer corte nos próximos **8 dias (`Hoje` a `D+7`)**.

---

## Principais Funcionalidades

- **Mapa Interativo 2D/3D do Brasil:** visualização de mais de **230 conjuntos solares e eólicos** com cores por faixa de risco (`Baixo < 40%`, `Atenção 40%–69%`, `Alerta ≥ 70%`), filtros por fonte, região/subsistema e busca rápida por nome ou ID ONS.
- **Timeline (`Hoje` a `D+7`) + Modo Replay Histórico:** permite navegar dia a dia nas previsões ao vivo ou voltar no tempo (janela móvel de 120 datas) para comparar o que o modelo previu com o **observado real do ONS**.
- **Explicabilidade e Causa Provável:** para cada usina-dia, exibe probabilidade de corte severo (`≥ 20%`), volume previsto (`MWh/dia`), distribuição de causas (**ENE**, **CNF**, **REL**) e os principais fatores que aumentaram ou reduziram o risco (**TreeSHAP**).
- **Simulador de Impacto Financeiro:** cálculo em tempo real da perda estimada (`R$`) com base no preço de energia (`R$/MWh`) informado pelo usuário.
- **Fellix AI (Assistente Integrado):** chat em streaming (**SSE**) via **Gemini API** com *function calling* conectado ao portfólio em tempo real e guardrails de escopo.
- **Atualização Diária Automática:** pipeline agendado via **GitHub Actions** que baixa os dados mais recentes do ONS e do Open-Meteo ECMWF todos os dias às **06h15 (BRT)** e atualiza a base servida sem re-treino.

---

## Arquitetura e Stack

```text
GitHub Actions (Cron diário 06h15 BRT · 7 GB RAM)
   ├── Baixa dados recentes do ONS + previsão ECMWF (Open-Meteo)
   ├── Executa inferência rápida V4 (v4_inference_bundle.joblib + TreeSHAP)
   └── Atualiza data/serving/ (janela móvel de 120 datas)
            │
            ▼
Backend FastAPI (Render · ~235 MB RAM)
   ├── ForecastStore colunar em PyArrow (float32/int8, startup < 2s)
   ├── Endpoints REST: /health, /datas, /portfolio, /previsao/{id_ons}
   └── /chat (SSE streaming + Gemini API + function calling)
            │
            ▼
Frontend Web (Vercel · React + TypeScript + Tailwind + MapLibre GL)
```

| Camada | Tecnologias |
|---|---|
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, MapLibre GL, Vitest |
| **Backend e API** | Python 3.12, FastAPI, Uvicorn, PyArrow, Pydantic, Pytest |
| **IA e Machine Learning** | LightGBM, Scikit-Learn (Regressão Logística + Platt Scaling), TreeSHAP, Google Gemini API (`google-genai`) |
| **Automação e Deploy** | GitHub Actions (cron diário), Render (backend), Vercel (frontend) |

---

## Resultados Oficiais do Modelo (`V4 + Detector REL`)

Treinado com **validação estritamente temporal e embargos de 7 dias** (*zero data leakage*), usando previsões meteorológicas arquivadas da **Open-Meteo Previous Runs API** (`ecmwf_ifs025`) — nunca clima observado a posteriori.

### Holdout Final (`08/08/2026` a `23/11/2026` — 100% fora do treino e da validação)

| Fonte | PR-AUC | Precisão @ Recall 70% | Captura Operacional | Brier Score | MAE Volume |
|---|---:|---:|---:|---:|---:|
| **Solar** *(90 ativos)* | **0,8747** | **82,1%** *(alarmes falsos: 17,9%)* | **75,1%** | **0,1708** | **308,4 MWh/dia** |
| **Eólica** *(180 ativos)* | **0,8884** | **86,3%** *(alarmes falsos: 13,7%)* | **80,6%** | **0,1276** | **328,9 MWh/dia** |

- **Redução de falsos positivos no Walk-Forward (4 estações):** **-66,9%** na Solar e **-61,9%** na Eólica vs. baseline de média móvel de 7 dias.
- **Detector Dedicado One-vs-Rest para causa rara `REL` (Eólica):** elevou `PR-AUC REL` em **2,2x** (`0,124 -> 0,269`) e `F1 REL` de `0,000 -> 0,330`.

![Versão Oficial Definitiva — Detector REL e Rigor de Engenharia](reports/figures/11_detector_causa_rel_e_ablacoes.png)

---

## Estrutura do Repositório

```text
Hackathon-da-Innovation-curtailment-forecast-br/
├── .github/workflows/
│   └── daily-forecast.yml       # Cron diário (ONS + ECMWF -> inferência V4 -> push)
├── api/
│   ├── main.py                  # Aplicação FastAPI (REST + SSE)
│   ├── store.py                 # Índice em memória otimizado com PyArrow
│   ├── chat.py                  # Fellix AI (Gemini streaming + tools + guardrails)
│   ├── schemas.py               # Contratos Pydantic
│   └── test_api.py              # Testes de contrato e integração (Pytest)
├── web/
│   ├── src/                     # Frontend React + TypeScript + MapLibre GL
│   └── public/                  # Logos, ícones e vídeo explicativo
├── src/
│   ├── data/                    # Coleta, auditoria e consolidação ONS/ANEEL
│   ├── features/                # Engenharia de features anti-vazamento
│   └── models/                  # Pipeline V4, inferência rápida (live_inference.py) e SHAP
├── data/serving/                # Bundle V4 e previsões servidas pela API
├── reports/                     # Métricas consolidadas e figuras técnicas
└── requirements.txt
```

---

## Como Rodar Localmente

### 1. Backend (FastAPI)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# (Opcional) Para habilitar o Fellix AI, crie um arquivo .env na raiz:
# GEMINI_API_KEY=sua_chave_aqui

uvicorn api.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)

```powershell
cd web
npm install
npm run dev
```

### 3. Testes Automatizados

```powershell
# Backend
pytest api/test_api.py

# Frontend
cd web
npm test -- --run
```

### 4. Atualizar Previsão Diária Manualmente

```powershell
python -m src.models.live_inference
```

---

## Fontes de Dados e Governança

- **ONS Dados Abertos (CC BY 4.0):** Restrição de Operação por *Constrained-off* (Fotovoltaica e Eólica), Relacionamento Usina–Conjunto e Capacidade de Geração.
- **Open-Meteo (`ecmwf_ifs025`):** Previsões meteorológicas globais (radiação solar, nebulosidade e vento a 100 m).
- **Aviso:** O FullIA Energy é uma ferramenta de **apoio ao planejamento** e não interfere na operação do Sistema Interligado Nacional (SIN). Os valores em `R$` são estimativas calculadas a partir do preço informado pelo usuário.
