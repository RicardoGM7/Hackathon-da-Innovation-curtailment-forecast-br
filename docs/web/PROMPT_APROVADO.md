Construir o front-end web do "FullIA Energy" (previsão de curtailment de usinas solares e eólicas, D+1 a D+7) para apresentação em hackathon, com a mesma qualidade visual e de usabilidade tanto no desktop quanto no celular e conectado à API existente em `api/`, seguindo a imagem de referência em `C:\Users\JOAOPAS\.gemini\antigravity\scratch\fullia-referencia.jpg` como referência visual principal e mantendo a especificação textual abaixo. Antes de codar, mostrar um plano curto, depois implementar e listar eventuais suposições ao final.

Working directory: C:\Users\JOAOPAS\.gemini\antigravity\scratch\curtailment-forecast-br
Integrity mode: development

Referência visual principal: `C:\Users\JOAOPAS\.gemini\antigravity\scratch\fullia-referencia.jpg` (2 telas de celular; arquivo fora do repositório, não commitar). Aplicar o mesmo padrão visual e nível de acabamento também ao layout desktop e tablet. Onde houver diferença entre a imagem e a especificação textual (por exemplo, o toggle "Vento" desabilitado com tooltip "em breve"), prevalece a especificação textual.

## Contexto do Repositório e Ambiente
- Sistema: Windows + PowerShell. Git não está no PATH; usar `C:\Users\JOAOPAS\AppData\Local\Programs\Git\cmd\git.exe`.
- Autor Git configurado: `jpasx <joaopaulomac16@gmail.com>`. Não fazer `git push` sem o usuário pedir.
- Comandos com rede (`git fetch`, `npm install`, `pip install`) devem rodar fora do sandbox.
- Buscar e criar a branch `feat/web-frontend` a partir de `feat/api-backend`, com commits pequenos. Caso `feat/api-backend` não exista no remoto após `git fetch`, criar `feat/web-frontend` a partir da branch padrão atual (e avisar caso `api/` não esteja nela).

## Requirements

### R1. Stack, estrutura, ordem de entrega e cliente da API
- Código em `web/` na raiz do repositório usando React + Vite + TypeScript + Tailwind CSS, TanStack Query para dados, Recharts para gráficos, MapLibre GL JS + deck.gl (`ColumnLayer`) para o mapa 2.5D com barras 3D e basemap escuro gratuito sem chave de API (ex.: Carto dark-matter). Variável de ambiente `VITE_API_URL` (padrão `http://localhost:8000`).
- Ler `api/schemas.py` e `api/README.md` e criar tipos TypeScript idênticos aos schemas e um cliente de API tipado para:
  - `GET /health`: `{ fonte_dados: "real"|"demo", n_ativos, aviso }`
  - `GET /datas`: `{ datas[], primeira, ultima }`
  - `GET /portfolio?data_emissao=&fonte=&preco_mwh=&limite=500`: `{ horizontes:[1..7], total_mwh_por_horizonte[7], total_perda_estimada_reais, ativos:[{ ativo:{id_ons,nome,fonte,estado,subsistema,latitude,longitude,potencia_mw}, risco_severo[7], mwh_previsto[7], alerta[7] }] }`
  - `GET /previsao/{id_ons}?data_emissao=&preco_mwh=`: `{ ativo, total_mwh_previsto, total_perda_estimada_reais, dias:[{ data_alvo, horizonte, prob_corte, prob_corte_severo, alerta, mwh_previsto, perda_estimada_reais, causas:{ENE,CNF,REL}, causa_provavel, observado:{houve_corte,corte_severo,mwh,causa} }] }`
- Seguir a ordem de entrega: (1) scaffold, tipos e cliente da API; (2) mapa com barras, filtros, KPIs e timeline; (3) Top Riscos e detalhe com gráfico e causas; (4) layout desktop; (5) polimento e `web/README.md` (como rodar). Se algo for ambíguo, escolher a opção mais simples e listar as suposições ao final.

### R2. Identidade visual e tela principal (mapa)
- Tema escuro azul-marinho com gradiente, cards "glass" arredondados, acento ciano e fonte Inter, seguindo o layout e estilo da imagem de referência. Constantes de cor do risco em um único arquivo: menor que `0,40` ciano, de `0,40` a `0,70` âmbar, `0,70` ou mais vermelho/coral. Causas: ENE âmbar, CNF azul, REL roxo.
- Header: logo "Fullia", busca por nome/id (ao escolher, voa até a usina), campo "Preço adotado (R$/MWh)" sem valor padrão (salvo no `localStorage`), botão `ℹ` e toggle "Vento" desabilitado com tooltip "em breve" (a API não tem dados de vento).
- Controles e KPIs: seletor "Data de emissão (replay)" com as datas de `/datas` (padrão a última); chips `Todas`, `Solar`, `Eólica`, `Nordeste` (subsistema NE) e demais regiões filtrando no cliente; faixa de KPIs do horizonte selecionado com nº de alertas (ativos com `alerta[h]=true`), GWh (`total_mwh_por_horizonte[h]/1000`) e R$ (`MWh x preço`, formato compacto; sem preço, mostrar "informe o preço").
- Mapa do Brasil com uma barra 3D por usina (altura proporcional ao `mwh_previsto` do horizonte, cor pelo `risco_severo`), timeline com botão play (avança D+1..D+7 a cada ~1,2 s em loop, respeitando `prefers-reduced-motion`) e chips D+1..D+7 com o dia da semana em pt-BR calculado de `data_alvo`.
- Lista "Top Riscos (7d) · N usinas" ordenada pelo risco do horizonte (nome, MWh, %; clicar seleciona a usina).

### R3. Detalhe da usina (ao tocar na barra ou na lista)
- O mapa centraliza e inclina na usina com um anel de destaque, exibindo título (nome) e chips `fonte · estado · MW`.
- 3 cards: `Risco D+h` (`prob_corte_severo`), `Volume (MWh)` e `Impacto (R$)`.
- Gráfico "Previsão 7 dias": barras de MWh + linha de risco %, destacando os dias com `alerta=true`, e toggle "Mostrar observado" que sobrepõe o MWh real (campo `observado`) para provar a previsão no replay.
- "Causa provável": barra empilhada ENE/CNF/REL em % do dia selecionado.
- "Por que a IA alertou? (SHAP)": componente que recebe `drivers [{rotulo, impacto}]`, alimentado por `mocks/drivers.ts` e exibindo etiqueta visível "Ilustrativo".

### R4. Responsividade e regras obrigatórias do desafio
- `< 768px`: como na imagem de referência — mapa em tela cheia, timeline flutuante e bottom sheet arrastável (peek e expandido) com Top Riscos; o detalhe abre como bottom sheet. `>= 1024px`: 3 colunas (sidebar esquerda com logo, busca, preço, data, chips, KPIs e Top Riscos; mapa no centro com timeline flutuando embaixo; painel de detalhe à direita ao selecionar). Entre `768px` e `1023px`: layout do mobile com mais espaço.
- O layout desktop (`>= 1024px`) e o intermediário (`768px` a `1023px`) devem oferecer a mesma qualidade de visualização, legibilidade, hierarquia e conforto de uso que a referência mobile, sem sobreposição de elementos nem painéis apertados ou cortados.
- Modal `ℹ` e rodapé com o campo `aviso` da API, "Dados: ONS (CC BY 4.0)" e "Apoio ao planejamento; não interfere na operação do sistema elétrico".
- Selo "DADOS DEMO" bem visível quando `/health.fonte_dados` for `"demo"`.
- Valores em R$ sempre rotulados como estimativa, com o preço adotado visível.
- Estados de carregamento (skeleton), erro (banner com tentar de novo) e vazio (filtros sem resultado).
- Acessibilidade: nunca depender só de cor (mostrar o %), foco visível, alvos de toque de pelo menos `44px` e `aria-labels`.

## Acceptance Criteria

### Execução, build e verificação responsiva
- [ ] `npm install && npm run dev` em `web/` funciona conectado à API rodando via `uvicorn api.main:app --reload --port 8000` (modo `"demo"`)
- [ ] Testado nos viewports `390x844` e `1440x900` sem erros no console do navegador e sem sobreposição, corte ou quebra de layout em nenhum dos dois tamanhos
- [ ] `npm run build` em `web/` passa sem erros
