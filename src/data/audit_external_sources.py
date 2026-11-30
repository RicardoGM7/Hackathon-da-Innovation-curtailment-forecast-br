"""
Audita as fontes externas recém-coletadas (SEM alterar o pipeline nem o modelo atual):
1. Curva de Carga Horária do ONS (data/raw/ons_carga/CURVA_CARGA_*.parquet)
2. Cadastro de Subestações (lat/lon) e Capacidade Instalada do ONS + SIGA ANEEL (se baixado)
3. Validação prática de cobertura e resposta das APIs Open-Meteo (Historical Forecast vs Previous Runs)
"""

from __future__ import annotations

from pathlib import Path
import re

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"


def audit_curva_carga() -> None:
    print("=" * 85)
    print("1. CURVA DE CARGA HORÁRIA (ONS)")
    print("=" * 85)
    cc_files = sorted((RAW / "ons_carga").glob("CURVA_CARGA_*.parquet"))
    cc = pd.concat([pd.read_parquet(f) for f in cc_files], ignore_index=True)
    cc["din_instante"] = pd.to_datetime(cc["din_instante"])
    cc["val_cargaenergiahomwmed"] = pd.to_numeric(cc["val_cargaenergiahomwmed"], errors="coerce")
    print(f"  Arquivos: {[f.name for f in cc_files]}")
    print(f"  Dimensões: {cc.shape[0]:,} linhas x {cc.shape[1]} colunas | Colunas: {list(cc.columns)}")
    print(f"  Período: {cc['din_instante'].min()} até {cc['din_instante'].max()}")
    print(f"  Nulos (%): {(cc.isna().mean() * 100).round(3).to_dict()}")
    print(f"  Subsistemas: {cc['id_subsistema'].value_counts().to_dict()}")

    # Comparar média diária da Curva Horária com a Carga Diária (validação cruzada!)
    daily_c = pd.concat([pd.read_parquet(f) for f in sorted((RAW / "ons_carga").glob("CARGA_ENERGIA_*.parquet"))], ignore_index=True)
    daily_c["data"] = pd.to_datetime(daily_c["din_instante"]).dt.normalize()
    cc["data"] = cc["din_instante"].dt.normalize()
    cc_day = cc.groupby(["id_subsistema", "data"], as_index=False)["val_cargaenergiahomwmed"].mean()
    cmp = daily_c.merge(cc_day, on=["id_subsistema", "data"], how="inner")
    diff_pct = ((cmp["val_cargaenergiahomwmed"] - cmp["val_cargaenergiamwmed"]).abs() / cmp["val_cargaenergiamwmed"] * 100)
    print(f"  Consistência Horária vs Diária ({len(cmp):,} pares): diferença mediana = {diff_pct.median():.3f}% | P95 = {diff_pct.quantile(0.95):.3f}%")


def audit_cadastro_and_coords() -> None:
    print("\n" + "=" * 85)
    print("2. CADASTRO DE COORDENADAS (LAT/LON) E CAPACIDADE INSTALADA")
    print("=" * 85)

    rel = pd.read_parquet(RAW / "ons_conjuntos_usinas" / "RELACIONAMENTO_USINA_CONJUNTO.parquet")
    sub = pd.read_parquet(RAW / "aneel_cadastro" / "ONS_SUBESTACAO.parquet")
    cap = pd.read_parquet(RAW / "aneel_cadastro" / "ONS_CAPACIDADE_GERACAO.parquet")

    # Entidades Solar e Eólica
    solar = (
        pd.read_parquet(ROOT / "data" / "interim" / "solar_daily.parquet", columns=["id_ons", "id_pontoconexao", "nom_pontoconexao", "id_estado", "ceg"])
        .drop_duplicates("id_ons")
        .assign(fonte="SOLAR")
    )
    eol_files = sorted((RAW / "ons_constrained_off_eolica").glob("*.parquet"))
    eol = (
        pd.concat(
            [pd.read_parquet(f, columns=["id_ons", "id_pontoconexao", "nom_pontoconexao", "id_estado", "ceg"]).drop_duplicates("id_ons") for f in eol_files],
            ignore_index=True,
        )
        .drop_duplicates("id_ons")
        .assign(fonte="EOLICA")
    )
    ativos = pd.concat([solar, eol], ignore_index=True)

    # A) Coordenadas via ONS_SUBESTACAO (match por id_subestacao + fallback por nome normalizado da subestação)
    def norm_name(s: object) -> str:
        txt = str(s).upper()
        txt = re.sub(r"(500|345|230|138|69)\s*KV.*$", "", txt)
        txt = re.sub(r"[^A-Z0-9 ]+", " ", txt)
        return re.sub(r"\s+", " ", txt).strip()

    sub["val_latitude"] = pd.to_numeric(sub["val_latitude"].astype(str).str.replace(",", "."), errors="coerce")
    sub["val_longitude"] = pd.to_numeric(sub["val_longitude"].astype(str).str.replace(",", "."), errors="coerce")
    cap["val_potenciaefetiva"] = pd.to_numeric(cap["val_potenciaefetiva"], errors="coerce")
    sub_ok = sub.dropna(subset=["val_latitude", "val_longitude"]).copy()
    sub_ok["sub_prefix"] = sub_ok["id_subestacao"].astype(str).str.strip().str.upper()
    sub_ok["nom_norm"] = sub_ok["nom_subestacao"].map(norm_name)

    sub_by_pref = sub_ok.groupby("sub_prefix", as_index=False).agg(lat_pref=("val_latitude", "mean"), lon_pref=("val_longitude", "mean"))
    sub_by_name = sub_ok.groupby(["id_estado", "nom_norm"], as_index=False).agg(lat_name=("val_latitude", "mean"), lon_name=("val_longitude", "mean"))

    ativos["sub_prefix"] = ativos["id_pontoconexao"].astype(str).str.split("-").str[0].str.strip().str.upper()
    ativos["nom_norm"] = ativos["nom_pontoconexao"].map(norm_name)
    ativos = ativos.merge(sub_by_pref, on="sub_prefix", how="left").merge(sub_by_name, on=["id_estado", "nom_norm"], how="left")
    ativos["lat_ons"] = ativos["lat_pref"].fillna(ativos["lat_name"])
    ativos["lon_ons"] = ativos["lon_pref"].fillna(ativos["lon_name"])

    for fonte in ("SOLAR", "EOLICA"):
        s = ativos[ativos["fonte"] == fonte]
        ok = s["lat_ons"].notna().sum()
        print(f"  [ONS_SUBESTACAO (ID + nome)] {fonte:<6}: {ok:3d} / {len(s):3d} ({ok/len(s)*100:5.1f}%) com lat/lon")

    # B) Potência instalada via ONS_CAPACIDADE_GERACAO + RELACIONAMENTO_USINA_CONJUNTO
    cap_ceg = cap.groupby("ceg", as_index=False)["val_potenciaefetiva"].sum()
    rel_clean = rel[["id_ons_conjunto", "ceg"]].dropna().drop_duplicates()
    conj_cap = rel_clean.merge(cap_ceg, on="ceg", how="inner").groupby("id_ons_conjunto", as_index=False)["val_potenciaefetiva"].sum()
    conj_cap = conj_cap.rename(columns={"id_ons_conjunto": "id_ons", "val_potenciaefetiva": "pot_conj_mw"})

    ativos = ativos.merge(conj_cap, on="id_ons", how="left")
    ativos = ativos.merge(cap_ceg.rename(columns={"val_potenciaefetiva": "pot_ceg_mw"}), on="ceg", how="left")
    ativos["pot_ons_mw"] = ativos["pot_conj_mw"].fillna(ativos["pot_ceg_mw"])

    for fonte in ("SOLAR", "EOLICA"):
        s = ativos[ativos["fonte"] == fonte]
        ok = s["pot_ons_mw"].notna().sum()
        print(f"  [ONS_CAPACIDADE] {fonte:<6}: {ok:3d} / {len(s):3d} ({ok/len(s)*100:5.1f}%) com potência instalada (MW)")

    # C) Verificar ANEEL SIGA se foi baixado
    siga_path = RAW / "aneel_cadastro" / "siga-empreendimentos-geracao.csv"
    if siga_path.exists() and siga_path.stat().st_size > 1000:
        print(f"\n  [ANEEL SIGA] Encontrado ({siga_path.stat().st_size/1024/1024:.2f} MB) — inspecionando...")
        siga = pd.read_csv(siga_path, sep=";", encoding="latin-1", low_memory=False)
        print(f"    Dimensões SIGA: {siga.shape[0]:,} linhas x {siga.shape[1]} colunas")
        print(f"    Colunas SIGA: {list(siga.columns)}")
        # Tentar cruzar por CEG (CodCEG)
        ceg_col = next((c for c in siga.columns if "ceg" in c.lower()), None)
        lat_col = next((c for c in siga.columns if "coordn" in c.lower() or "lat" in c.lower()), None)
        lon_col = next((c for c in siga.columns if "coorde" in c.lower() or "lon" in c.lower()), None)
        pot_col = next((c for c in siga.columns if "potfiscalizada" in c.lower() or "potoutorgada" in c.lower()), None)
        print(f"    Colunas-chave detectadas: ceg={ceg_col}, lat={lat_col}, lon={lon_col}, pot={pot_col}")
        if ceg_col and lat_col and lon_col:
            siga_clean = siga[[ceg_col, lat_col, lon_col] + ([pot_col] if pot_col else [])].copy()
            siga_clean["ceg_norm"] = siga_clean[ceg_col].astype(str).str.strip().str.upper()
            for c in (lat_col, lon_col):
                siga_clean[c] = pd.to_numeric(siga_clean[c].astype(str).str.replace(",", "."), errors="coerce")
            siga_clean = siga_clean.dropna(subset=[lat_col, lon_col])
            # Mapear conjuntos -> centroide das usinas no SIGA
            rel_c = rel[["id_ons_conjunto", "ceg"]].dropna().drop_duplicates()
            rel_c["ceg_norm"] = rel_c["ceg"].astype(str).str.strip().str.upper()
            conj_siga = rel_c.merge(siga_clean, on="ceg_norm", how="inner").groupby("id_ons_conjunto", as_index=False).agg(
                lat_siga=(lat_col, "mean"), lon_siga=(lon_col, "mean")
            ).rename(columns={"id_ons_conjunto": "id_ons"})
            ativos["ceg_norm"] = ativos["ceg"].astype(str).str.strip().str.upper()
            ativos = ativos.merge(conj_siga, on="id_ons", how="left")
            ativos = ativos.merge(
                siga_clean[["ceg_norm", lat_col, lon_col]].drop_duplicates("ceg_norm").rename(columns={lat_col: "lat_siga_u", lon_col: "lon_siga_u"}),
                on="ceg_norm",
                how="left",
            )
            ativos["lat_siga_final"] = ativos["lat_siga"].fillna(ativos["lat_siga_u"])
            ativos["lat_combinada"] = ativos["lat_siga_final"].fillna(ativos["lat_ons"])
            for fonte in ("SOLAR", "EOLICA"):
                s = ativos[ativos["fonte"] == fonte]
                print(
                    f"    [SIGA] {fonte:<6}: {s['lat_siga_final'].notna().sum():3d}/{len(s):3d} | "
                    f"Combinado (SIGA + ONS_SUB): {s['lat_combinada'].notna().sum():3d}/{len(s):3d} ({s['lat_combinada'].notna().mean()*100:.1f}%)"
                )
    else:
        print("\n  [ANEEL SIGA] Ainda não baixado / portal da ANEEL instável.")

    # Mostrar quantos pontos geográficos únicos temos (arredondando a 0.25 grau ~ 25 km, grade do Open-Meteo!)
    lat_col_use = "lat_combinada" if "lat_combinada" in ativos.columns else "lat_ons"
    lon_col_use = "lon_ons"
    if lat_col_use in ativos.columns:
        miss = ativos[ativos[lat_col_use].isna()]
        if len(miss) > 0:
            print(f"\n  Ativos ainda sem coordenada ({len(miss)}):")
            print(miss[["fonte", "id_ons", "id_pontoconexao", "nom_pontoconexao", "id_estado"]].head(15).to_string(index=False))
        pts = ativos.dropna(subset=["lat_ons", "lon_ons"]).assign(
            lat_g=lambda d: d["lat_ons"].round(1), lon_g=lambda d: d["lon_ons"].round(1)
        )[["lat_g", "lon_g"]].drop_duplicates()
        print(f"\n  Clusters geográficos únicos (~11 km, a partir das subestações ONS): {len(pts)} pontos (cobrindo os 271 ativos)")


def audit_open_meteo() -> None:
    print("\n" + "=" * 85)
    print("3. TESTE DAS APIS OPEN-METEO (Bom Jesus da Lapa - BA: -13.25, -43.42)")
    print("=" * 85)

    # A) Historical Forecast API (previsões históricas arquivadas - D+0/D+1 de modelos reais)
    tests = [
        (
            "Historical Forecast API (Abr/2024)",
            "https://historical-forecast-api.open-meteo.com/v1/forecast",
            {
                "latitude": -13.25, "longitude": -43.42,
                "start_date": "2024-04-01", "end_date": "2024-04-05",
                "hourly": "shortwave_radiation,cloud_cover,wind_speed_100m",
                "timezone": "America/Sao_Paulo",
            },
        ),
        (
            "Historical Forecast API (Nov/2026)",
            "https://historical-forecast-api.open-meteo.com/v1/forecast",
            {
                "latitude": -13.25, "longitude": -43.42,
                "start_date": "2026-11-18", "end_date": "2026-11-23",
                "hourly": "shortwave_radiation,cloud_cover,wind_speed_100m",
                "timezone": "America/Sao_Paulo",
            },
        ),
        (
            "Previous Runs API (Nov/2026 — D+1 e D+7 reais)",
            "https://previous-runs-api.open-meteo.com/v1/forecast",
            {
                "latitude": -13.25, "longitude": -43.42,
                "start_date": "2026-11-18", "end_date": "2026-11-23",
                "hourly": "shortwave_radiation_previous_day1,shortwave_radiation_previous_day7,wind_speed_100m_previous_day1,wind_speed_100m_previous_day7",
                "timezone": "America/Sao_Paulo",
            },
        ),
        (
            "Previous Runs API (Abr/2024 — checando início do histórico)",
            "https://previous-runs-api.open-meteo.com/v1/forecast",
            {
                "latitude": -13.25, "longitude": -43.42,
                "start_date": "2024-04-01", "end_date": "2024-04-05",
                "hourly": "shortwave_radiation_previous_day1,wind_speed_100m_previous_day1",
                "timezone": "America/Sao_Paulo",
            },
        ),
    ]

    for name, url, params in tests:
        try:
            r = requests.get(url, params=params, timeout=25)
            print(f"\n  [{name}] status={r.status_code}")
            if r.status_code == 200:
                h = r.json().get("hourly", {})
                for k, vals in h.items():
                    if k == "time":
                        continue
                    nn = sum(v is not None for v in vals)
                    ex = next((v for v in vals if v is not None and v != 0), next((v for v in vals if v is not None), None))
                    print(f"    {k:<40} preenchidos={nn:3d}/{len(vals)} | ex={ex}")
            else:
                print(f"    Erro: {r.text[:250]}")
        except Exception as exc:
            print(f"\n  [{name}] FALHA: {type(exc).__name__}: {exc}")


if __name__ == "__main__":
    audit_curva_carga()
    audit_cadastro_and_coords()
    audit_open_meteo()
