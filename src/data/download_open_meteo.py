"""
Baixa previsões históricas meteorológicas (D+1 a D+7) da Open-Meteo Previous Runs API
em lotes salvos em disco (resumível por cluster_clima_id), garantindo:
- Modelo meteorológico FIXO: `ecmwf_ifs025` (ECMWF IFS 0,25°, ~25 km, validado 100% em 2024–2026)
- Fuso horário ALINHADO ao ONS: `America/Sao_Paulo` (Horário de Brasília, UTC-3)
- Unidade de vento explícita: `wind_speed_unit=ms` (m/s)
- Cobertura validada para todo o período dos cortes: `2024-04-01` até `2026-11-23`
- Zero vazamento: para cada `data_alvo` e `horizonte = h (1..7)`, usa-se
  EXCLUSIVAMENTE a previsão emitida `h` dias antes (`*_previous_day{h}`).
- Reaproveita 100% de quaisquer clusters já salvos em data/raw/clima_open_meteo/batches/.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[2]
CADASTRO_PATH = ROOT / "data" / "interim" / "ativos_cadastro.parquet"
CLIMA_DIR = ROOT / "data" / "raw" / "clima_open_meteo"
BATCH_DIR = CLIMA_DIR / "batches"

API_URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
WEATHER_MODEL = "ecmwf_ifs025"
TIMEZONE = "America/Sao_Paulo"
WIND_UNIT = "ms"

DATE_WINDOWS = [
    ("2024-04-01", "2024-09-30"),
    ("2024-10-01", "2025-03-31"),
    ("2025-04-01", "2025-09-30"),
    ("2025-10-01", "2026-03-31"),
    ("2026-04-01", "2026-11-23"),
]

HOURLY_VARS = (
    [f"shortwave_radiation_previous_day{h}" for h in range(1, 8)]
    + [f"cloud_cover_previous_day{h}" for h in range(1, 8)]
    + [f"wind_speed_100m_previous_day{h}" for h in range(1, 8)]
)


class HourlyQuotaExceeded(RuntimeError):
    pass


def fetch_with_retry(params: dict, max_retries: int = 5) -> list[dict] | dict:
    for attempt in range(1, max_retries + 1):
        try:
            r = requests.get(API_URL, params=params, timeout=60)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 429:
                body = r.text
                if "hourly" in body.lower() or "daily" in body.lower():
                    raise HourlyQuotaExceeded(body[:250])
                wait = 15 * attempt
                print(f"    [429 minuto] aguardando {wait}s (tentativa {attempt}/{max_retries})...", flush=True)
                time.sleep(wait)
                continue
            print(f"    [HTTP {r.status_code}] {r.text[:180]} (tentativa {attempt}/{max_retries})", flush=True)
            time.sleep(5 * attempt)
        except HourlyQuotaExceeded:
            raise
        except Exception as exc:
            wait = 6 * attempt
            print(f"    [ERRO {type(exc).__name__}] aguardando {wait}s (tentativa {attempt}/{max_retries})...", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"Falha após {max_retries} tentativas na Open-Meteo API.")


def aggregate_location_hourly(cluster_id: str, hourly: dict) -> pd.DataFrame:
    times = pd.to_datetime(hourly["time"])
    dates = times.normalize()
    hours = times.hour
    mask_solar = (hours >= 9) & (hours <= 16)

    frames = []
    for h in range(1, 8):
        rad = pd.to_numeric(pd.Series(hourly.get(f"shortwave_radiation_previous_day{h}")), errors="coerce")
        cld = pd.to_numeric(pd.Series(hourly.get(f"cloud_cover_previous_day{h}")), errors="coerce")
        wnd = pd.to_numeric(pd.Series(hourly.get(f"wind_speed_100m_previous_day{h}")), errors="coerce")

        tmp = pd.DataFrame(
            {
                "data_alvo": dates,
                "rad": rad.to_numpy(dtype=float),
                "rad_diurna": np.where(mask_solar, rad.to_numpy(dtype=float), np.nan),
                "cld_diurna": np.where(mask_solar, cld.to_numpy(dtype=float), np.nan),
                "wnd": wnd.to_numpy(dtype=float),
                "wnd_cubo": np.power(np.clip(wnd.to_numpy(dtype=float), 0.0, None), 3),
            }
        )
        agg = (
            tmp.groupby("data_alvo", as_index=False)
            .agg(
                rad_kwh_m2=("rad", lambda s: s.sum(min_count=1) / 1000.0),
                rad_pico_wm2=("rad", "max"),
                rad_diurna_med_wm2=("rad_diurna", "mean"),
                nuvem_diurna_med_pct=("cld_diurna", "mean"),
                vento100m_med_ms=("wnd", "mean"),
                vento100m_max_ms=("wnd", "max"),
                vento100m_cubo_med=("wnd_cubo", "mean"),
                horas_validas=("rad", lambda s: int(s.notna().sum())),
            )
        )
        agg.insert(0, "cluster_clima_id", cluster_id)
        agg.insert(2, "horizonte", np.int8(h))
        frames.append(agg)

    return pd.concat(frames, ignore_index=True)


def get_completed_clusters() -> set[str]:
    done: set[str] = set()
    if not BATCH_DIR.exists():
        return done
    for f in sorted(BATCH_DIR.glob("*.parquet")):
        try:
            done.update(pd.read_parquet(f, columns=["cluster_clima_id"])["cluster_clima_id"].unique())
        except Exception:
            continue
    return done


def consolidate_batches() -> dict:
    all_files = sorted(BATCH_DIR.glob("*.parquet"))
    if not all_files:
        return {}
    full = pd.concat([pd.read_parquet(f) for f in all_files], ignore_index=True)
    full = (
        full.drop_duplicates(subset=["cluster_clima_id", "data_alvo", "horizonte"])
        .sort_values(["cluster_clima_id", "data_alvo", "horizonte"])
        .reset_index(drop=True)
    )
    out_path = CLIMA_DIR / "clima_previsto_diario_ecmwf.parquet"
    full.to_parquet(out_path, index=False)

    cov_by_h = {}
    for h, grp in full.groupby("horizonte"):
        cov_by_h[f"D+{int(h)}"] = {
            "linhas": int(len(grp)),
            "rad_nulos_pct": round(float(grp["rad_kwh_m2"].isna().mean() * 100), 3),
            "vento_nulos_pct": round(float(grp["vento100m_med_ms"].isna().mean() * 100), 3),
            "nuvem_nulos_pct": round(float(grp["nuvem_diurna_med_pct"].isna().mean() * 100), 3),
            "dias_24h_completos_pct": round(float((grp["horas_validas"] == 24).mean() * 100), 2),
        }

    meta = {
        "api": API_URL,
        "modelo_meteorologico_fixo": WEATHER_MODEL,
        "timezone": TIMEZONE,
        "wind_speed_unit": WIND_UNIT,
        "periodo_inicio": str(full["data_alvo"].min().date()),
        "periodo_fim": str(full["data_alvo"].max().date()),
        "dias_unicos": int(full["data_alvo"].nunique()),
        "clusters_unicos": int(full["cluster_clima_id"].nunique()),
        "total_linhas": int(len(full)),
        "cobertura_por_horizonte": cov_by_h,
    }
    (CLIMA_DIR / "metadata.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    return meta


def download_batches(fonte: str = "SOLAR", batch_size: int = 4, sleep_s: float = 1.5) -> None:
    cad = pd.read_parquet(CADASTRO_PATH)
    if fonte.upper() in ("SOLAR", "EOLICA"):
        cad = cad[cad["fonte"] == fonte.upper()]

    clusters = (
        cad[["cluster_clima_id", "lat_cluster", "lon_cluster"]]
        .drop_duplicates()
        .sort_values("cluster_clima_id")
        .reset_index(drop=True)
    )
    BATCH_DIR.mkdir(parents=True, exist_ok=True)
    done = get_completed_clusters()
    pending = clusters[~clusters["cluster_clima_id"].isin(done)].reset_index(drop=True)

    print(
        f"[{fonte}] Total clusters={len(clusters)} | Já em disco={len(clusters)-len(pending)} | "
        f"Pendentes={len(pending)} ({WEATHER_MODEL} | {TIMEZONE})",
        flush=True,
    )

    hourly_param = ",".join(HOURLY_VARS)
    n_batches = int(np.ceil(len(pending) / batch_size)) if len(pending) > 0 else 0

    for b_idx in range(n_batches):
        sub = pending.iloc[b_idx * batch_size : (b_idx + 1) * batch_size].reset_index(drop=True)
        cids = sub["cluster_clima_id"].tolist()
        batch_file = BATCH_DIR / f"batch_{cids[0]}_{cids[-1]}.parquet"
        lats = ",".join(f"{v:.4f}" for v in sub["lat_cluster"].tolist())
        lons = ",".join(f"{v:.4f}" for v in sub["lon_cluster"].tolist())

        batch_parts = []
        try:
            for s_dt, e_dt in DATE_WINDOWS:
                params = {
                    "latitude": lats,
                    "longitude": lons,
                    "start_date": s_dt,
                    "end_date": e_dt,
                    "hourly": hourly_param,
                    "models": WEATHER_MODEL,
                    "timezone": TIMEZONE,
                    "wind_speed_unit": WIND_UNIT,
                }
                payload = fetch_with_retry(params)
                items = payload if isinstance(payload, list) else [payload]
                for cid, item in zip(cids, items):
                    batch_parts.append(aggregate_location_hourly(cid, item["hourly"]))
                time.sleep(sleep_s)
        except HourlyQuotaExceeded as exc:
            print(f"\n  [QUOTA HORÁRIA ATINGIDA] Parando com segurança: {exc}", flush=True)
            print("  Todos os lotes anteriores estão salvos em disco. Basta rodar novamente na próxima hora!", flush=True)
            break

        batch_df = (
            pd.concat(batch_parts, ignore_index=True)
            .drop_duplicates(subset=["cluster_clima_id", "data_alvo", "horizonte"])
            .sort_values(["cluster_clima_id", "data_alvo", "horizonte"])
            .reset_index(drop=True)
        )
        batch_df.to_parquet(batch_file, index=False)
        null_pct = batch_df[["rad_kwh_m2", "vento100m_med_ms", "nuvem_diurna_med_pct"]].isna().mean().max() * 100
        print(
            f"  [lote {b_idx+1:02d}/{n_batches}] salvo {batch_file.name} | "
            f"{len(batch_df):,} linhas | max nulos={null_pct:.2f}%",
            flush=True,
        )

    meta = consolidate_batches()
    print("\n=== STATUS CONSOLIDADO EM DISCO ===")
    print(json.dumps(meta, indent=2, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fonte", default="SOLAR", choices=["ALL", "SOLAR", "EOLICA"])
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--sleep", type=float, default=1.5)
    args = parser.parse_args()
    download_batches(fonte=args.fonte, batch_size=args.batch_size, sleep_s=args.sleep)


if __name__ == "__main__":
    main()
