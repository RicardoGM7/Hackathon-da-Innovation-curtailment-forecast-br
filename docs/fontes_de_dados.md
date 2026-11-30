# Fontes de Dados — Rastreamento e Colunas Reais

> **Regra:** Não inventar nomes de colunas. Preencher cada tabela somente após abrir o arquivo real ou o PDF do dicionário de dados correspondente.

---

## 1. Constrained-off — Eólicas (ONS)
- **Pasta local:** `data/raw/ons_constrained_off_eolica/`
- **Arquivos inspecionados:** 32 arquivos `.parquet` (`RESTRICAO_COFF_EOLICA_2024_04.parquet` até `2026_11.parquet`)
- **Dicionário (JSON):** `docs/dicionarios/DicionarioDados_RestricaoContrainedoff_UsiEolicas.json`
- **URL no portal ONS:** `https://dados.ons.org.br/dataset/restricao_coff_eolica_usi`
- **Status:** `[x] Baixado (32 meses: 2024-04 a 2026-11)` / `[x] Auditado com src/data/audit_new_sources.py`
- **Consistência de schema:** **100% consistente** nos 32 arquivos e **idêntico ao Solar** (exatamente as mesmas 24 colunas).
- **Período coberto:** `2024-04-01 00:00:00` até `2026-11-23 23:30:00` (**967 dias**, **7.199.568 linhas** semi-horárias, **149.991 usina-dias**).
- **Entidade (chave):** `id_ons` — **181 entidades únicas** (`170` conjuntos + `11` usinas individuais), **73 pontos de conexão** (0% nulos), nos 4 subsistemas (`NE`, `S`, `N`, `SE`) e 10 estados (RN, BA, CE, RS, PI, PB, PE, SC, MA, MG).
- **Volume e taxa de eventos (149.991 usina-dias):**
  - Energia eólica total cortada: **59.096.807,1 MWh (~59,10 TWh)** — somando Solar + Eólica = **~85,3 TWh** em 32 meses.
  - `houve_corte (>0 MWh)`: **74,43%**
  - `corte_severo (>=20% da ref.)`: **32,47%**
- **Causas predominantes (dias com corte):** **`ENE` 63,12%**, **`CNF` 29,64%**, **`REL` 7,24%**, `PAR` 0%.

---

## 2. Constrained-off — Fotovoltaicas / Solares (ONS)
- **Pasta local:** `data/raw/ons_constrained_off_solar/`
- **Arquivos inspecionados:** 32 arquivos `.parquet` (`RESTRICAO_COFF_FOTOVOLTAICA_2024_04.parquet` até `2026_11.parquet`)
- **Dicionário (JSON):** `docs/dicionarios/DicionarioDados_RestricaoContrainedoff_UsiFotovoltaica.json`
- **URL no portal ONS:** *(colar aqui)*
- **Status:** `[x] Baixado (32 meses: 2024-04 a 2026-11)` / `[x] Auditado com src/data/audit_solar.py`
- **Consistência de schema:** **100% consistente** nos 32 arquivos (exatamente as mesmas 24 colunas).
- **Período coberto:** `2024-04-01 00:00:00` até `2026-11-23 23:30:00` (**967 dias**, **3.192.336 linhas** semi-horárias, **66.507 usina-dias**, 100% com os 48 patamares completos).
- **Granularidade temporal:** **semi-horária** (patamares de 30 minutos = 0,5 h; 48 registros/dia por entidade)
- **Entidade (chave):** `id_ons` — **90 entidades únicas** (cresceu de 57 em abr/2024 para 84 em nov/2026), sendo **85 conjuntos de usinas** (`ceg = "-"`) e **5 usinas individuais** com CEG. Subsistemas `NE` e `SE`, 10 estados (MG, BA, CE, PI, RN, SP, PE, PB, GO, MS).
- **Ponto de conexão já incluído:** `id_pontoconexao` e `nom_pontoconexao` têm **0,00% de nulos** em todos os 32 meses (**69 pontos únicos**).
- **Colunas reais confirmadas (24 colunas):**
  - Identificação/localização: `id_subsistema`, `nom_subsistema`, `id_estado`, `nom_estado`, `nom_usina`, `id_ons`, `ceg`, `id_pontoconexao`, `nom_pontoconexao`, `nom_agenteoperador`
  - Tempo: `din_instante`
  - Geração e disponibilidade (em MWmed): `val_geracao`, `val_geracaolimitada` (nulo quando não há limitação; 0 quando ordem de desligamento/injeção nula), `val_disponibilidade`, `val_geracaoreferencia`, `val_geracaoreferenciafinal`, `val_geracaonaorealizadaapurada` (GNRa)
  - Classificação e duração da restrição: `cod_razaorestricao`, `cod_origemrestricao` (`LOC` ou `SIS`), `dsc_restricao` (disponível a partir de set/2025), `num_minutos_rel`, `num_minutos_cnf`, `num_minutos_ene`, `num_minutos_restricao`
- **Como calcular o corte em MWh (validado nos 32 meses):**
  - `val_geracaonaorealizadaapurada` (GNRa) bate exatamente com `max(0, val_geracaoreferencia - val_geracao)` em todas as 809.182 linhas com restrição (**diferença máxima = 0,000000 MWmed**).
  - Conversão para energia no patamar semi-horário: **`corte_mwh = val_geracaonaorealizadaapurada * 0.5`** (somar ao longo do dia por `id_ons`).
  - Energia solar total cortada nos 32 meses: **26.204.068,3 MWh (~26,2 TWh)** — saltando de **63,1 GWh/mês** (abr/2024) para **1.654,7 GWh/mês** (set/2026).
- **Taxa de eventos (66.507 usina-dias):**
  - `houve_limite` (qualquer ordem): **77,79%**
  - `houve_corte` (`corte_mwh > 0`): **71,25%** (variando de **11,0%** em abr/2024 até **95,8%** em jul/2026)
  - Corte >= 5% da geração de referência: **61,91%**
  - Corte >= 10% da geração de referência: **55,46%**
  - Corte severo (>= 20% da geração de referência): **44,42%** (de 6,7% em abr/2024 até 73,3% em ago/2025)
  - Dias com >1 causa no mesmo dia (entre dias com corte): **24,98%**
- **Distribuição da causa predominante (por MWh cortado no dia, onde `corte_mwh > 0`):**
  - **`ENE`:** 73,77% (34.957 usina-dias)
  - **`CNF`:** 20,21% (9.578 usina-dias) — *alta em jul–out/2024 e jul/2025–jan/2026; caiu fortemente a partir de mar/2026*
  - **`REL`:** 6,02% (2.851 usina-dias) — *picos marcantes em jan–fev/2025 (332 e 576 usina-dias) e jun/2026 (234)*
  - **`PAR`:** 0% (0 usina-dias)

---

## 3. Carga por Subsistema (ONS) — Diária e Horária
- **Pasta local:** `data/raw/ons_carga/`
- **Arquivos Diários:** `CARGA_ENERGIA_2024.parquet`, `2025`, `2026` (4.232 linhas, 0% nulos, `01/01/2024` a `23/11/2026`)
- **Arquivos Horários:** `CURVA_CARGA_2024.parquet`, `2025`, `2026` (**101.568 linhas**, 0% nulos, `01/01/2024 00:00` a `23/11/2026 23:00`, 4 subsistemas)
- **Dicionários (JSON):** `DicionarioDados_Carga_Energia_Diaria.json`, `DicionarioDados_CurvaCarga.json`
- **URLs no portal ONS:** `https://dados.ons.org.br/dataset/carga-energia` e `https://dados.ons.org.br/dataset/curva-carga`
- **Status:** `[x] Baixado (2024–2026)` / `[x] Validado (sem integração ainda)`
- **Validação cruzada:** média diária da Curva Horária bate com a Carga Diária com **diferença mediana = `0,000%` e P95 = `0,000%`** nos 4.232 pares!
- **Atenção de tipo detectada:** em `CURVA_CARGA_*.parquet`, `val_cargaenergiahomwmed` vem armazenado como `string` → obrigatório converter com `pd.to_numeric`.
- **Regra anti-vazamento:** como é carga *verificada*, na previsão para `data_alvo = data_emissao + h` só podemos usar valores até `data_ult_ons` (ex.: carga média e carga diurna 10h–16h de ontem, média 7d/30d e padrão por dia da semana).

---

## 4. Relacionamento Conjuntos ↔ Usinas (ONS)
- **Pasta local:** `data/raw/ons_conjuntos_usinas/`
- **Arquivo:** `RELACIONAMENTO_USINA_CONJUNTO.parquet` (79,5 KB; 2.457 linhas)
- **Dicionário (JSON):** `docs/dicionarios/DicionarioDados_Usina_Conjunto.json`
- **URL no portal ONS:** `https://dados.ons.org.br/dataset/usina_conjunto`
- **Status:** `[x] Baixado` / `[x] Auditado`
- **Cobertura confirmada:** **85 / 85 (100%)** dos conjuntos Solares e **170 / 170 (100%)** dos conjuntos Eólicos!
- **Colunas reais confirmadas (14 colunas):** `id_subsistema`, `nom_subsistema`, `estad_id`, `nom_estado`, `id_tipousina`, `nom_tipousina`, `id_conjuntousina`, `id_ons_conjunto`, `id_ons_usina`, `nom_conjunto`, `nom_usina`, `ceg`, `dat_iniciorelacionamento`, `dat_fimrelacionamento`
- **Chave de junção com o Constrained-off:** `id_ons_conjunto` (no relacionamento) = `id_ons` (no constrained-off para conjuntos com `ceg = "-"`); `ceg` liga ao cadastro ANEEL/SIGA para obter latitude, longitude e potência instalada.

---

## 5. Cadastro de Usinas — Localização e Capacidade (ONS Oficial + ANEEL/SIGA)
- **Pasta local:** `data/raw/aneel_cadastro/`
- **Arquivos baixados e validados (oficiais ONS):**
  - `ONS_CAPACIDADE_GERACAO.parquet` (237 KB; 5.837 unidades geradoras; colunas-chave: `ceg`, `val_potenciaefetiva`, `dat_entradaoperacao`, `dat_desativacao`)
  - `ONS_SUBESTACAO.parquet` (66,8 KB; 1.690 subestações; colunas-chave: `id_subestacao`, `nom_subestacao`, `val_latitude`, `val_longitude` — *nota: lat/lon vêm como string*)
- **Portal ANEEL SIGA (`dadosabertos.aneel.gov.br`):** deu *timeout* HTTPS nesta tentativa (portal instável), mas **as tabelas oficiais do ONS já resolveram quase tudo**:
  - **Potência Instalada (MW):** **90 / 90 Solar (100,0%)** e **181 / 181 Eólica (100,0%)** cobertos!
  - **Coordenadas (Lat/Lon via Subestação ONS):** **79 / 90 Solar (87,8%)** e **178 / 181 Eólica (98,3%)** → **257 / 271 (94,8%)** cobertos!
  - **Faltam apenas 14 ativos** (11 solares em MG/SP/RN + 3 eólicas em SC/MG), cujos municípios já aparecem no nome do ponto de conexão (ex.: Araxá, Francisco Sá, Três Marias, Jaíba, Dracena, Castilho) — podem ser completados com coordenada do município ou se o SIGA voltar.
- **Status:** `[x] Baixado (ONS Capacidade + Subestação)` / `[x] Validado (sem integração ainda)`

---

## 6. Clima Previsto — Open-Meteo (`Previous Runs API`)
- **Pasta local:** `data/raw/clima_open_meteo/` (lotes em `batches/` + consolidado `clima_previsto_diario_ecmwf.parquet` + `metadata.json`)
- **Configuração fixa auditada:**
  - API: `https://previous-runs-api.open-meteo.com/v1/forecast` (sem chave de API)
  - Modelo meteorológico fixo: **`ecmwf_ifs025`** (ECMWF IFS 0,25°, ~25 km)
  - Fuso horário alinhado ao ONS: **`America/Sao_Paulo`** (Horário de Brasília, UTC-3; pico solar confirmado às 12h–13h)
  - Unidade de vento: **`ms`** (m/s)
- **Cobertura consolidada (100% completa!):**
  - Período: **`2024-04-01` até `2026-11-23`** (**967 dias**, `100,0%` dos dias com 24h completas)
  - Clusters geográficos: **`99 / 99` (100%)**, cobrindo **90/90 Solares (100%)** e **181/181 Eólicos (100%)**
  - Total de registros: **`670.131`** (`99 clusters × 967 dias × 7 horizontes` — zero linhas faltantes!)
  - Nulos em `rad_kwh_m2` e `vento100m_med_ms`: **`0,0%` em todos os 7 horizontes (`D+1` a `D+7`)** (`nuvem_diurna_med_pct`: `0,0%` em D+1/D+4..D+7 e `0,52%` em D+2/D+3).
- **Status:** `[x] 100% Coletado, consolidado e auditado em disco`
