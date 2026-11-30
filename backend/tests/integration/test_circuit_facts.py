"""Integration tests for the circuit facts queries (F9.2) on a small,
hand-built dataset: a shared winning drive, wins from pole and not, ties in
the win counts, and fastest laps before the current layout and before 2004.

Skipped unless TEST_DATABASE_URL is set (see test_database.py for the warning).
"""

import datetime as dt
import os
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, select
from sqlalchemy.orm import Session

from app.circuits import facts as facts_module
from app.circuits.facts import circuit_facts
from app.core.config import normalise_database_url
from app.db.models import Circuit, Constructor, Driver, Race, Result, Season, Status

pytestmark = pytest.mark.integration

_RAW_URL = os.environ.get("TEST_DATABASE_URL")
if not _RAW_URL:
    pytest.skip("TEST_DATABASE_URL not set", allow_module_level=True)

DATABASE_URL = normalise_database_url(_RAW_URL)
ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"

# Circuit "albert_park" (layout since 2022), and an empty "madring".
# Drivers: 1 Ann A, 2 Bob B, 3 Cat C. Teams: 1 Xteam, 2 Yteam.
# Races at albert_park:
#   1958 R1: Ann and Cat share Yteam's winning car, from grid 3 (no pole win).
#   2005 R1: Ann wins from pole; the fastest lap of all (60.000 s), but on
#            the old layout, so it isn't the record.
#   2022 R1: Bob wins from grid 2; Cat started on pole. Bob's lap 80.500 s.
#   2023 R1: Bob wins from pole; Ann's lap 79.900 s: the record.
#   2024 R1: Ann wins from pole.


def _alembic_config() -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.attributes["database_url"] = DATABASE_URL
    return cfg


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(DATABASE_URL, connect_args={"prepare_threshold": None})
    command.upgrade(_alembic_config(), "head")
    yield eng
    command.downgrade(_alembic_config(), "base")
    eng.dispose()


@pytest.fixture(scope="module")
def session(engine: Engine) -> Iterator[Session]:
    with engine.connect() as conn:
        trans = conn.begin()
        with Session(bind=conn, join_transaction_mode="create_savepoint") as s:
            _load(s)
            yield s
        trans.rollback()


def _load(s: Session) -> None:
    years = (1958, 2005, 2022, 2023, 2024)
    s.add_all(
        [Season(year=y, wikipedia_url=f"https://w/{y}") for y in years]
        + [
            Circuit(circuit_id=1, ref="albert_park", name="Albert Park"),
            Circuit(circuit_id=2, ref="madring", name="Madring"),
            Driver(driver_id=1, ref="ann", forename="Ann", surname="A"),
            Driver(driver_id=2, ref="bob", forename="Bob", surname="B"),
            Driver(driver_id=3, ref="cat", forename="Cat", surname="C"),
            Constructor(constructor_id=1, ref="xteam", name="Xteam"),
            Constructor(constructor_id=2, ref="yteam", name="Yteam"),
            Status(status="Finished"),
        ]
    )
    s.flush()
    finished = s.execute(select(Status.status_id)).scalar_one()
    s.add_all(
        Race(race_id=i, season=y, round=1, name="Australian Grand Prix",
             circuit_id=1, date=dt.date(y, 3, 1))
        for i, y in enumerate(years, start=1)
    )  # fmt: skip
    s.flush()

    n = iter(range(1, 100))

    def result(race: int, driver: int, team: int, pos: int | None, grid: int,
               lap_ms: int | None = None) -> Result:  # fmt: skip
        return Result(
            result_id=next(n), race_id=race, driver_id=driver, constructor_id=team,
            position=pos, position_order=pos or 9, grid=grid,
            points=Decimal("0"), laps=58, status_id=finished,
            fastest_lap_ms=lap_ms,
        )  # fmt: skip

    s.add_all(
        [
            result(1, 1, 2, 1, 3),  # 1958: shared drive
            result(1, 3, 2, 1, 3),
            result(1, 2, 1, 2, 1),
            result(2, 1, 1, 1, 1, 60_000),  # 2005: old layout
            result(2, 2, 2, 2, 2, 70_000),
            result(3, 2, 2, 1, 2, 80_500),  # 2022
            result(3, 3, 1, 2, 1, 81_000),
            result(4, 2, 2, 1, 1, 80_100),  # 2023
            result(4, 1, 1, 2, 2, 79_900),
            result(5, 1, 1, 1, 1),  # 2024
            result(5, 2, 2, 2, 2),
        ]
    )
    s.flush()


def test_facts(session: Session) -> None:
    facts = circuit_facts(session, "albert_park")
    assert facts is not None
    assert (facts.first_grand_prix, facts.grands_prix) == (1958, 5)
    # Ann: 1958 (shared), 2005, 2024. Bob: 2022, 2023. Cat: 1958.
    assert [(w.name, w.wins) for w in facts.top_drivers] == [
        ("Ann A", 3), ("Bob B", 2), ("Cat C", 1),
    ]  # fmt: skip
    # The shared 1958 car counts once for Yteam.
    assert [(w.name, w.wins) for w in facts.top_constructors] == [
        ("Yteam", 3), ("Xteam", 2),
    ]  # fmt: skip
    assert [(w.season, w.drivers, w.constructor) for w in facts.recent_winners] == [
        (2024, ["Ann A"], "Xteam"),
        (2023, ["Bob B"], "Yteam"),
        (2022, ["Bob B"], "Yteam"),
        (2005, ["Ann A"], "Xteam"),
        (1958, ["Ann A", "Cat C"], "Yteam"),
    ]
    # Won from pole in 2005, 2023 and 2024; not in 1958 or 2022.
    assert (facts.pole.wins_from_pole, facts.pole.races) == (3, 5)


def test_the_lap_record_counts_only_the_current_layout(session: Session) -> None:
    record = circuit_facts(session, "albert_park").lap_record
    assert record is not None
    assert (record.time_ms, record.driver, record.constructor, record.season) == (
        79_900, "Ann A", "Xteam", 2023,
    )  # fmt: skip
    assert record.layout_since == 2022


def test_without_a_layout_year_there_is_no_lap_record(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(facts_module, "LAYOUT_SINCE", {})
    assert circuit_facts(session, "albert_park").lap_record is None


def test_a_circuit_without_races_has_no_facts(session: Session) -> None:
    assert circuit_facts(session, "madring") is None
    assert circuit_facts(session, "nowhere") is None
