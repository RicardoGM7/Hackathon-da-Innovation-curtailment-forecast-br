# Notas Técnicas para o Pitch (Defesa das Decisões)

Espaço para registrar decisões do projeto e argumentos prontos para responder perguntas da banca e dos professores.

---

## 1. Por que LightGBM (e não Deep Learning ou ARIMA)?
- **Dados tabulares heterogêneos:** mistura clima previsto, carga do subsistema, calendário, histórico de cortes e características da usina/ponto de conexão.
- **Modelo global:** aprende padrões compartilhados entre todas as usinas e vizinhanças ao mesmo tempo.
- **Três saídas na mesma família:** probabilidade (binária), volume (Tweedie ou duas etapas) e causa (multiclasse).
- **Explicabilidade nativa:** `SHAP TreeExplainer` rápido e exato para justificar alertas no painel.
- **Velocidade de iteração:** permite validação *walk-forward* rigorosa e testes de calibração dentro do prazo de 5 dias do MVP.

## 2. Controle de Falsos Positivos (preocupação central)
- Cortes são eventos relativamente raros → acurácia engana (prever "sempre 0" já daria acurácia alta).
- Métricas usadas: **Precisão, Recall, PR-AUC, Brier Score (calibração) e Matriz de Confusão**.
- Comparação justa em dois cenários operacionais:
  - Recall fixo (ex.: 70%) → quantos falsos positivos geramos?
  - Precisão mínima fixa (ex.: 70%) → quantos cortes reais conseguimos antecipar com segurança?
- **Limiar escolhido apenas na validação**, nunca no teste.
- Estratégias de desbalanceamento (sem peso vs. peso na classe rara vs. subamostragem) comparadas separadamente, verificando impacto na calibração.

## 3. Regra Anti-Vazamento (Data Leakage)
- Validação estritamente temporal (passado → futuro).
- Para prever D+h a partir do dia D, o histórico de cortes só olha até D (ou D-1, conforme fechamento do dado) e o clima vem de **previsões históricas** (Open-Meteo Previous Runs / Historical Forecast), nunca do clima medido depois.

## 4. Transparência sobre Limitações de Domínio
- **ENE (energética):** altamente previsível (clima + carga baixa + calendário).
- **CNF (confiabilidade):** previsibilidade intermediária (padrões operativos e carga regional).
- **REL (elétrica / indisponibilidade externa):** congestionamentos recorrentes e manutenções em andamento são capturados pelo histórico/vizinhança; falhas súbitas (ex.: queda inesperada de linha) são intrinsecamente imprevisíveis.

## 5. Resultados Reais — Marco Zero v2 (Solar, 32 meses: Abr/2024 a Nov/2026 — Pegadinhas Corrigidas)

> **Setup v2 (sem vazamento e sem reuso de validação):** 454.839 previsões `D+1` a `D+7` (histórico ONS + vizinhança no ponto de conexão + calendário BR, **ainda sem carga e sem clima**).  
> **Limpeza:** recuperada a causa exata em 46 patamares semi-horários (3 usina-dias) via `num_minutos_*` → **0 inconsistências**.  
> **Divisão temporal em 4 blocos com embargo de `7 + lag_pub` dias:**  
> Treino (`15/04/2024` a `31/01/2026`, 291.483) | Val_ES (`08/02` a `30/04/2026`, 42.931) | Val_Cal (`08/05` a `31/07/2026`, 46.837) | Teste (`08/08` a `23/11/2026`, 62.328).

### 5.1 Contexto nos dados reais
- **85,3 TWh** de geração renovável cortada em 32 meses: **26,2 TWh Solar** (63,1 GWh/mês em abr/24 → 1.654,7 GWh/mês em set/26, 26× maior) + **59,1 TWh Eólica**.
- No período de teste solar (ago–nov/2026), **90,1%** dos usina-dias tiveram corte `> 0 MWh` e **59,8%** tiveram **corte severo (`>= 20%` da geração de referência)**.

### 5.2 Classificação Binária — Corte Severo (`>= 20%` da geração de referência | Teste)
| Modelo | PR-AUC | Brier *(menor = melhor)* | Prob. Média *(Real = 59,8%)* | Recall ≥ 70% → Prec / FP | Precisão ≥ 70% → Rec / FP |
|---|---:|---:|---:|---:|---:|
| Baseline: Igual a ontem | 0,6307 | 0,4211 | 59,8% | 59,8% / 25.028 | 64,8% *(máx)* |
| Baseline: Média 7 dias | 0,6668 | 0,2592 | 60,6% | 62,8% / 19.099 | 14,4% / 1.787 *(prec. 75%)* |
| Regressão Logística | 0,8431 | 0,1834 | 59,9% | 79,6% / 6.707 | 74,6% / 8.320 |
| LightGBM (natural) | 0,8498 | 0,1841 | 58,2% | 75,4% / 9.442 | 79,5% / 10.362 |
| LightGBM (peso classe) | 0,8497 | 0,1864 | 64,4% *(inflada)* | 75,3% / 9.530 | 80,8% / 10.779 |
| LightGBM (subamostragem) | 0,8484 | 0,1860 | 64,3% *(inflada)* | 75,0% / 9.727 | 80,1% / 10.506 |
| **LightGBM (Platt em Val_Cal)** | **0,8498** | **0,1839** | **60,0%** | **75,4% / 9.442** | **79,5% / 10.362** |
| LightGBM (Isotônica em Val_Cal) | 0,8406 | 0,1830 | 60,7% | 75,2% / 9.550 | 78,7% / 9.957 |

- **Prova empírica do ponto do professor:** `peso classe` e `subamostragem` pioram Brier e distorcem probabilidades (`Houve Corte > 0`: Brier piora de `0,0727` no Platt para `0,1015` com peso, derrubando prob. média de `90,1%` real para `75,6%`). **Platt Scaling em `Val_Cal` preserva 100% do PR-AUC** (sem degraus da Isotônica) e entrega o melhor Brier (`0,0727` em Houve Corte e prob. média `60,0%` vs `59,8%` real no Corte Severo).
- **Observação honesta:** sem clima e carga, a Regressão Logística já chega perto do LightGBM (`0,843` vs `0,850`), provando que a engenharia de features explica a maior parte do ganho até aqui — o distanciamento do LightGBM é esperado ao adicionar variáveis não-lineares (Carga + Clima).

### 5.3 Validação Walk-Forward nas 4 Estações do Ano (`lag_pub = 0`)
| Trimestre (Teste) | Taxa Sev. | PR-AUC Base 7d | PR-AUC LightGBM | Ganho PR-AUC | Redução MAE (MWh) |
|---|---:|---:|---:|---:|---:|
| Verão (Dez/25–Fev/26) | 34,7% | 0,4615 | **0,5899** | **+12,84 p.p.** | **-15,23%** |
| Outono (Mar–Mai/26) | 53,7% | 0,6378 | **0,7904** | **+15,26 p.p.** | **-14,06%** |
| Inverno (Jun–Ago/26) | 54,3% | 0,6517 | **0,8339** | **+18,22 p.p.** | **-14,78%** |
| Primavera (Set–Nov/26) | 58,9% | 0,6441 | **0,8344** | **+19,03 p.p.** | **-18,09%** |
| **Média nos 4 trimestres** | — | — | — | **+16,34 p.p.** | **-15,54%** |

### 5.4 Volume Cortado (MWh/dia — volume real único do período em D+1 = `5,15 TWh`)
| Modelo | MAE (MWh/dia) | RMSE (MWh/dia) | Previsto em D+1 (Real = 5,15 TWh) | Erro D+1 (%) |
|---|---:|---:|---:|---:|
| Baseline: Igual a ontem | 489,19 | 865,48 | 5,16 TWh | +0,16% |
| Baseline: Média 7 dias | 403,51 | 678,84 | 5,19 TWh | +0,64% |
| LightGBM (Tweedie p=1.3) | 338,27 | 576,18 | 4,47 TWh | -13,23% |
| **LightGBM (2 Etapas: P × Vol\|corte)** | **326,28 (-19,1% vs 7d)** | **556,07** | **4,79 TWh** | **-7,00%** |

### 5.5 Sensibilidade ao Atraso de Publicação do ONS (`lag_pub = 0` vs `lag_pub = 2 dias`)
- **Cenário Operadora (SCADA, `lag = 0`):** PR-AUC Severo = `0,8498` | Brier = `0,1839` | MAE = `326,28 MWh`
- **Cenário Comercializadora / Portal Aberto (`lag = 2d`):** PR-AUC Severo = `0,8483` (`-0,0015`) | Brier = `0,1840` | MAE = `330,04 MWh` (`+1,15%`)
- **Conclusão de negócio:** o sistema é praticamente imune ao atraso de 2 dias do portal público do ONS!

### 5.6 Causa Provável (`ENE` / `CNF` / `REL`) — Decaimento Temporal + Prior `Val_Cal`
- **Calibração probabilística (para mostrar % por causa no painel):** o decaimento temporal (90d) + ajuste bayesiano de prior em `Val_Cal` reduziu o **Log-Loss em -45%** (de `0,4585` para **`0,2541`**) e elevou o `Weighted-F1` para **`0,9088`** (acima do baseline `0,8949`).
- **Classificação dura (etiqueta única `argmax`):** como `ENE` é 93,9% no teste (vs. 3,2% `CNF` e 3,0% `REL`), o `argmax` puro quase não escolhe `CNF`/`REL` (`Macro-F1 = 0,34` com prior vs. `0,41` sem prior vs. `0,42` no baseline). Essa é a principal tarefa que aguarda **Carga + Clima** para separar `ENE` (sol alto + carga baixa) de `REL`/`CNF`.

### 5.7 Figuras geradas (`reports/figures/`)
- `01_curtailment_evolucao_mensal.png`
- `02_calibracao_e_pr_curve.png`
- `03_desempenho_por_horizonte.png`
- `04_shap_top15_features.png`
- `05_walk_forward_e_lag_ons.png`

---

## 6. Decisões de Engenharia de Dados & Respostas Prontas para a Banca

### 6.1 Por que usar Open-Meteo + modelo europeu (`ecmwf_ifs025`) e não INMET, CPTEC ou NASA?
- **Apesar do nome "europeu", o ECMWF IFS é um modelo GLOBAL:** simula a atmosfera do planeta inteiro (incluindo todo o Brasil, numa grade de ~25 km) usando satélites globais e estações mundiais. É amplamente reconhecido como o **modelo nº 1 do mundo para previsões de médio prazo (D+1 a D+7)** e já é referência diária em geradoras e comercializadoras brasileiras.
- **Por que não as alternativas?**
  - **INMET:** só fornece clima *medido* (observado depois que o dia passou — gera vazamento de dados) e possui falhas frequentes em estações no interior do Nordeste.
  - **NASA POWER / ERA5:** são *reanálises* (reconstruções do clima real depois que aconteceu), não previsões emitidas dias antes.
  - **CPTEC / INPE:** ótimo para previsão operacional, mas não expõe uma API aberta simples com histórico arquivado das previsões antigas separadas por horizonte (`D+1` a `D+7`).
  - **APIs comerciais (Climatempo, Solcast, OpenWeather):** pagas e raramente liberam histórico gratuito de previsões antigas por horizonte.
- **Por que Open-Meteo (`Previous Runs API`) + `ecmwf_ifs025`?**
  1. Gratuito, aberto e reproduzível (sem chave de API).
  2. **Modelo fixo auditado:** testamos `icon_seamless` (que falhou em D+7 com `0/72`), e fixamos **`ecmwf_ifs025`** (100% preenchido de Abr/2024 a Nov/2026) para evitar que o modelo meteorológico mude no meio da série (como ocorreria com `best_match`).
  3. **Alinhado ao fuso do ONS (`America/Sao_Paulo`, UTC-3):** validado com pico de irradiação solar às 12h–13h locais.
  4. Entrega **vento a 100 metros de altura** (altura real de turbinas eólicas, não apenas 10 m) e irradiação solar, **separados pela antecedência exata (`previous_day1..7`)** — treinando o modelo na incerteza real da meteorologia, sem vazamento.
- **E a limitação de quota do plano gratuito?** Só impacta o *download histórico inicial* de 2,5 anos (feito uma única vez e salvo em disco em lotes). Em produção no dia a dia, consultar apenas os próximos 7 dias para os 99 clusters leva ~2 segundos e consome menos de 1% da quota gratuita.

### 6.2 Por que prever no nível da tabela principal do ONS (Conjuntos) e não na `DETAIL`?
- No SIN, o ONS emite e classifica a restrição (`ENE`, `CNF`, `REL`) no nível da unidade operativa (**usina Tipo I/II-B ou Conjunto Tipo II-C**). A tabela `DETAIL` quebra os conjuntos em centenas de usinas internas (567 no solar), mas **não contém** `cod_razaorestricao`, `val_geracaonaorealizadaapurada` nem `id_pontoconexao`.
- Usamos a base oficial `RELACIONAMENTO_USINA_CONJUNTO` do ONS (**100% de cobertura**: 85/85 conjuntos solares e 170/170 eólicos) para ligar cada conjunto aos seus `CEGs` e obter **100% da potência instalada oficial** via `ONS_CAPACIDADE_GERACAO`.

### 6.3 De onde vêm as coordenadas geográficas (Usina vs. Subestação vs. Município)?
- Total transparência via colunas `origem_coordenada` e `granularidade_coordenada` em `data/interim/ativos_cadastro.parquet`:
  - **94,8% (257/271)** vêm da **Subestação do ponto de conexão** (`ONS_SUBESTACAO.parquet`: 87,8% no Solar, 98,3% na Eólica).
  - **5,2% (14/271)** usam o **Município oficial** da subestação/parque (fallback documentado).
  - **Nenhuma é coordenada do centro físico individual da usina** — o que é totalmente adequado porque a grade do modelo `ecmwf_ifs025` tem ~25 km por célula (maior que a distância típica entre um parque e sua subestação coletora).
  - Os 271 ativos foram agrupados em **99 clusters geográficos (~16 km)** para evitar chamadas redundantes.

### 6.4 Por que sincronizar Eólicas em `04/2024–11/2026` (em vez de puxar desde `10/2021`)?
- Alinha perfeitamente Solar, Eólica, Carga e Open-Meteo `Previous Runs` (que inicia em 2024) na mesma janela de 32 meses (2 ciclos completos de safra dos ventos e estações secas/chuvosas).
- Evita poluir o treino com o regime antigo de 2021–2023 (*concept drift* regulatório e operativo).
- Permite usar a mesma divisão temporal e explorar interações cruzadas entre Solar e Eólica no mesmo subsistema (ex.: vento forte no NE pressionando cortes solares no NE).

### 6.5 Rigor Científico: Teste Incremental (Ablação) — Por que rejeitamos Carga Horária Bruta em MW?
- Em vez de misturar todas as fontes "no escuro", adotamos **validação incremental em 4 janelas trimestrais (Walk-Forward)**: só entra no modelo final o bloco que **provar ganho real fora da amostra**.
- Ao adicionar **26 features de Carga Horária defasada em MW absolutos** (`<= data_ult_ons`, zero vazamento) em cima do Marco Zero ONS:
  - A média nos 4 trimestres **piorou levemente**: PR-AUC `0,7630 → 0,7599` (-0,31 p.p.), Precisão @ Recall 70% `68,0% → 67,7%`, Brier `0,1968 → 0,1973` e MAE `283,7 → 288,9 MWh`.
  - **Causa diagnosticada:** o consumo elétrico brasileiro em MW absolutos tem tendência de crescimento ano a ano e varia com ondas de calor; árvores de decisão que criam regras em valores absolutos de MW sofrem *drift* de escala no trimestre seguinte (e o padrão dia útil vs. fim de semana já era capturado pelo calendário).
- **Decisão:** mantivemos o Marco Zero limpo e **rejeitamos as 26 features brutas de carga** — demonstrando à banca disciplina empírica real (não "empilhar variáveis" sem validar).

---

## 7. Resultados Finais Unificados — 100% Solar (90 ativos) + 100% Eólica (180 ativos) com Clima ECMWF

> **Base completa (100% em disco, `0,00%` nulos em radiação e vento 100 m):**  
> `solar_horizon_final.parquet` (**454.839 linhas**, 90 ativos) + `eolica_horizon_final.parquet` (**1.028.426 linhas**, 180 ativos com `>= 14d` de histórico), cobrindo `2024-04-15` a `2026-11-23` (**85,3 TWh** cortados no período).  
> **Clima fixo:** Open-Meteo `Previous Runs API` | `ecmwf_ifs025` | `America/Sao_Paulo` | `D+1` a `D+7` exatos (sem vazamento).  
> **Carga Horária defasada:** rejeitada na ablação nas 4 estações (mesmo reduzida a 4 razões relativas, não melhorou `A` nem `C`).

### 7.1 Placar Final — Walk-Forward nas 4 Estações (Corte Severo `>= 20%` e Volume MWh)

**SOLAR (90/90 ativos — média dos 4 trimestres):**
| Modelo | PR-AUC Médio | Precisão @ Recall 70% *(exata)* | FP Totais *(4 estações)* | Brier Médio | MAE (MWh/dia) |
|---|---:|---:|---:|---:|---:|
| 0: Baseline Média 7d | 0,5988 | 55,7% | 49.684 | 0,2519 | 339,3 |
| A: LightGBM (só ONS) | 0,7612 | 68,0% | 33.511 | 0,1970 | 283,0 |
| C: LightGBM (+ECMWF) | 0,7911 | 72,8% | 23.864 | 0,1828 | **266,3 (-21,5% vs 7d)** |
| C: Reg. Logística (+ECMWF) | 0,7982 | 73,4% | 20.657 | 0,1808 | — |
| **C: Ensemble (LGBM + LogReg)** | **0,8021** | **74,0%** | **20.236 (-59,3% vs 7d)** | **0,1778** | **266,3** |

**EÓLICA (180/180 ativos — média dos 4 trimestres):**
| Modelo | PR-AUC Médio | Precisão @ Recall 70% *(exata)* | FP Totais *(4 estações)* | Brier Médio | MAE (MWh/dia) |
|---|---:|---:|---:|---:|---:|
| 0: Baseline Média 7d | 0,6248 | 55,9% | 74.454 | 0,1988 | 363,5 |
| A: LightGBM (só ONS) | 0,7124 | 64,2% | 54.334 | 0,1714 | 333,3 |
| C: Reg. Logística (+ECMWF) | 0,7782 | 72,1% | 28.326 | 0,1628 | — |
| C: LightGBM (+ECMWF) | 0,7929 | 73,4% | 30.006 | **0,1461** | **276,3 (-24,0% vs 7d)** |
| **C: Ensemble (LGBM + LogReg)** | **0,7962 (+8,4 p.p. vs ONS)** | **74,7% (+10,4 p.p. vs ONS)** | **27.355 (-63,3% vs 7d)** | 0,1478 | **276,3** |

### 7.2 Holdout Final (`08/08/2026` a `23/11/2026` — 100% intocado)
- **Solar (`90` ativos):**
  - *Houve Corte (`> 0`, taxa 90,1%):* Ensemble atingiu **PR-AUC = `0,9716`**, **Brier = `0,0704`**, Prob. Média **`90,0%` vs `90,1%` real**.
  - *Corte Severo (`>= 20%`, taxa 59,8%):* Ensemble atingiu **PR-AUC = `0,8734`**, **Precisão @ Recall 70% = `83,0%`**, Precisão oper. **`80,1%`**, `6.987` FP (`-63,4%` vs Baseline).
  - *Volume:* MAE caiu de `403,5` (Baseline) → `326,1` (ONS) → **`310,0 MWh/dia`** (`-23,2%` vs Baseline).
- **Eólica (`180` ativos):**
  - *Houve Corte (`> 0`, taxa 95,0%):* Ensemble atingiu **PR-AUC = `0,9895`**, **Prec@R70 = `98,5%`**, **Brier = `0,0396`**.
  - *Corte Severo (`>= 20%`, taxa 44,9%):* Ensemble atingiu **PR-AUC = `0,8844`**, **Precisão @ Recall 70% = `85,5%`**, Precisão oper. **`79,4%` com Recall `80,4%`**, **Brier = `0,1298`**, `10.763` FP (`-40,5%` menos FP que sem clima!).
  - *Volume:* MAE caiu de `425,7` (Baseline) → `402,1` (ONS) → **`329,2 MWh/dia`** (`-22,7%` vs Baseline). *(Nota técnica: o objetivo `L1` minimiza o MAE diário mas prevê a mediana condicional, subestimando o somatório agregado em caudas longas — no MVP podemos usar `L2/Tweedie` para soma de portfólio e `L1` para mediana diária.)*

### 7.3 Achados Científicos que Destacam o Projeto na Banca
1. **Descoberta no SHAP (Solar E Eólica):** o **vento a 100 m previsto no subsistema (`sub_vento100m_prev_ms` e `v^3`)** apareceu no Top 3 do SHAP **tanto na Eólica (#2) quanto na Solar (#3/#4)**! Prova empírica de que solares e eólicas disputam a mesma rede/carga no Nordeste — vento forte nas eólicas dispara cortes energéticos nas solares.
2. **Por que o Ensemble (`LightGBM + Regressão Logística`) venceu nas duas fontes:**
   - Na **Solar**, a Logística extrapolou melhor o crescimento de 2026 (`0,798` vs `0,791` do LightGBM).
   - Na **Eólica**, o **LightGBM venceu a Logística** (`0,793` vs `0,778` e Brier `0,146` vs `0,163`) graças às relações não-lineares da curva de vento ($v^3$) e gargalos por `id_pontoconexao`.
   - Combinando os dois com peso escolhido **apenas em `Val_Cal`**, o **Ensemble venceu todos os modelos individuais na média das 4 estações em Solar (`0,802`) e em Eólica (`0,796`)!**
3. **Transparência na Causa (`ENE` / `CNF` / `REL`):**
   - Na **Eólica** (onde `CNF` = 12,8% e `REL` = 5,5% no teste), o LightGBM acertou muito bem **`ENE` (`F1 = 0,902`)** e **`CNF` (`F1 = 0,606`)**.
   - Porém, para **`REL` (falhas/manutenções na transmissão, ~3–5%)**, o `argmax` puro multiclasse tende a `0%`, enquanto o baseline *"última causa"* capturou persistência de manutenções multi-dia (`REL F1 = 0,374` na Eólica). No MVP, usar classificadores **One-vs-Rest com limiar calibrado para `REL`** (em vez de `argmax` puro) + exibir as **probabilidades das 3 causas** resolve esse gargalo.

### 7.4 Exemplos Individuais Reais de Explicação SHAP (para o mock do painel no pitch)
- **Solar:** *Conj. Arinos 2 500 kV (MG)* | `D+1` para `20/09/2026` (domingo) → Risco **`95,7%`** | Previsto `4.305 MWh` (Real `7.679 MWh`, `ENE`) | Drivers SHAP: padrão de fim de semana (`+1,30`), domingo (`+0,50`), 9 dias consecutivos de corte (`+0,09`).
- **Eólica:** *Conj. Santa Vitória do Palmar (RS)* | `D+1` para `15/08/2026` → Risco **`96,0%`** | Previsto `2.697 MWh` (Real `13.055 MWh`, `REL`) | Drivers SHAP: histórico recente 7d = 100% (`+0,53`), **vento previsto a 100 m = `9,3 m/s` (`+0,43`)**, corte de ontem (`+0,24`).

### 7.5 Catálogo Completo das 11 Figuras Prontas (`reports/figures/`)
1. `01_curtailment_evolucao_mensal.png` — Evolução do curtailment solar (`Abr/24–Nov/26`, 26× de crescimento)
2. `02_calibracao_e_pr_curve.png` — Curva PR e Calibração (Platt vs. pesos distorcidos)
3. `03_desempenho_por_horizonte.png` — Estabilidade `D+1` a `D+7` (PR-AUC e MAE MWh)
4. `04_shap_top15_features.png` — SHAP Marco Zero Solar
5. `05_walk_forward_e_lag_ons.png` — Walk-Forward 4 estações + sensibilidade `lag 0` vs `lag 2` ONS
6. `06_ablacao_ons_carga_clima.png` — **Ablação 100% Solar** (Baseline → ONS → +ECMWF → Ensemble)
7. `07_shap_modelo_completo.png` — **SHAP 100% Solar** (destaque do Clima ECMWF em verde)
8. `08_eolica_ablacao_4_estacoes.png` — **Ablação 100% Eólica** (Baseline → ONS → +ECMWF → Ensemble)
9. `09_eolica_shap_top15.png` — **SHAP 100% Eólica** (vento a 100 m e ponto de conexão no topo)
10. `10_rodada1_ganhos_solar_eolica.png` — **Consolidação V4 / Rodada 1** (evolução completa, salto no Verão e queda de falsos positivos)
11. `11_detector_causa_rel_e_ablacoes.png` — **Versão Oficial Definitiva (Opção 1)** (salto de 2,2× na causa rara `REL`, justificativa de custo×benefício descartando Temperatura e CatBoost, e taxas reais do Holdout)

---

## 8. Versão Oficial Consolidada — V4 (Rodada 1: Solar + Eólica)

> **Arquivos oficiais:** `data/processed/solar_horizon_r1.parquet` (`454.839 × 148`, `0%` nulos), `data/processed/eolica_horizon_r1.parquet` (`1.028.426 × 148`, `0%` nulos), `src/models/run_v4_official.py` e `reports/official_v4_summary.json`.

### 8.1 O que entrou na V4 (validado em ablação nas 4 estações) vs. o que foi descartado
- **Aprovado (entrou na V4 Oficial):**
  1. **24 novas features físicas (sem dados externos novos):** clima previsto ponderado pela **Potência Instalada (MW)** por subsistema e SIN + **cruzamento histórico Solar ↔ Eólica** (`<= data_ult_ons`, zero vazamento) + patamar estrutural de 60 dias. Foi o maior motor de ganho da rodada.
  2. **Decaimento temporal (`half-life` escolhido apenas em `Val_Cal`):** dá mais peso aos meses recentes nos folds com mudança de regime (Verão/Outono/Primavera) e mantém peso uniforme nos períodos estáveis.
  3. **Seleção de features Top-K por gain (escolhida apenas em `Val_Cal`):** reduz ruído quando há menos histórico (ex.: Verão, `K=35` no Solar e `K=55` na Eólica).
  4. **Ensemble LightGBM + Regressão Logística calibrado por Platt Scaling em `Val_Cal`.**
- **Descartado (removido por ablação):**
  - **Limiar separado por horizonte (`D+1..2` vs `D+3..7`):** empate técnico exato (`16.495` vs `16.427` FP no Solar; `28.377` vs `28.402` FP na Eólica) → descartado por simplicidade.
  - **Carga horária defasada** e **pesos artificiais de classe (`balanced`/subamostragem):** já descartados nas rodadas anteriores por piorarem PR-AUC/Brier.

### 8.2 Placar Consolidado V4 — Média das 4 Estações (Walk-Forward, Corte Severo `>= 20%`)
| Fonte | Etapa | PR-AUC Médio | Precisão @ Recall 70% | Precisão Oper. | Recall Oper. | FP Totais (4 est.) | Brier | MAE (MWh/dia) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **Solar** | Baseline Média 7d | 0,5988 | 55,7% | 57,0% | 72,4% | 49.684 | 0,2519 | 339,3 |
| **Solar** | V3 Ensemble (+ECMWF) | 0,8021 | 74,0% | 75,6% | 64,9% | 20.236 | 0,1778 | 266,3 |
| **Solar** | **V4 Oficial (Rodada 1)** | **0,8153 (+1,32 p.p.)** | **74,7%** | **77,9%** | 64,1% | **16.427 (-18,8% vs V3 / -66,9% vs 7d)** | **0,1773** | **261,1 (-23,0% vs 7d)** |
| **Eólica** | Baseline Média 7d | 0,6248 | 55,9% | 57,9% | 70,2% | 74.454 | 0,1988 | 363,5 |
| **Eólica** | V3 Ensemble (+ECMWF) | 0,7962 | 74,7% | 76,8% | 63,3% | 27.355 | 0,1478 | 276,3 |
| **Eólica** | **V4 Oficial (Rodada 1)** | **0,8046 (+0,84 p.p.)** | **75,3%** | **77,0%** | **66,8% (+3,5 p.p.)** | 28.402 (-61,9% vs 7d) | **0,1443** | **274,7 (-24,4% vs 7d)** |

### 8.3 Holdout Final (`08/08/2026` a `23/11/2026`) — V4 Oficial
- **Solar (90 ativos):** PR-AUC **`0,8747`**, Precisão @ Recall 70% **`82,1%`**, Brier **`0,1708`**, MAE **`308,4 MWh/dia`**, Erro agregado `D+1` **`-12,0%`** (antes `-14,6%`).
- **Eólica (180 ativos):** PR-AUC **`0,8884`**, Precisão @ Recall 70% **`86,3%`** *(taxa de alarme falso de apenas 13,7%!)*, Precisão oper. **`79,6%`** com Recall **`80,6%`**, `10.644` FP, Brier **`0,1276`**, MAE **`328,9 MWh/dia`**.
- **Destaque de robustez sazonal:** no **Verão** (a estação mais difícil nas duas fontes), o Ensemble V4 subiu **+4,7 p.p.** de PR-AUC no Solar (`0,6658 → 0,7127`; LightGBM `+7,1 p.p.`) e **+2,2 p.p.** na Eólica (`0,7718 → 0,7940`; LightGBM `+3,2 p.p.`).

### 8.4 Números-chave atualizados para o Pitch (5 minutos)
- **Problema (ONS, Abr/2024–Nov/2026):** **85,3 TWh** cortados (**26,2 TWh** Solar + **59,1 TWh** Eólica); crescimento de **+280% (3,8×)** no Solar e **+177% (2,8×)** no total comparando Abr–Out/2024 vs. Abr–Out/2026.
- **Resultado da IA (V4 Definitiva — LightGBM + Regressão Logística + Detector `REL`):** **PR-AUC > 0,80** na média das 4 estações em **Solar (`0,815`) e Eólica (`0,805`)**, atingindo **75% a 86% de precisão** nos alertas de corte severo (reduzindo **62% a 67% dos falsos positivos** vs. Baseline 7d). No Holdout Final recente, captura **75% a 81% dos cortes reais** (falsos negativos entre **19% e 25%**), reduz o erro de volume em **~23%–24%** e eleva a detecção da causa rara `REL` na Eólica de **0% → 34,9% de precisão** (`PR-AUC 2,2×`, `F1 = 0,330`).

---

## 9. Decisões da Rodada 2 — Arquitetura Enxuta Definitiva (Opção 1)

> **Arquivos oficiais:** `src/models/run_v4_official.py`, `reports/official_v4_summary.json` e `reports/figures/11_detector_causa_rel_e_ablacoes.png`.

### 9.1 O que entrou e o que descartamos na Rodada 2 (Rigor de Engenharia)
- ✅ **Aprovado — Detector Dedicado One-vs-Rest para Causa Rara `REL` (usando o próprio LightGBM + Platt em `Val_Cal`, base enxuta V4):**
  - **Eólica (`REL = 5,47%`, 5.964 eventos no Holdout Final):** `PR-AUC REL` saltou **2,2× (`0,1243 → 0,2694`)**, **`F1 REL` binário foi de `0,0000` (multiclasse V3) para `0,3296`** (`Precisão = 34,9%` — mais de 6× acima da taxa base de 5,5% — e `Recall = 31,2%`), e `Macro-F1` das 3 causas subiu **+9,1 p.p. (`0,4743 → 0,5655`)**.
  - **Solar (`REL = 2,97%`):** `PR-AUC REL = 0,0269` — comprovação empírica transparente de que desligamentos externos pontuais no Solar não possuem sinal climático/sazonal prévio em `D+1..D+7`.
- ❌ **Descartado por Custo × Benefício — CatBoost no Ensemble 3 Famílias:**
  - Testamos adicionar CatBoost (`LightGBM + CatBoost + LogReg`). Na **Eólica** (70% de todo o curtailment do país), o ganho foi literalmente **`+0,02 p.p.` de PR-AUC (`0,8046 → 0,8048`)**; no **Solar**, apenas **`+0,24 p.p.` (`0,8138 → 0,8162`)** — custando **4× mais tempo de treino na CPU** e mais **100 MB de dependência**.
  - **Decisão madura de engenharia:** mantemos o Ensemble enxuto de **2 famílias realmente distintas (`LightGBM` não-linear + `Regressão Logística` linear)** — muito mais rápido, leve e fácil de manter em produção.
- ❌ **Rejeitado por Ablação — Temperatura prevista nas 8 capitais (12 features CDD/anomalia):**
  - Baixada via Open-Meteo `ecmwf_ifs025` (`0,00%` nulos), mas **piorou a média das 4 estações e o MAE** tanto no Solar quanto na Eólica. Descartada para manter o pipeline limpo. *(Nota técnica: curiosamente, a temperatura ajudou apenas a separar `ENE` de `REL` no classificador de causa da Eólica, ficando como melhoria futura opcional.)*

### 9.2 Histórico Completo de Rigor Empírico (5 Hipóteses Testadas e Rejeitadas)
Para defender na banca que o projeto seguiu ciência de dados e engenharia de software rigorosas:
1. ❌ **Carga horária defasada** (26 features MW e 4 razões) → piorou PR-AUC e MAE nas 4 estações.
2. ❌ **Pesos artificiais (`balanced`) e subamostragem** → distorceram probabilidades e pioraram Brier.
3. ❌ **Limiares separados por horizonte (`D+1..2` vs `D+3..7`)** → empate técnico exato; descartado por simplicidade.
4. ❌ **Temperatura prevista nas 8 capitais** → piorou a média anual das 4 estações e o MAE.
5. ❌ **CatBoost em Ensemble de 3 modelos** → empate técnico na Eólica (`+0,02 p.p.`) e ganho marginal no Solar (`+0,24 p.p.`) custando 4× mais tempo de treino.
