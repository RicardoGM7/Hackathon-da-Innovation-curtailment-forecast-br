"""Testes de contrato e integração da API FastAPI contra a base real `data/serving/`."""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from api.main import create_app


@pytest.fixture(scope="module")
def client() -> TestClient:
    app = create_app(enable_auto_refresh=False)
    with TestClient(app) as tc:
        yield tc


def test_health_returns_real_mode(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["fonte_dados"] == "real"
    assert body["n_ativos"] >= 200
    assert isinstance(body["aviso"], str) and len(body["aviso"]) > 10


def test_datas_returns_sorted_emission_dates(client: TestClient) -> None:
    resp = client.get("/datas")
    assert resp.status_code == 200
    body = resp.json()
    datas = body["datas"]
    assert len(datas) >= 50
    assert datas == sorted(datas)
    assert body["primeira"] == datas[0]
    assert body["ultima"] == datas[-1]


def test_portfolio_default_and_filters(client: TestClient) -> None:
    # Default (ultima data: 8 dias Hoje D+0..D+7 ou 7 dias D+1..D+7)
    resp = client.get("/portfolio")
    assert resp.status_code == 200
    body = resp.json()
    n_h = len(body["horizontes"])
    assert body["horizontes"] in ([1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 4, 5, 6, 7])
    assert len(body["total_mwh_por_horizonte"]) == n_h
    assert body["total_perda_estimada_reais"] is None
    assert len(body["ativos"]) >= 200

    first = body["ativos"][0]
    assert len(first["risco_severo"]) == n_h
    assert len(first["mwh_previsto"]) == n_h
    assert len(first["alerta"]) == n_h
    assert -35.0 <= first["ativo"]["latitude"] <= 6.0
    assert -75.0 <= first["ativo"]["longitude"] <= -30.0

    # Filtro Solar
    resp_sol = client.get("/portfolio", params={"fonte": "Solar"})
    assert resp_sol.status_code == 200
    sol_ativos = resp_sol.json()["ativos"]
    assert len(sol_ativos) >= 50
    assert all(item["ativo"]["fonte"] == "Solar" for item in sol_ativos)

    # Filtro Eólica com e sem acento / caixa alta
    resp_eol = client.get("/portfolio", params={"fonte": "Eólica"})
    resp_eol_ascii = client.get("/portfolio", params={"fonte": "EOLICA"})
    assert resp_eol.status_code == 200
    assert resp_eol_ascii.status_code == 200
    assert len(resp_eol.json()["ativos"]) == len(resp_eol_ascii.json()["ativos"])
    assert len(resp_eol.json()["ativos"]) >= 100
    assert all(item["ativo"]["fonte"] == "Eólica" for item in resp_eol.json()["ativos"])

    # Preço positivo e negativo/zero
    resp_price = client.get("/portfolio", params={"preco_mwh": "250.5", "limite": "10"})
    assert resp_price.status_code == 200
    p_body = resp_price.json()
    assert len(p_body["ativos"]) == 10
    assert p_body["total_perda_estimada_reais"] is not None
    assert p_body["total_perda_estimada_reais"] >= 0.0

    resp_bad_price = client.get("/portfolio", params={"preco_mwh": "-50"})
    assert resp_bad_price.status_code == 200
    assert resp_bad_price.json()["total_perda_estimada_reais"] is None


def test_portfolio_404_invalid_date(client: TestClient) -> None:
    resp = client.get("/portfolio", params={"data_emissao": "1999-01-01"})
    assert resp.status_code == 404
    assert "detail" in resp.json()


def test_previsao_ativo_real_with_shap_and_observado(client: TestClient) -> None:
    datas_body = client.get("/datas").json()
    hist_date = datas_body["primeira"]
    latest_date = datas_body["ultima"]

    # 1. Data histórica (replay): observado real presente + TreeSHAP real
    portfolio_hist = client.get(
        "/portfolio", params={"data_emissao": hist_date, "limite": "5"}
    ).json()
    target_id = portfolio_hist["ativos"][0]["ativo"]["id_ons"]

    resp = client.get(
        f"/previsao/{target_id}", params={"data_emissao": hist_date, "preco_mwh": "200"}
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["ativo"]["id_ons"] == target_id
    assert len(body["dias"]) == 7
    assert [d["horizonte"] for d in body["dias"]] == [1, 2, 3, 4, 5, 6, 7]
    assert body["total_perda_estimada_reais"] is not None

    for dia in body["dias"]:
        assert 0.0 <= dia["prob_corte"] <= 1.0
        assert 0.0 <= dia["prob_corte_severo"] <= 1.0
        assert dia["mwh_previsto"] >= 0.0
        assert dia["perda_estimada_reais"] == pytest.approx(
            round(dia["mwh_previsto"] * 200.0, 2), abs=0.02
        )

        # Causas somam 1.00
        causas = dia["causas"]
        soma_causas = causas["ENE"] + causas["CNF"] + causas["REL"]
        assert soma_causas == pytest.approx(1.0, abs=0.01)
        assert dia["causa_provavel"] in ("ENE", "CNF", "REL")

        # Observado real presente no Holdout histórico
        obs = dia["observado"]
        assert obs is not None
        assert isinstance(obs["houve_corte"], bool)
        assert isinstance(obs["corte_severo"], bool)
        assert obs["mwh"] >= 0.0
        if not obs["houve_corte"]:
            assert obs["causa"] is None

        # Drivers TreeSHAP reais presentes e válidos
        drivers = dia["drivers"]
        assert isinstance(drivers, list) and 1 <= len(drivers) <= 4
        for drv in drivers:
            assert isinstance(drv["rotulo"], str) and len(drv["rotulo"]) > 3
            assert math.isfinite(drv["impacto"])

    # 2. Última data (previsão ao vivo: Hoje D+0..D+7 = 8 dias, drivers reais e observado nulo para futuro)
    portfolio_latest = client.get("/portfolio", params={"limite": "5"}).json()
    latest_id = portfolio_latest["ativos"][0]["ativo"]["id_ons"]
    resp_latest = client.get(f"/previsao/{latest_id}", params={"data_emissao": latest_date})
    assert resp_latest.status_code == 200
    latest_body = resp_latest.json()
    assert len(latest_body["dias"]) in (7, 8)
    if len(latest_body["dias"]) == 8:
        assert [d["horizonte"] for d in latest_body["dias"]] == [0, 1, 2, 3, 4, 5, 6, 7]
        assert latest_body["dias"][0]["data_alvo"] == latest_date
    for dia in latest_body["dias"]:
        assert isinstance(dia["drivers"], list) and 1 <= len(dia["drivers"]) <= 4
        if latest_date > "2026-11-30":
            assert dia["observado"] is None


def test_previsao_404_not_found(client: TestClient) -> None:
    resp_id = client.get("/previsao/ID_INEXISTENTE_XYZ")
    assert resp_id.status_code == 404

    resp_date = client.get("/previsao/ID_INEXISTENTE_XYZ", params={"data_emissao": "1999-01-01"})
    assert resp_date.status_code == 404


def test_chat_context_and_tools_with_real_store(client: TestClient) -> None:
    from api.chat import build_system_instruction, execute_tool_call
    from api.schemas import ChatContext

    store = client.app.state.store
    sample_id = next(iter(store.ativos_by_id.keys()))
    sample_ativo = store.ativos_by_id[sample_id]

    ctx = ChatContext(
        data_emissao=store.ultima_data,
        horizonte_index=0,
        preco_mwh=200.0,
        focused_plant_id=sample_id,
    )
    sys_prompt = build_system_instruction(store, ctx)
    assert "CONJUNTO FOCADO PELO USUÁRIO" in sys_prompt
    assert sample_ativo.nome in sys_prompt

    # Tool 1: buscar_conjuntos
    search_res = execute_tool_call(
        store, "buscar_conjuntos", {"termo": sample_ativo.nome[:8], "limite": 5}, ctx
    )
    assert search_res["total_encontrados"] >= 1
    assert any(c["id_ons"] == sample_id for c in search_res["conjuntos"])

    # Tool 2: obter_previsao_conjunto (por nome ou id)
    prev_res = execute_tool_call(
        store, "obter_previsao_conjunto", {"id_ons_ou_nome": sample_ativo.nome}, ctx
    )
    assert prev_res["ativo"]["id_ons"] == sample_id
    assert len(prev_res["dias"]) in (7, 8)

    # Tool 3: listar_top_riscos
    top_res = execute_tool_call(
        store, "listar_top_riscos", {"horizonte_index": 0, "limite": 5}, ctx
    )
    assert len(top_res["top_riscos"]) == 5
    assert top_res["total_conjuntos"] >= 100


def test_chat_endpoint_returns_503_without_api_key(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setattr("api.chat.load_dotenv", lambda *a, **kw: False)

    resp = client.post("/chat", json={"message": "Olá"})
    assert resp.status_code == 503
    assert "GEMINI_API_KEY" in resp.json()["detail"]
