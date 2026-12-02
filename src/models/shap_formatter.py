"""Conversão de contribuições TreeSHAP do LightGBM em rótulos legíveis (pt-BR)."""

from __future__ import annotations

import json
import math
from typing import Any

import numpy as np
import pandas as pd


def _fmt_pt(val: float, decimals: int = 1) -> str:
    if decimals <= 0:
        return f"{round(val):,}".replace(",", ".")
    return f"{val:,.{decimals}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _is_finite(val: Any) -> bool:
    if val is None:
        return False
    try:
        return math.isfinite(float(val))
    except (TypeError, ValueError):
        return False


def format_shap_feature_label(feat: str, raw_val: Any, subsistema: str = "") -> str:
    """Traduz nome técnico de feature + valor real em rótulo executivo pt-BR."""
    sub_tag = f" ({subsistema})" if subsistema else ""

    # Categóricas
    if feat == "id_ons":
        return "Perfil histórico específico da usina"
    if feat == "id_pontoconexao":
        return f"Gargalo no ponto de conexão ({raw_val})" if pd.notna(raw_val) else "Gargalo no ponto de conexão"
    if feat == "id_subsistema":
        return f"Regime do subsistema {raw_val}" if pd.notna(raw_val) else "Regime do subsistema"
    if feat == "id_estado":
        return f"Padrão regional do estado ({raw_val})" if pd.notna(raw_val) else "Padrão regional do estado"
    if feat == "ult_causa_conhecida":
        return f"Última causa registrada ({raw_val})" if pd.notna(raw_val) else "Última causa registrada"

    # Calendário
    if feat == "alvo_eh_domingo":
        return "Domingo / menor carga na rede" if _is_finite(raw_val) and float(raw_val) >= 0.5 else "Dia fora de domingo"
    if feat == "alvo_eh_fds":
        return "Padrão de fim de semana" if _is_finite(raw_val) and float(raw_val) >= 0.5 else "Dia útil (maior carga)"
    if feat == "alvo_eh_fds_ou_feriado":
        return "Fim de semana ou feriado" if _is_finite(raw_val) and float(raw_val) >= 0.5 else "Dia útil sem feriado"
    if feat == "alvo_eh_feriado":
        return "Feriado nacional (baixa carga)" if _is_finite(raw_val) and float(raw_val) >= 0.5 else "Dia sem feriado"
    if feat == "alvo_dow":
        dow_names = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"]
        if _is_finite(raw_val):
            idx = int(round(float(raw_val))) % 7
            return f"Dia da semana ({dow_names[idx]})"
        return "Dia da semana"
    if feat in ("alvo_mes", "alvo_mes_sin", "alvo_mes_cos", "alvo_dia_ano_sin", "alvo_dia_ano_cos"):
        return "Sazonalidade do período do ano"

    if not _is_finite(raw_val):
        return feat.replace("_", " ").capitalize()

    v = float(raw_val)

    # Clima ponderado por MW (sub / SIN) e índice renovável
    if feat in ("sub_sol_rad_pond_mw", "sub_eol_rad_pond_mw"):
        return f"Irradiação solar ponderada{sub_tag} ({_fmt_pt(v, 1)} kWh/m²)"
    if feat in ("sub_sol_vento_pond_mw", "sub_eol_vento_pond_mw"):
        return f"Vento ponderado no subsistema{sub_tag} ({_fmt_pt(v, 1)} m/s)"
    if feat in ("sub_sol_mw_rad_prev", "sub_eol_mw_rad_prev"):
        return f"Pressão solar no subsistema{sub_tag}"
    if feat in ("sub_sol_mw_v3_prev", "sub_eol_mw_v3_prev"):
        return f"Pressão eólica no subsistema{sub_tag}"
    if feat in ("sin_sol_vento_pond_mw", "sin_eol_vento_pond_mw"):
        return f"Vento ponderado no SIN ({_fmt_pt(v, 1)} m/s)"
    if feat in ("sin_sol_mw_rad_prev", "sin_eol_mw_rad_prev"):
        return "Pressão solar agregada no SIN"
    if feat in ("sin_sol_mw_v3_prev", "sin_eol_mw_v3_prev"):
        return "Pressão eólica agregada no SIN"
    if feat == "sin_renovavel_idx_prev":
        return f"Índice de geração renovável no SIN ({_fmt_pt(v, 2)})"

    # Clima ECMWF local / simples
    if feat == "vento100m_med_ms":
        return f"Vento previsto a 100 m ({_fmt_pt(v, 1)} m/s)"
    if feat == "vento100m_max_ms":
        return f"Pico de vento a 100 m ({_fmt_pt(v, 1)} m/s)"
    if feat == "vento100m_cubo_med":
        return "Potencial eólico previsto (vento³)"
    if feat in ("sub_vento100m_prev_ms", "sub_vento100m_mw_prev_ms"):
        return f"Vento previsto no subsistema{sub_tag} ({_fmt_pt(v, 1)} m/s)"
    if feat in ("sub_vento100m_cubo_prev", "sub_vento100m_cubo_mw_prev"):
        return f"Pressão eólica no subsistema{sub_tag}"
    if feat == "sin_vento100m_mw_prev_ms":
        return f"Vento previsto no SIN ({_fmt_pt(v, 1)} m/s)"
    if feat == "sin_vento100m_cubo_mw_prev":
        return "Pressão eólica nacional (SIN)"
    if feat == "rad_kwh_m2":
        return f"Irradiação solar prevista ({_fmt_pt(v, 1)} kWh/m²)"
    if feat in ("rad_pico_wm2", "rad_diurna_med_wm2"):
        return f"Radiação solar prevista ({_fmt_pt(v, 0)} W/m²)"
    if feat == "nuvem_diurna_med_pct":
        return f"Nebulosidade prevista ({_fmt_pt(v, 0)}%)"
    if feat in ("sub_rad_prev_kwh", "sub_rad_mw_prev_kwh"):
        return f"Irradiação solar no subsistema{sub_tag} ({_fmt_pt(v, 1)} kWh/m²)"
    if feat == "sin_rad_mw_prev_kwh":
        return f"Irradiação solar no SIN ({_fmt_pt(v, 1)} kWh/m²)"
    if feat == "sub_nuvem_prev_pct":
        return f"Nebulosidade no subsistema{sub_tag} ({_fmt_pt(v, 0)}%)"
    if feat == "potencial_solar_proxy_mwh":
        return "Potencial de geração solar previsto"
    if feat == "potencial_eolico_proxy":
        return "Potencial de geração eólica previsto"
    if feat == "rad_vs_ref_hist":
        return f"Radiação vs. média histórica ({_fmt_pt(v * 100, 0)}%)"
    if feat == "vento_vs_ref_hist":
        return f"Vento vs. média histórica ({_fmt_pt(v * 100, 0)}%)"

    # Histórico da própria usina
    if feat == "horizonte":
        return f"Antecedência da previsão (D+{int(round(v))})"
    if feat == "ult_corte_severo_20":
        return "Corte severo no último dia ONS" if v >= 0.5 else "Sem corte severo no último dia ONS"
    if feat == "ult_houve_corte":
        return "Houve corte no último dia ONS" if v >= 0.5 else "Sem corte no último dia ONS"
    if feat == "ult_frac_corte":
        return f"Fração cortada no último dia ({_fmt_pt(v * 100, 0)}%)"
    if feat == "ult_corte_mwh":
        return f"Volume cortado no último dia ({_fmt_pt(v, 0)} MWh)"
    if feat == "ult_ref_mwh":
        return f"Geração de referência recente ({_fmt_pt(v, 0)} MWh)"

    if feat in ("taxa_severo_7d", "taxa_severo_14d", "taxa_severo_30d", "taxa_severo_60d"):
        janela = feat.split("_")[-1]
        return f"Taxa de corte severo {janela} ({_fmt_pt(v * 100, 0)}%)"
    if feat in ("taxa_corte_7d", "taxa_corte_14d", "taxa_corte_30d"):
        janela = feat.split("_")[-1]
        return f"Frequência de cortes {janela} ({_fmt_pt(v * 100, 0)}%)"
    if feat in ("frac_corte_med_7d", "frac_corte_med_14d", "frac_corte_med_30d", "frac_corte_med_60d"):
        janela = feat.split("_")[-1]
        return f"Fração média cortada {janela} ({_fmt_pt(v * 100, 0)}%)"
    if feat == "frac_corte_std_7d":
        return f"Volatilidade dos cortes 7d ({_fmt_pt(v * 100, 0)}%)"
    if feat in ("corte_mwh_med_7d", "corte_mwh_med_14d", "corte_mwh_med_30d", "corte_mwh_med_60d"):
        janela = feat.split("_")[-1]
        return f"Média cortada {janela} ({_fmt_pt(v, 0)} MWh/dia)"
    if feat == "corte_mwh_max_7d":
        return f"Pico de corte 7d ({_fmt_pt(v, 0)} MWh)"
    if feat == "corte_mwh_std_7d":
        return f"Oscilação de cortes 7d ({_fmt_pt(v, 0)} MWh)"
    if feat in ("ref_mwh_med_7d", "ref_mwh_med_30d"):
        janela = feat.split("_")[-1]
        return f"Geração de referência {janela} ({_fmt_pt(v, 0)} MWh)"
    if feat == "frac_corte_tipo_dia_28d":
        return f"Padrão 28d no mesmo tipo de dia ({_fmt_pt(v * 100, 0)}%)"
    if feat == "frac_corte_fds_28d":
        return f"Corte médio em fins de semana 28d ({_fmt_pt(v * 100, 0)}%)"
    if feat == "frac_corte_util_28d":
        return f"Corte médio em dias úteis 28d ({_fmt_pt(v * 100, 0)}%)"
    if feat == "dias_consec_corte":
        return f"{int(round(v))} dias seguidos com corte" if v >= 1 else "Sem sequência recente de cortes"
    if feat == "dias_consec_severo":
        return f"{int(round(v))} dias seguidos de corte severo" if v >= 1 else "Sem sequência de corte severo"
    if feat == "dias_desde_ult_corte":
        return f"{int(round(v))} dias desde o último corte"
    if feat in ("tendencia_frac_7_30", "tendencia_frac_7_60", "tendencia_mwh_7_30"):
        return "Tendência recente de alta nos cortes" if v > 0 else "Tendência recente de queda nos cortes"

    # Causas históricas da usina
    if feat.startswith("prop_ene_"):
        return f"Predomínio histórico ENE {feat.split('_')[-1]} ({_fmt_pt(v * 100, 0)}%)"
    if feat.startswith("prop_cnf_"):
        return f"Predomínio histórico CNF {feat.split('_')[-1]} ({_fmt_pt(v * 100, 0)}%)"
    if feat.startswith("prop_rel_"):
        return f"Predomínio histórico REL {feat.split('_')[-1]} ({_fmt_pt(v * 100, 0)}%)"
    if feat.startswith("dias_consec_") or feat.startswith("dias_desde_ult_"):
        causa = feat.split("_")[-1].upper()
        if feat.startswith("dias_consec_"):
            return f"Persistência de cortes {causa} ({int(round(v))}d)"
        return f"Recência de cortes {causa} ({int(round(v))}d)"

    # Vizinhança / Ponto de conexão / Subsistema / Cruzado Solar <-> Eólica
    if feat == "viz_n_outras":
        return f"Densidade no ponto de conexão ({int(round(v))} vizinhas)"
    if feat.startswith("viz_"):
        if "frac_corte" in feat:
            return f"Corte médio na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        if "taxa_severo" in feat:
            return f"Cortes severos na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        if "taxa_corte" in feat:
            return f"Frequência de cortes na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        if "prop_rel" in feat:
            return f"Restrição elétrica (REL) na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        if "prop_cnf" in feat:
            return f"Restrição CNF na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        if "prop_ene" in feat:
            return f"Sobreoferta ENE na vizinhança ({_fmt_pt(v * 100, 0)}%)"
        return "Comportamento das usinas vizinhas"

    if feat.startswith("cross_") or feat.startswith("outra_"):
        if "corte_gwh" in feat:
            return f"Cortes na outra fonte 7d ({_fmt_pt(v, 1)} GWh)"
        if "frac" in feat:
            return f"Pressão da outra fonte renovável ({_fmt_pt(v * 100, 0)}%)"
        if "taxa" in feat:
            return f"Cortes severos na outra fonte ({_fmt_pt(v * 100, 0)}%)"
        return "Interação cruzada Solar × Eólica"

    if feat.startswith("sub_"):
        if "frac_corte" in feat:
            return f"Fração cortada no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        if "taxa_severo" in feat:
            return f"Cortes severos no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        if "taxa_corte" in feat:
            return f"Frequência de cortes no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        if "prop_ene" in feat:
            return f"Sobreoferta ENE no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        if "prop_cnf" in feat:
            return f"Restrição CNF no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        if "prop_rel" in feat:
            return f"Restrição elétrica no subsistema{sub_tag} ({_fmt_pt(v * 100, 0)}%)"
        return f"Condição recente do subsistema{sub_tag}"

    if feat.startswith("est_"):
        return f"Fração cortada recente no estado ({_fmt_pt(v * 100, 0)}%)"

    if feat in ("potencia_instalada_mw", "cap_proxy_mw"):
        return f"Porte instalado do conjunto ({_fmt_pt(v, 0)} MW)"
    if feat == "n_usinas_no_conjunto":
        return f"Conjunto com {int(round(v))} usinas"
    if feat == "eh_conjunto":
        return "Operação em conjunto de usinas" if v >= 0.5 else "Usina individual"

    return feat.replace("_", " ").capitalize()


def extract_top_shap_drivers_json(
    clf: Any,
    X_te: pd.DataFrame,
    raw_te: pd.DataFrame,
    top_n: int = 4,
) -> list[str]:
    """Calcula TreeSHAP exato via LightGBM pred_contrib=True e serializa Top-N drivers por linha."""
    contribs = clf.booster_.predict(X_te, pred_contrib=True)
    # Última coluna é o base_value (expected_value)
    shap_vals = np.asarray(contribs[:, :-1], dtype=np.float32)
    feat_names = list(X_te.columns)
    n_rows = shap_vals.shape[0]

    # Pré-extrai arrays das colunas para acesso O(1) rápido
    col_arrays = {col: raw_te[col].to_numpy() if col in raw_te.columns else X_te[col].to_numpy() for col in feat_names}
    subs_arr = raw_te["id_subsistema"].astype(str).to_numpy() if "id_subsistema" in raw_te.columns else np.full(n_rows, "")

    # Encontra índices dos top_n + 2 maiores |shap| de forma vetorizada (caso haja rótulos duplicados)
    k_pick = min(top_n + 2, shap_vals.shape[1])
    abs_vals = np.abs(shap_vals)
    top_idx_unsorted = np.argpartition(-abs_vals, kth=k_pick - 1, axis=1)[:, :k_pick]

    results: list[str] = []
    for i in range(n_rows):
        cand_idx = top_idx_unsorted[i]
        # Ordena candidatos por |shap| decrescente
        cand_idx = cand_idx[np.argsort(-abs_vals[i, cand_idx])]
        sub_code = subs_arr[i]
        drivers: list[dict[str, Any]] = []
        seen_labels: set[str] = set()
        for j in cand_idx:
            val = float(shap_vals[i, j])
            if abs(val) < 0.005:
                continue
            feat = feat_names[j]
            label = format_shap_feature_label(feat, col_arrays[feat][i], subsistema=sub_code)
            if label in seen_labels:
                continue
            seen_labels.add(label)
            drivers.append({"rotulo": label, "impacto": round(val, 2)})
            if len(drivers) >= top_n:
                break
        results.append(json.dumps(drivers, ensure_ascii=False))

    return results
