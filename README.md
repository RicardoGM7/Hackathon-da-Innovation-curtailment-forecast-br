# curtailment-forecast-br

**Previsão de Risco de Curtailment (*Constrained-off*) por Usina no Brasil — Quanto, Quando e Por Quê (`D+1` a `D+7`).**

Projeto de Inteligência Artificial desenvolvido para o **Hackathon da Innovation** usando dados públicos oficiais do **ONS** (32 meses, Abr/2024 a Nov/2026 — **85,3 TWh** de geração renovável cortada em 270 ativos solares e eólicos) combinados com previsões meteorológicas históricas do modelo global **ECMWF (`ecmwf_ifs025`)** sem vazamento de dados.

Para cada usina/conjunto e cada dia de `D+1` a `D+7`, o sistema prevê:
1. **Probabilidade calibrada de corte** (qualquer corte `> 0 MWh` e corte severo `>= 20%` da geração de referência) via **Ensemble enxuto de 2 famílias complementares (`LightGBM + Regressão Logística`)**;
2. **Volume potencialmente cortado em `MWh/dia`** (modelo de 2 etapas: $P(\text{corte}) \times E[\text{MWh} \mid \text{corte} > 0]$);
3. **Causa provável (`ENE`, `CNF` ou `REL`)** com **Detector Dedicado One-vs-Rest para causa rara `REL`** e **explicabilidade por usina-dia via SHAP**.

---

## Resultados Oficiais — Versão Definitiva (`V4 + Detector REL`)

### Walk-Forward nas 4 Estações do Ano (Verão, Outono, Inverno, Primavera — Corte Severo `>= 20%`)

| Fonte | Modelo | PR-AUC Médio | Precisão @ Recall 70% | Precisão Oper. | Recall Oper. | Falsos Positivos (4 est.) | Brier | MAE Volume (MWh/dia) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **Solar** *(90 ativos)* | Baseline Média 7d | 0,5988 | 55,7% | 57,0% | 72,4% | 49.684 | 0,2519 | 339,3 |
| **Solar** *(90 ativos)* | LightGBM (só ONS) | 0,7612 | 68,0% | 67,6% | 72,2% | 33.511 | 0,1970 | 283,0 |
| **Solar** *(90 ativos)* | V3 Ensemble (+ECMWF) | 0,8021 | 74,0% | 75,6% | 64,9% | 20.236 | 0,1778 | 266,3 |
| **Solar** *(90 ativos)* | **V4 Oficial (`LGBM + LogReg`)** | **0,8153** | **74,7%** | **77,9%** | 64,1% | **16.427 (-66,9% vs 7d)** | **0,1773** | **261,1 (-23,0% vs 7d)** |
| **Eólica** *(180 ativos)* | Baseline Média 7d | 0,6248 | 55,9% | 57,9% | 70,2% | 74.454 | 0,1988 | 363,5 |
| **Eólica** *(180 ativos)* | LightGBM (só ONS) | 0,7124 | 64,2% | 64,5% | 69,3% | 54.334 | 0,1714 | 333,3 |
| **Eólica** *(180 ativos)* | V3 Ensemble (+ECMWF) | 0,7962 | 74,7% | 76,8% | 63,3% | 27.355 | 0,1478 | 276,3 |
| **Eólica** *(180 ativos)* | **V4 Oficial (`LGBM + LogReg`)** | **0,8046** | **75,3%** | **77,0%** | **66,8%** | **28.402 (-61,9% vs 7d)** | **0,1443** | **274,7 (-24,4% vs 7d)** |

### Holdout Final (`08/08/2026` a `23/11/2026` — 100% fora do treino e da validação)
- **Solar (90 ativos):** PR-AUC **`0,8747`** | Precisão @ Recall 70% **`82,1%`** *(alarmes falsos: 17,9%)* | Captura operacional **`75,1%`** *(falsos negativos: 24,9%)* | Brier **`0,1708`** | MAE **`308,4 MWh/dia`**.
- **Eólica (180 ativos):** PR-AUC **`0,8884`** | Precisão @ Recall 70% **`86,3%`** *(alarmes falsos: 13,7%)* | Captura operacional **`80,6%`** *(falsos negativos: 19,4%)* | Brier **`0,1276`** | MAE **`328,9 MWh/dia`**.
- **Causa Rara `REL` na Eólica (`5,5%` dos cortes):** Detector dedicado **One-vs-Rest calibrado (LightGBM)** elevou `PR-AUC REL` em **2,2× (`0,124 → 0,269`)**, `F1 REL` de **`0,000` (multiclasse) → `0,330`** (`Precisão 34,9%`, >6× acima do acaso) e `Macro-F1` de **`0,474 → 0,566`**.

![Versão Oficial Definitiva — Detector REL e Rigor de Engenharia](reports/figures/11_detector_causa_rel_e_ablacoes.png)

---

## Metodologia e Rigor Científico

1. **Zero Vazamento de Dados (*Anti-Leakage*):**
   - Validação estritamente temporal em **4 blocos com embargos de 7 dias** (`Treino` → `Val_ES` → `Val_Cal` → `Teste`).
   - Clima obtido via **Open-Meteo Previous Runs API** (`ecmwf_ifs025`, fuso `America/Sao_Paulo`, `D+1` a `D+7` exatos), treinando com a incerteza meteorológica real — nunca com clima observado depois.
   - Todas as escolhas de *half-life* (decaimento temporal), Top-K features, peso do Ensemble, calibração (**Platt Scaling**) e limiares ocorrem **exclusivamente em `Val_Cal`**.
2. **Controle de Falsos Positivos:**
   - Acurácia não é usada como métrica principal. Avaliamos **PR-AUC**, **Precisão @ Recall 70%**, **Brier Score** e **Matriz de Confusão**.
3. **Ablação Empírica e Engenharia Enxuta (só entra o que compensa):**
   - ✅ **Aprovado:** Clima previsto `ECMWF`, clima ponderado pela **Potência Instalada (MW)** por subsistema/SIN, cruzamento histórico **Solar ↔ Eólica**, patamar de 60 dias, decaimento temporal, seleção Top-K, **Ensemble `LightGBM + Regressão Logística`** e **Detector One-vs-Rest para causa rara `REL`**.
   - ❌ **Rejeitado/Descartado após testes:** Carga horária defasada, temperatura prevista nas 8 capitais, pesos artificiais (`balanced`/subamostragem), limiares separados por horizonte (`D+1..2` vs `D+3..7`) e **CatBoost em Ensemble de 3 modelos** (empate técnico de `+0,02 p.p.` na Eólica e `+0,24 p.p.` no Solar custando 4× mais tempo de treino).

---

## Estrutura do Projeto

```text
curtailment-forecast-br/
├── data/
│   ├── raw/                           # Dados brutos imutáveis (ONS + Open-Meteo — fora do Git)
│   ├── interim/                       # Tabelas diárias limpas e cadastro de 271 ativos / 99 clusters
│   └── processed/                     # Bases D+1..D+7 prontas (enxutas V4)
├── docs/
│   ├── dicionarios/                   # Dicionários oficiais do ONS
│   ├── fontes_de_dados.md             # Auditoria completa das fontes e schemas reais
│   └── pitch_notas.md                 # Notas técnicas, ablações e argumentos para a banca
├── reports/
│   ├── official_v4_summary.json       # Resumo consolidado oficial (inclui Detector REL e ablações)
│   └── figures/                       # 11 figuras prontas para apresentação e relatório
├── src/
│   ├── data/                          # Download, auditoria, consolidação diária e geocadastro
│   ├── features/                      # Engenharia de features anti-vazamento
│   └── models/                        # Marco Zero, ablações, pipeline oficial V4 e exportação
├── requirements.txt
└── README.md
```

---

## Como Reproduzir (Windows / PowerShell)

```powershell
# 1. Criar e ativar ambiente virtual Python 3.12
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# 2. Construir features oficiais (a partir das bases base em data/processed/)
python -m src.features.build_round1_features

# 3. Executar avaliação oficial V4 (LightGBM + LogReg + Volume 2 Etapas + Detector REL)
python -m src.models.run_v4_official --fonte SOLAR
python -m src.models.run_v4_official --fonte EOLICA

# (Opcional) Modo rápido apenas no Holdout Final exportando previsões por usina-dia:
python -m src.models.run_v4_official --fonte SOLAR --holdout-only --export-preds
python -m src.models.run_v4_official --fonte EOLICA --holdout-only --export-preds

# 4. Validar Detector REL e gerar Figura 11 consolidada
python -m src.models.export_final_report
```

---

## Fontes de Dados Oficiais
- **ONS Dados Abertos:** Restrição de Operação por *Constrained-off* de Usinas Fotovoltaicas e Eólicas, Relacionamento Usina–Conjunto, Capacidade de Geração e Subestações (`2024-04` a `2026-11`).
- **Open-Meteo (`Previous Runs API`):** Previsões históricas arquivadas do modelo global **`ecmwf_ifs025`** (`D+1` a `D+7`, radiação solar, nebulosidade e vento a 100 m).
