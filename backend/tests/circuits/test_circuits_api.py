"""GET /api/circuits and /api/circuits/{circuit_id} (F9.2), on fakes."""

import pytest
from fastapi.testclient import TestClient

from app.api.routes.circuits import NOT_FOUND, UNAVAILABLE
from app.main import create_app
from tests.circuits.fakes import FakeDatabase, FakeSeason, make_service
from tests.conftest import make_settings


@pytest.fixture
def setup(monkeypatch) -> tuple[TestClient, FakeSeason, FakeDatabase]:
    app = create_app(make_settings(environment="test"))
    service, season, db = make_service(monkeypatch)
    app.state.circuit_service = service
    return TestClient(app), season, db


def test_list(setup) -> None:
    client, _, _ = setup
    response = client.get("/api/circuits")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=60"
    body = response.json()
    assert set(body) == {"season", "circuits", "stale"}
    first = body["circuits"][0]
    assert first == {
        "circuit_id": "spa", "name": "Belgian Circuit", "locality": "Belgian",
        "country": "Country",
        "race": {"season": 2026, "round": 1, "name": "Belgian Grand Prix",
                 "date": "2026-01-08", "start": "2026-01-08T13:00:00Z"},
    }  # fmt: skip


def test_list_unavailable_is_a_safe_503(setup) -> None:
    client, season, _ = setup
    season.down = True
    response = client.get("/api/circuits")
    assert response.status_code == 503
    assert response.json() == {"detail": UNAVAILABLE}
    assert response.headers["cache-control"] == "no-store"


def test_circuit(setup) -> None:
    client, _, _ = setup
    response = client.get("/api/circuits/yas_marina")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=60"
    body = response.json()
    assert set(body) == {
        "circuit_id", "name", "locality", "country", "race", "layout", "facts",
        "facts_unavailable", "stale",
    }  # fmt: skip
    layout = body["layout"]
    assert layout["turns"] == 16 and len(layout["corners"]) == 16
    assert len(layout["points"][0]) == 3
    assert len(layout["lap"]["speeds_kph"]) == len(layout["points"])
    assert layout["lap"]["lap_time_ms"] > 0
    assert body["facts"]["top_drivers"] == [{"name": "Michael Schumacher", "wins": 6}]
    assert body["facts"]["data_through"] == 2025


@pytest.mark.parametrize(
    "circuit_id", ["imola", "nowhere", "Spa", "spa-francorchamps", "x" * 60, "%00"]
)
def test_unknown_or_malformed_circuit_is_404(setup, circuit_id: str) -> None:
    client, _, _ = setup
    response = client.get(f"/api/circuits/{circuit_id}")
    assert response.status_code in (404, 422)
    if response.status_code == 404:
        assert response.json() == {"detail": NOT_FOUND}


def test_a_page_missing_facts_is_not_cached_by_browsers(setup) -> None:
    client, _, db = setup
    db.down = True
    response = client.get("/api/circuits/spa")
    assert response.status_code == 200
    assert response.json()["facts_unavailable"] is True
    assert response.headers["cache-control"] == "no-store"


def test_a_stale_page_is_not_cached_by_browsers(setup) -> None:
    client, season, _ = setup
    season.down = True
    response = client.get("/api/circuits/spa")
    assert response.status_code == 200
    assert response.json()["race"] is None
    assert response.headers["cache-control"] == "no-store"


def test_unnameable_circuit_is_a_safe_503(setup) -> None:
    client, season, _ = setup
    season.down = True
    response = client.get("/api/circuits/madring")
    assert response.status_code == 503
    assert response.json() == {"detail": UNAVAILABLE}


def test_rate_limited(monkeypatch) -> None:
    app = create_app(make_settings(environment="test", rate_limit_circuits="2/minute"))
    service, _, _ = make_service(monkeypatch)
    app.state.circuit_service = service
    client = TestClient(app)
    assert client.get("/api/circuits").status_code == 200
    assert client.get("/api/circuits/spa").status_code == 200
    response = client.get("/api/circuits")
    assert response.status_code == 429
    assert "retry-after" in response.headers
