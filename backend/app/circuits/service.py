"""The circuits on the calendar and each circuit's page (F9.2).

    await service.calendar()        # CircuitList (or SeasonUnavailable)
    await service.circuit("spa")    # CircuitDetail, or None for an unknown circuit

- **Which circuits:** those with a layout file (F9.1). The calendar, names and
  race dates come from the season service's cached Jolpica calendar, so this
  adds no Jolpica requests.
- **Facts** come from the database once per circuit and are kept for the
  process's lifetime: the data ends with 2025 and only changes on a reload
  (followed by a deploy). A database failure isn't cached: the page is served
  without facts (`facts_unavailable: true`) and the next request tries again.
- **When Jolpica is down** and nothing is cached, the calendar is a 503; a
  circuit's page still works, named from the database, with `race: null`.
  Only a circuit unknown to both (Madring, new in 2026) is then a 503.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
from collections.abc import Callable

from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.circuits.facts import CircuitFacts, circuit_facts
from app.circuits.layouts import CircuitLayout
from app.season.service import (
    CalendarRace,
    SeasonService,
    SeasonSnapshot,
    SeasonUnavailable,
)

logger = logging.getLogger(__name__)


class CircuitUnavailable(Exception):
    """Neither Jolpica nor the database can name the circuit right now."""


class CircuitRace(BaseModel):
    season: int
    round: int
    name: str
    date: dt.date = Field(description="The race day, local to the circuit")
    start: dt.datetime | None = Field(description="UTC; None while unpublished")


class CircuitSummary(BaseModel):
    circuit_id: str
    name: str
    locality: str | None
    country: str | None
    race: CircuitRace


class CircuitList(BaseModel):
    season: int
    circuits: list[CircuitSummary] = Field(description="In calendar order")
    stale: bool = Field(description="Jolpica is unreachable; this is the last data")


class CircuitDetail(BaseModel):
    circuit_id: str
    name: str
    locality: str | None
    country: str | None
    race: CircuitRace | None = Field(
        description="This season's race here; None when unknown right now"
    )
    layout: CircuitLayout
    facts: CircuitFacts | None = Field(
        description="From the 1950–2025 data; None for a circuit new since then"
    )
    facts_unavailable: bool = Field(
        description="The database couldn't be reached: facts left out this time"
    )
    stale: bool


class _Identity(BaseModel):
    name: str
    locality: str | None
    country: str | None


_IDENTITY = text("SELECT name, locality, country FROM circuits WHERE ref = :ref")


def _race(race: CalendarRace) -> CircuitRace:
    return CircuitRace(
        season=race.season,
        round=race.round,
        name=race.name,
        date=race.date,
        start=race.start,
    )


class CircuitService:
    def __init__(
        self,
        layouts: dict[str, CircuitLayout],
        season: SeasonService,
        session_factory: Callable[[], Session],
    ) -> None:
        self._layouts = layouts
        self._season = season
        self._sessions = session_factory
        self._facts: dict[str, CircuitFacts | None] = {}
        self._identities: dict[str, _Identity | None] = {}

    @property
    def circuit_ids(self) -> frozenset[str]:
        return frozenset(self._layouts)

    async def calendar(self) -> CircuitList:
        """Raises SeasonUnavailable."""
        snapshot = await self._season.current()
        return CircuitList(
            season=(
                snapshot.calendar[0].season if snapshot.calendar else snapshot.season
            ),
            circuits=[
                CircuitSummary(
                    circuit_id=race.circuit.circuit_id,
                    name=race.circuit.name,
                    locality=race.circuit.locality,
                    country=race.circuit.country,
                    race=_race(race),
                )
                for race in sorted(snapshot.calendar, key=lambda r: r.round)
                if race.circuit.circuit_id in self._layouts
            ],
            stale=snapshot.stale,
        )

    async def circuit(self, circuit_id: str) -> CircuitDetail | None:
        """None for a circuit without a layout. Raises CircuitUnavailable."""
        layout = self._layouts.get(circuit_id)
        if layout is None:
            return None

        snapshot: SeasonSnapshot | None
        try:
            snapshot = await self._season.current()
        except SeasonUnavailable:
            snapshot = None
        race = next(
            (r for r in snapshot.calendar if r.circuit.circuit_id == circuit_id),
            None,
        ) if snapshot else None  # fmt: skip

        facts, facts_ok = await asyncio.to_thread(self._cached_facts, circuit_id)
        if race is not None:
            identity = _Identity(
                name=race.circuit.name,
                locality=race.circuit.locality,
                country=race.circuit.country,
            )
        else:
            identity = await asyncio.to_thread(self._cached_identity, circuit_id)
            if identity is None:
                raise CircuitUnavailable

        return CircuitDetail(
            circuit_id=circuit_id,
            name=identity.name,
            locality=identity.locality,
            country=identity.country,
            race=_race(race) if race else None,
            layout=layout,
            facts=facts,
            facts_unavailable=not facts_ok,
            stale=snapshot.stale if snapshot else True,
        )

    # --- the database (run in a worker thread) ---------------------------------

    def _cached_facts(self, circuit_id: str) -> tuple[CircuitFacts | None, bool]:
        """(facts, True), or (None, False) when the database failed."""
        if circuit_id in self._facts:
            return self._facts[circuit_id], True
        try:
            with self._sessions() as session:
                facts = circuit_facts(session, circuit_id)
        except SQLAlchemyError as exc:
            # The error class only: driver messages can include host details.
            logger.warning(
                "Circuit facts failed: %s",
                type(exc).__name__,
                extra={"event": "circuit_facts", "outcome": "error",
                       "circuit_id": circuit_id},
            )  # fmt: skip
            return None, False
        self._facts[circuit_id] = facts
        return facts, True

    def _cached_identity(self, circuit_id: str) -> _Identity | None:
        if circuit_id in self._identities:
            return self._identities[circuit_id]
        try:
            with self._sessions() as session:
                row = session.execute(_IDENTITY, {"ref": circuit_id}).first()
        except SQLAlchemyError as exc:
            logger.warning("Circuit name lookup failed: %s", type(exc).__name__)
            return None
        identity = (
            _Identity(name=row[0], locality=row[1], country=row[2]) if row else None
        )
        if identity is not None:
            self._identities[circuit_id] = identity
        return identity
