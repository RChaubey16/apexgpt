"""Fakes for the circuits tests (F9.2): a season service with a fixed
snapshot, and a database stand-in for the facts and circuit names."""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy.exc import OperationalError

from app.circuits import service as service_module
from app.circuits.facts import CircuitFacts, PoleConversion, WinCount, Winner
from app.circuits.layouts import load_layouts
from app.circuits.service import CircuitService
from app.season.service import (
    CalendarRace,
    Champions,
    CircuitInfo,
    SeasonSnapshot,
    SeasonUnavailable,
)

NOW = dt.datetime(2026, 11, 30, 9, 0, tzinfo=dt.UTC)


def calendar_race(rnd: int, circuit_id: str, name: str) -> CalendarRace:
    return CalendarRace(
        season=2026,
        round=rnd,
        name=f"{name} Grand Prix",
        circuit=CircuitInfo(
            circuit_id=circuit_id, name=f"{name} Circuit", locality=name,
            country="Country",
        ),
        date=dt.date(2026, 1, 1) + dt.timedelta(weeks=rnd),
        start=dt.datetime(2026, 1, 1, 13, tzinfo=dt.UTC) + dt.timedelta(weeks=rnd),
    )  # fmt: skip


CALENDAR = [
    calendar_race(3, "yas_marina", "Abu Dhabi"),
    calendar_race(1, "spa", "Belgian"),
    calendar_race(2, "imola", "Emilia Romagna"),  # no layout: left out
    calendar_race(4, "madring", "Madrid"),
]


def snapshot(*, stale: bool = False, races: list[CalendarRace] | None = None):
    return SeasonSnapshot(
        season=2026,
        round=22,
        total_rounds=23,
        complete=False,
        drivers=[],
        constructors=[],
        next_race=None,
        champions=Champions(driver_id=None, constructor_id=None),
        fetched_at=NOW,
        stale=stale,
        calendar=CALENDAR if races is None else races,
    )


class FakeSeason:
    def __init__(self, snap: SeasonSnapshot | None = None) -> None:
        self.snap = snap if snap is not None else snapshot()
        self.down = False

    async def current(self) -> SeasonSnapshot:
        if self.down:
            raise SeasonUnavailable
        return self.snap


FACTS = CircuitFacts(
    first_grand_prix=1950,
    grands_prix=58,
    top_drivers=[WinCount(name="Michael Schumacher", wins=6)],
    top_constructors=[WinCount(name="Ferrari", wins=14)],
    recent_winners=[
        Winner(season=2025, drivers=["Oscar Piastri"], constructor="McLaren")
    ],
    pole=PoleConversion(wins_from_pole=21, races=58),
    lap_record=None,
)

NAMES = {
    "spa": ("Circuit de Spa-Francorchamps", "Spa", "Belgium"),
    "yas_marina": ("Yas Marina Circuit", "Abu Dhabi", "UAE"),
}


class FakeDatabase:
    """Stands in for the session factory and circuit_facts."""

    def __init__(self) -> None:
        self.down = False
        self.facts_calls: list[str] = []

    def facts(self, _session: Any, circuit_id: str) -> CircuitFacts | None:
        if self.down:
            raise OperationalError("SELECT", {}, Exception("connection refused"))
        self.facts_calls.append(circuit_id)
        return None if circuit_id == "madring" else FACTS

    def session(self) -> FakeSession:
        return FakeSession(self)


class FakeSession:
    def __init__(self, db: FakeDatabase) -> None:
        self.db = db

    def __enter__(self) -> FakeSession:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def execute(self, _query: Any, params: dict[str, str]) -> FakeResult:
        if self.db.down:
            raise OperationalError("SELECT", {}, Exception("connection refused"))
        return FakeResult(NAMES.get(params["ref"]))


class FakeResult:
    def __init__(self, row: tuple[str, str, str] | None) -> None:
        self.row = row

    def first(self) -> tuple[str, str, str] | None:
        return self.row


def make_service(
    monkeypatch: Any, season: FakeSeason | None = None
) -> tuple[CircuitService, FakeSeason, FakeDatabase]:
    season = season or FakeSeason()
    db = FakeDatabase()
    monkeypatch.setattr(service_module, "circuit_facts", db.facts)
    service = CircuitService(load_layouts(), season, db.session)  # type: ignore[arg-type]
    return service, season, db
