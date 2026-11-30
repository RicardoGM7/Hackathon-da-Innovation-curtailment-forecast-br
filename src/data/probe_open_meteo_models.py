"""
Testa modelos meteorológicos fixos na Open-Meteo Previous Runs API
(gfs_seamless, ecmwf_ifs025, icon_seamless) no início (Abr/2024), meio (Jul/2025)
e fim (Nov/2026) do período dos cortes, verificando:
- Cobertura (preenchimento %) de D+1 a D+7 para irradiação, vento 100m e nebulosidade
- Alinhamento do fuso horário America/Sao_Paulo (pico solar esperado entre 11h e 14h)
"""

from __future__ import annotations

import requests

URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
VARS = [
    "shortwave_radiation_previous_day1",
    "shortwave_radiation_previous_day4",
    "shortwave_radiation_previous_day7",
    "wind_speed_100m_previous_day1",
    "wind_speed_100m_previous_day7",
    "cloud_cover_previous_day1",
    "cloud_cover_previous_day7",
]
WINDOWS = [
    ("Abr/2024", "2024-04-01", "2024-04-03"),
    ("Jul/2025", "2025-07-10", "2025-07-12"),
    ("Nov/2026", "2026-11-21", "2026-11-23"),
]


def main() -> None:
    for model in ("gfs_seamless", "ecmwf_ifs025", "icon_seamless", "best_match"):
        print(f"\n=== MODELO: {model} ===")
        for lbl, s, e in WINDOWS:
            params = {
                "latitude": -13.25,
                "longitude": -43.42,
                "start_date": s,
                "end_date": e,
                "hourly": ",".join(VARS),
                "timezone": "America/Sao_Paulo",
            }
            if model != "best_match":
                params["models"] = model
            try:
                r = requests.get(URL, params=params, timeout=25)
            except Exception as exc:
                print(f"  [{lbl}] EXCEÇÃO: {type(exc).__name__}: {exc}")
                continue
            if r.status_code != 200:
                print(f"  [{lbl}] HTTP {r.status_code}: {r.text[:180]}")
                continue
            h = r.json().get("hourly", {})
            times = h.get("time", [])
            parts = []
            for v in VARS:
                vals = h.get(v, [])
                nn = sum(x is not None for x in vals)
                short = v.split("_previous_")[0][:4] + "_d" + v[-1]
                parts.append(f"{short}:{nn}/{len(vals)}")
            rad = h.get("shortwave_radiation_previous_day1", [])
            peak_h = None
            if any(x is not None for x in rad):
                idx_max = max((i for i, x in enumerate(rad) if x is not None), key=lambda i: rad[i])
                peak_h = f"{times[idx_max]} ({rad[idx_max]:.0f} W/m2)"
            print(f"  [{lbl}] pico_rad={peak_h} | " + " ".join(parts))


if __name__ == "__main__":
    main()
