"""
Gera a base consolidada de serving para a API FastAPI (`data/serving/`).

Executa o Holdout Final oficial do pipeline V4 (Solar e Eólica), combina as previsões
(`prob_corte_severo_20`, `prob_houve_corte`, `mwh_previsto`, causas OvR `ENE`/`CNF`/`REL`,
`alerta_operacional`, observado real e Top-4 drivers TreeSHAP) com o cadastro real de usinas
(`data/interim/ativos_cadastro.parquet`) e exporta:
  - `data/serving/previsoes_v4.parquet`
  - `data/serving/ativos.parquet`
  - `data/serving/metadata.json`

Uso:
    python -m src.models.export_serving_dataset
    python -m src.models.export_serving_dataset --from-reports
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from src.models.run_v4_official import PROCESSED, REPORTS, ROOT, run_v4_split

INTERIM = ROOT / "data" / "interim"
SERVING = ROOT / "data" / "serving"

FONTE_DISPLAY = {
    "SOLAR": "Solar",
    "EOLICA": "Eólica",
}


def _run_holdout_for_source(fonte: str) -> tuple[dict, pd.DataFrame]:
    path = PROCESSED / f"{fonte.lower()}_horizon_r1.parquet"
    if not path.exists():
        raise FileNotFoundError(
            f"Arquivo {path} não encontrado. Rode antes: python -m src.features.build_round1_features"
        )

    print(f"[{fonte}] Carregando {path}...", flush=True)
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[
        (df["data_alvo"] >= pd.Timestamp("2026-02-08"))
        & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))
    ].reset_index(drop=True)
    va_cal = df[
        (df["data_alvo"] >= pd.Timestamp("2026-05-08"))
        & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))
    ].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    summary, preds = run_v4_split(
        tr, va_es, va_cal, te, "Holdout_Final", eval_causa=True, return_preds=True
    )
    assert preds is not None

    print(
        f"[{fonte}] Holdout Final: PR-AUC={summary['pr_auc']:.4f} | "
        f"Prec@R70={summary['prec_r70_exata']:.4f} | MAE={summary['mae_mwh']:.2f} MWh "
        f"({summary['config']})",
        flush=True,
    )

    REPORTS.mkdir(parents=True, exist_ok=True)
    pred_path = REPORTS / f"v4_holdout_preds_{fonte.lower()}.parquet"
    preds.to_parquet(pred_path, index=False)
    print(f"[{fonte}] Previsões Holdout atualizadas em: {pred_path}", flush=True)

    preds = preds.copy()
    preds["fonte_origem"] = fonte
    return summary, preds


def _load_existing_reports(fonte: str) -> pd.DataFrame:
    pred_path = REPORTS / f"v4_holdout_preds_{fonte.lower()}.parquet"
    if not pred_path.exists():
        raise FileNotFoundError(f"Relatório de previsões não encontrado: {pred_path}")
    preds = pd.read_parquet(pred_path)
    required = {"mwh_previsto", "shap_drivers_json"}
    missing = required - set(preds.columns)
    if missing:
        raise ValueError(
            f"{pred_path} não contém colunas {sorted(missing)}. Rode sem --from-reports."
        )
    preds["fonte_origem"] = fonte
    return preds


def build_serving_dataset(from_reports: bool = False) -> None:
    cadastro_path = INTERIM / "ativos_cadastro.parquet"
    if not cadastro_path.exists():
        raise FileNotFoundError(f"Cadastro de ativos não encontrado: {cadastro_path}")

    summaries: dict[str, dict] = {}
    frames: list[pd.DataFrame] = []
    for fonte in ("SOLAR", "EOLICA"):
        if from_reports:
            frames.append(_load_existing_reports(fonte))
        else:
            summary, preds = _run_holdout_for_source(fonte)
            summaries[fonte] = summary
            frames.append(preds)

    all_preds = pd.concat(frames, ignore_index=True)
    all_preds["id_ons"] = all_preds["id_ons"].astype(str).str.strip()
    all_preds["data_emissao"] = pd.to_datetime(all_preds["data_emissao"]).dt.strftime("%Y-%m-%d")
    all_preds["data_alvo"] = pd.to_datetime(all_preds["data_alvo"]).dt.strftime("%Y-%m-%d")
    all_preds["horizonte"] = all_preds["horizonte"].astype(int)

    # Carrega cadastro oficial de usinas
    cad = pd.read_parquet(cadastro_path).copy()
    cad["id_ons"] = cad["id_ons"].astype(str).str.strip()
    cad = cad.drop_duplicates(subset=["id_ons"], keep="first")

    # Garante correspondência válida com coordenadas reais
    cad_valid = cad.dropna(subset=["latitude", "longitude"]).copy()
    matched_ids = set(cad_valid["id_ons"])
    pred_ids = set(all_preds["id_ons"])
    unmatched = sorted(pred_ids - matched_ids)
    if unmatched:
        print(f"[AVISO] {len(unmatched)} id_ons sem cadastro/coordenadas ignorados: {unmatched[:10]}")
        all_preds = all_preds[all_preds["id_ons"].isin(matched_ids)].copy()

    # Mantém apenas pares (data_emissao, id_ons) com os 7 horizontes completos (D+1..D+7)
    all_preds = all_preds[all_preds["horizonte"].between(1, 7)].copy()
    all_preds = all_preds.drop_duplicates(
        subset=["data_emissao", "id_ons", "horizonte"], keep="first"
    )
    counts = (
        all_preds.groupby(["data_emissao", "id_ons"], as_index=False)["horizonte"]
        .nunique()
        .rename(columns={"horizonte": "n_h"})
    )
    complete_pairs = counts[counts["n_h"] == 7][["data_emissao", "id_ons"]]
    before_rows = len(all_preds)
    all_preds = all_preds.merge(complete_pairs, on=["data_emissao", "id_ons"], how="inner")
    print(
        f"[SERVING] Filtro 7 horizontes completos: {before_rows:,} -> {len(all_preds):,} linhas",
        flush=True,
    )

    # Limpa probabilidades, MWh e causas observadas
    all_preds["prob_corte_severo_20"] = (
        all_preds["prob_corte_severo_20"].astype(float).clip(0.0, 1.0).astype(np.float32)
    )
    all_preds["prob_houve_corte"] = (
        all_preds["prob_houve_corte"].astype(float).clip(0.0, 1.0).astype(np.float32)
    )
    all_preds["mwh_previsto"] = (
        all_preds["mwh_previsto"].astype(float).clip(0.0, None).astype(np.float32)
    )
    all_preds["y_corte_mwh"] = (
        all_preds["y_corte_mwh"].fillna(0.0).astype(float).clip(0.0, None).astype(np.float32)
    )
    all_preds["y_houve_corte"] = all_preds["y_houve_corte"].fillna(0).astype(np.int8)
    all_preds["y_corte_severo_20"] = all_preds["y_corte_severo_20"].fillna(0).astype(np.int8)
    all_preds["alerta_operacional"] = all_preds["alerta_operacional"].fillna(0).astype(np.int8)

    for c_col in ("prob_causa_ENE", "prob_causa_CNF", "prob_causa_REL"):
        if c_col not in all_preds.columns:
            all_preds[c_col] = np.float32(1.0 / 3.0)
        else:
            all_preds[c_col] = all_preds[c_col].fillna(0.0).astype(float).clip(0.0, 1.0).astype(np.float32)

    all_preds["y_causa_dia"] = all_preds["y_causa_dia"].where(
        all_preds["y_houve_corte"] == 1, other=None
    )

    # Ordena de forma determinística
    all_preds = all_preds.sort_values(
        ["data_emissao", "id_ons", "horizonte"], ascending=[True, True, True]
    ).reset_index(drop=True)

    # Monta tabela limpa de ativos presentes no serving
    active_ids = set(all_preds["id_ons"].unique())
    ativos = cad_valid[cad_valid["id_ons"].isin(active_ids)].copy()
    ativos["fonte"] = (
        ativos["fonte"]
        .astype(str)
        .str.strip()
        .str.upper()
        .map(FONTE_DISPLAY)
        .fillna(ativos["fonte"].astype(str))
    )
    ativos["nome"] = ativos["nom_usina"].fillna(ativos["id_ons"]).astype(str).str.strip()
    ativos["estado"] = ativos["id_estado"].fillna("").astype(str).str.strip()
    ativos["subsistema"] = ativos["id_subsistema"].fillna("").astype(str).str.strip()
    ativos["latitude"] = ativos["latitude"].astype(float).round(6)
    ativos["longitude"] = ativos["longitude"].astype(float).round(6)
    ativos["potencia_mw"] = ativos["potencia_instalada_mw"].fillna(0.0).astype(float).round(2)

    ativos_out = (
        ativos[
            [
                "id_ons",
                "nome",
                "fonte",
                "estado",
                "subsistema",
                "latitude",
                "longitude",
                "potencia_mw",
            ]
        ]
        .sort_values("id_ons")
        .reset_index(drop=True)
    )

    # Colunas finais da base de previsões
    serving_cols = [
        "id_ons",
        "data_emissao",
        "data_alvo",
        "horizonte",
        "prob_houve_corte",
        "prob_corte_severo_20",
        "alerta_operacional",
        "mwh_previsto",
        "prob_causa_ENE",
        "prob_causa_CNF",
        "prob_causa_REL",
        "y_houve_corte",
        "y_corte_severo_20",
        "y_corte_mwh",
        "y_causa_dia",
        "shap_drivers_json",
    ]
    preds_out = all_preds[serving_cols].copy()

    SERVING.mkdir(parents=True, exist_ok=True)
    preds_path = SERVING / "previsoes_v4.parquet"
    ativos_path = SERVING / "ativos.parquet"
    meta_path = SERVING / "metadata.json"

    preds_out.to_parquet(preds_path, index=False, compression="snappy")
    ativos_out.to_parquet(ativos_path, index=False, compression="snappy")

    dates = sorted(preds_out["data_emissao"].unique().tolist())
    fonte_counts = ativos_out["fonte"].value_counts().to_dict()
    metadata = {
        "gerado_em_utc": datetime.now(timezone.utc).isoformat(),
        "modelo": "V4_Oficial_Ensemble (LightGBM + LogReg + Volume 2 Etapas + Causa OvR + TreeSHAP)",
        "n_ativos": int(len(ativos_out)),
        "ativos_por_fonte": {k: int(v) for k, v in fonte_counts.items()},
        "n_datas_emissao": int(len(dates)),
        "primeira_data": dates[0] if dates else None,
        "ultima_data": dates[-1] if dates else None,
        "n_linhas": int(len(preds_out)),
        "holdout_metricas": summaries,
    }
    meta_path.write_text(json.dumps(metadata, indent=2, ensure_ascii=False), encoding="utf-8")

    print("\n=== SERVING EXPORTADO COM SUCESSO ===", flush=True)
    print(f"  Ativos:  {len(ativos_out)} ({fonte_counts}) -> {ativos_path}", flush=True)
    print(f"  Datas:   {len(dates)} ({dates[0]} .. {dates[-1]})", flush=True)
    print(f"  Linhas:  {len(preds_out):,} -> {preds_path}", flush=True)
    sample_shap = preds_out["shap_drivers_json"].iloc[0]
    print(f"  Amostra SHAP[0]: {sample_shap}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Exporta base de serving V4 para a API FastAPI.")
    parser.add_argument(
        "--from-reports",
        action="store_true",
        help="Reutiliza reports/v4_holdout_preds_{solar,eolica}.parquet sem retreinar.",
    )
    args = parser.parse_args()
    build_serving_dataset(from_reports=args.from_reports)


if __name__ == "__main__":
    main()
