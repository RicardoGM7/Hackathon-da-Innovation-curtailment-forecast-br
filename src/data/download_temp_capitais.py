"""
Baixa previsões históricas de Temperatura a 2m (`temperature_2m_previous_day1..7`)
nos 8 maiores centros de carga dos 4 subsistemas do SIN (SE/CO, NE, S, N) via
Open-Meteo Previous Runs API (`ecmwf_ifs025`, `America/Sao_Paulo`), cobrindo
`2024-04-01` a `2026-11-23` sem vazamento de dados.

Por que temperatura prevista nos centros de carga?
- O calor nas grandes metrópoles dispara o uso de ar-condicionado -> aumenta a carga
  futura (ex-ante) -> absorve sobra de geração solar/eólica -> reduz curtailment ENE.
- Diferente da carga histórica defasada (rejeitada na ablação), a temperatura prevista
  é 100% ex-ante para o dia alvo `D+h` e livre de drift de escala em MW.

Saída:
  data/raw/clima_open_meteo/temp_capitais_prevista_ecmwf.parquet
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from src.data.download_open_meteo import (
    CLIMA_DIR,
    DATE_WINDOWS,
    TIMEZONE,
    WEATHER_MODEL,
    fetch_with_retry,
)

# 8 maiores centros de carga cobrindo os 4 subsistemas do SIN
CAPITAIS = [
    {"cidade": "SP_SAO_PAULO", "subsistema": "SE", "lat": -23.5505, "lon": -46.6333, "peso_sub": 0.50},
    {"cidade": "RJ_RIO_JANEIRO", "subsistema": "SE", "lat": -22.9068, "lon": -43.1729, "peso_sub": 0.30},
    {"cidade": "MG_BELO_HORIZONTE", "subsistema": "SE", "lat": -19.9167, "lon": -43.9345, "peso_sub": 0.20},
    {"cidade": "BA_SALVADOR", "subsistema": "NE", "lat": -12.9714, "lon": -38.5014, "peso_sub": 0.38},
    {"cidade": "PE_RECIFE", "subsistema": "NE", "lat": -8.0476, "lon": -34.8770, "peso_sub": 0.32},
    {"cidade": "CE_FORTALEZA", "subsistema": "NE", "lat": -3.7172, "lon": -38.5433, "peso_sub": 0.30},
    {"cidade": "RS_PORTO_ALEGRE", "subsistema": "S", "lat": -30.0346, "lon": -51.2177, "peso_sub": 1.00},
    {"cidade": "PA_BELEM", "subsistema": "N", "lat": -1.4558, "lon": -48.5044, "peso_sub": 1.00},
]

HOURLY_TEMP_VARS = [f"temperature_2m_previous_day{h}" for h in range(1, 8)]


def aggregate_city_hourly(meta: dict, hourly: dict) -> pd.DataFrame:
    times = pd.to_datetime(hourly["time"])
    dates = times.normalize()
    hours = times.hour
    mask_tarde = (hours >= 11) & (hours <= 18)  # janela de pico térmico / ar-condicionado

    frames = []
    for h in range(1, 8):
        t2m = pd.to_numeric(pd.Series(hourly.get(f"temperature_2m_previous_day{h}")), errors="coerce").to_numpy(dtype=float)
        tmp = pd.DataFrame(
            {
                "data_alvo": dates,
                "t2m": t2m,
                "t2m_tarde": np.where(mask_tarde, t2m, np.nan),
            }
        )
        agg = (
            tmp.groupby("data_alvo", as_index=False)
            .agg(
                temp_med_c=("t2m", "mean"),
                temp_max_c=("t2m", "max"),
                temp_min_c=("t2m", "min"),
                temp_tarde_c=("t2m_tarde", "mean"),
                horas_validas=("t2m", lambda s: int(s.notna().sum())),
            )
        )
        agg["cdd_24"] = np.maximum(0.0, agg["temp_max_c"] - 24.0)
        agg["cidade"] = meta["cidade"]
        agg["id_subsistema"] = meta["subsistema"]
        agg["peso_sub"] = float(meta["peso_sub"])
        agg["horizonte"] = np.int8(h)
        frames.append(agg)
    return pd.concat(frames, ignore_index=True)


def main() -> None:
    CLIMA_DIR.mkdir(parents=True, exist_ok=True)
    out_path = CLIMA_DIR / "temp_capitais_prevista_ecmwf.parquet"

    lats = ",".join(f"{c['lat']:.4f}" for c in CAPITAIS)
    lons = ",".join(f"{c['lon']:.4f}" for c in CAPITAIS)

    all_frames = []
    for idx, (d_ini, d_fim) in enumerate(DATE_WINDOWS, start=1):
        print(f"[{idx}/{len(DATE_WINDOWS)}] Baixando temperatura prevista ({d_ini} a {d_fim}) para {len(CAPITAIS)} capitais...", flush=True)
        params = {
            "latitude": lats,
            "longitude": lons,
            "start_date": d_ini,
            "end_date": d_fim,
            "hourly": ",".join(HOURLY_TEMP_VARS),
            "models": WEATHER_MODEL,
            "timezone": TIMEZONE,
        }
        payload = fetch_with_retry(params)
        if isinstance(payload, dict):
            payload = [payload]
        assert len(payload) == len(CAPITAIS), f"Esperado {len(CAPITAIS)} respostas, veio {len(payload)}"

        for meta, item in zip(CAPITAIS, payload):
            all_frames.append(aggregate_city_hourly(meta, item["hourly"]))
        time.sleep(1.5)

    df = pd.concat(all_frames, ignore_index=True)
    df = df.drop_duplicates(subset=["cidade", "data_alvo", "horizonte"]).sort_values(
        ["cidade", "data_alvo", "horizonte"]
    ).reset_index(drop=True)

    null_pct = float(df["temp_max_c"].isna().mean() * 100.0)
    print(f"\nConsolidado: {len(df):,} linhas | {df['cidade'].nunique()} capitais | "
          f"{df['data_alvo'].min().date()} a {df['data_alvo'].max().date()} | nulos temp_max: {null_pct:.2f}%")
    print(df.groupby("id_subsistema")[["temp_med_c", "temp_max_c", "cdd_24"]].mean().round(2))

    df.to_parquet(out_path, index=False)
    meta_out = CLIMA_DIR / "temp_capitais_metadata.json"
    meta_out.write_text(
        json.dumps(
            {
                "modelo": WEATHER_MODEL,
                "timezone": TIMEZONE,
                "capitais": CAPITAIS,
                "n_linhas": int(len(df)),
                "null_pct_temp_max": round(null_pct, 4),
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"Salvo em: {out_path}")


if __name__ == "__main__":
    main()
