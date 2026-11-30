"""CircuitService (F9.2) on a fake season service and a fake database."""

import asyncio
import datetime as dt
import logging

import pytest

from app.circuits.service import CircuitUnavailable
from app.season.service import SeasonUnavailable
from tests.circuits.fakes import FACTS, make_service, snapshot


def run(coro):
    return asyncio.run(coro)


def test_calendar_lists_circuits_with_layouts_in_round_order(monkeypatch) -> None:
    service, _, _ = make_service(monkeypatch)
    result = run(service.calendar())
    assert result.season == 2026 and result.stale is False
    assert [c.circuit_id for c in result.circuits] == ["spa", "yas_marina", "madring"]
    spa = result.circuits[0]
    assert (spa.name, spa.locality, spa.race.round) == ("Belgian Circuit", "Belgian", 1)
    assert spa.race.start == dt.datetime(2026, 1, 8, 13, tzinfo=dt.UTC)


def test_calendar_passes_on_stale_and_unavailable(monkeypatch) -> None:
    service, season, _ = make_service(monkeypatch)
    season.snap = snapshot(stale=True)
    assert run(service.calendar()).stale is True
    season.down = True
    with pytest.raises(SeasonUnavailable):
        run(service.calendar())


def test_circuit_page(monkeypatch) -> None:
    service, _, db = make_service(monkeypatch)
    page = run(service.circuit("yas_marina"))
    assert page is not None
    assert (page.name, page.race.round, page.race.name) == (
        "Abu Dhabi Circuit", 3, "Abu Dhabi Grand Prix",
    )  # fmt: skip
    assert page.layout.circuit_id == "yas_marina" and page.layout.turns == 16
    assert page.facts == FACTS
    assert page.facts_unavailable is False and page.stale is False
    assert db.facts_calls == ["yas_marina"]


def test_facts_are_cached_per_circuit(monkeypatch) -> None:
    service, _, db = make_service(monkeypatch)
    for _ in range(3):
        run(service.circuit("spa"))
    run(service.circuit("madring"))
    run(service.circuit("madring"))
    assert db.facts_calls == ["spa", "madring"]  # "no data" is cached too


def test_a_new_circuit_has_no_facts(monkeypatch) -> None:
    service, _, _ = make_service(monkeypatch)
    page = run(service.circuit("madring"))
    assert page.facts is None and page.facts_unavailable is False
    assert page.race.name == "Madrid Grand Prix"


def test_unknown_circuit_is_none(monkeypatch) -> None:
    service, _, _ = make_service(monkeypatch)
    assert run(service.circuit("imola")) is None  # on the calendar, no layout
    assert run(service.circuit("nowhere")) is None


def test_a_database_failure_leaves_facts_out_and_is_retried(
    monkeypatch, caplog: pytest.LogCaptureFixture
) -> None:
    service, _, db = make_service(monkeypatch)
    db.down = True
    with caplog.at_level(logging.WARNING):
        page = run(service.circuit("spa"))
    assert page.facts is None and page.facts_unavailable is True
    assert "OperationalError" in caplog.text
    assert "connection refused" not in caplog.text  # driver details stay out
    db.down = False
    assert run(service.circuit("spa")).facts == FACTS  # not cached as missing


def test_without_jolpica_the_page_is_named_from_the_database(monkeypatch) -> None:
    service, season, _ = make_service(monkeypatch)
    season.down = True
    page = run(service.circuit("spa"))
    assert (page.name, page.locality, page.country) == (
        "Circuit de Spa-Francorchamps", "Spa", "Belgium",
    )  # fmt: skip
    assert page.race is None and page.stale is True
    assert page.facts == FACTS


def test_a_circuit_nobody_can_name_is_unavailable(monkeypatch) -> None:
    service, season, db = make_service(monkeypatch)
    season.down = True
    with pytest.raises(CircuitUnavailable):
        run(service.circuit("madring"))  # not in the 1950–2025 data
    db.down = True
    with pytest.raises(CircuitUnavailable):
        run(service.circuit("spa"))


def test_a_circuit_missing_from_the_calendar_is_named_from_the_database(
    monkeypatch,
) -> None:
    service, season, _ = make_service(monkeypatch)
    season.snap = snapshot(races=[])
    page = run(service.circuit("spa"))
    assert page.name == "Circuit de Spa-Francorchamps" and page.race is None
    assert page.stale is False
