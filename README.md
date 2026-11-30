# Previsão de Risco de Curtailment (Constrained-off) por Usina

Projeto de IA para prever, com antecedência de **D+1 a D+7**, por usina (ou conjunto/ponto de conexão):
1. **Probabilidade de corte** (classificação binária calibrada)
2. **Volume potencialmente cortado em MWh** (ou fração da geração de referência)
3. **Causa provável do corte** (`REL`, `CNF` ou `ENE`), com explicabilidade via **SHAP**

---

## Mapa de Pastas (onde colocar cada coisa)

Se você vem de Java/Spring Boot, pense nesta estrutura como um projeto organizado por responsabilidade — separando **dados brutos** de **código** e **documentação**:

```text
Fullia/
├── data/
│   ├── raw/                           # <-- COLOQUE AQUI os arquivos baixados (NUNCA altere manualmente)
│   │   ├── ons_constrained_off_eolica/
│   │   ├── ons_constrained_off_solar/
│   │   ├── ons_carga/
│   │   ├── ons_conjuntos_usinas/
│   │   ├── aneel_cadastro/
│   │   └── clima_open_meteo/
│   ├── interim/                       # Tabelas limpas/agregadas geradas por script
│   └── processed/                     # Tabela final (features + alvos) pronta para os modelos
├── docs/
│   ├── dicionarios/                   # <-- COLOQUE AQUI os PDFs de dicionário de dados do ONS/ANEEL
│   ├── fontes_de_dados.md             # Diário das fontes, links e colunas reais confirmadas
│   └── pitch_notas.md                 # Decisões técnicas e argumentos para defender na banca
├── notebooks/                         # Experimentos rápidos e exploração visual (Jupyter)
├── reports/
│   └── figures/                       # Gráficos de métricas, matriz de confusão e SHAP (para o pitch)
├── src/                               # Código Python principal
│   ├── inspect_data.py                # Script para inspecionar colunas reais em data/raw/
│   ├── data/                          # Leitura, padronização e junção das fontes
│   ├── features/                      # Criação de features (seguindo regras anti-vazamento)
│   ├── models/                        # Baselines, LightGBM, calibração, avaliação e SHAP
│   └── utils/                         # Funções auxiliares
├── requirements.txt                   # Bibliotecas Python do projeto
└── README.md
```

---

## Regras de Ouro do Projeto

1. **Nunca alterar arquivos em `data/raw/`:** eles são a fonte da verdade. Toda limpeza acontece por código e salva o resultado em `data/interim/` ou `data/processed/`.
2. **Zero vazamento de dados (data leakage):** para prever o dia $D+h$ a partir do dia $D$, só podem entrar informações conhecidas até o dia $D$ (previsões históricas de clima/carga e histórico de cortes até ontem).
3. **Validação sempre temporal:** treino no passado, validação no período intermediário (onde escolhemos o limiar e calibramos) e teste no futuro. Nunca dividir aleatoriamente.
4. **Foco em falsos positivos:** não usar acurácia como métrica principal. Avaliar precisão, recall, PR-AUC, Brier Score e matriz de confusão (com recall fixo e precisão mínima fixa).

---

## Como preparar o ambiente Python (Windows / PowerShell)

```powershell
# 1. Criar ambiente virtual (equivale a isolar as dependências só neste projeto)
python -m venv .venv

# 2. Ativar o ambiente virtual
.\.venv\Scripts\Activate.ps1

# 3. Instalar dependências
pip install -r requirements.txt

# 4. Inspecionar os arquivos colocados em data/raw/
python src/inspect_data.py
```
