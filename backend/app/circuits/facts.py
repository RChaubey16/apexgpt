"""A circuit's history from the 1950–2025 data (F9.2).

Read-only queries on the F1 tables, by Jolpica's circuit_id (`circuits.ref`):

- the first Grand Prix and the number held;
- the top 3 drivers and teams by wins (ties broken by the latest win);
- the last 5 winners (a shared drive lists both drivers);
- how often the pole-sitter (grid 1) won;
- the lap record: the fastest race lap since the current layout
  (history.record_since), from 2004 data.

A circuit with no races in the data (new this season) gets `None`.
"""

from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.circuits.history import LAYOUT_SINCE, record_since

DATA_THROUGH = 2025
TOP = 3
RECENT = 5


class WinCount(BaseModel):
    name: str
    wins: int


class Winner(BaseModel):
    season: int
    drivers: list[str] = Field(description="More than one for a shared drive")
    constructor: str


class PoleConversion(BaseModel):
    wins_from_pole: int
    races: int = Field(description="Races with a known pole-sitter")


class LapRecord(BaseModel):
    time_ms: int
    driver: str
    constructor: str
    season: int
    layout_since: int = Field(description="Laps from this season on are counted")


class CircuitFacts(BaseModel):
    data_through: int = DATA_THROUGH
    first_grand_prix: int
    grands_prix: int
    top_drivers: list[WinCount]
    top_constructors: list[WinCount]
    recent_winners: list[Winner]
    pole: PoleConversion | None
    lap_record: LapRecord | None


_SUMMARY = text("""
    SELECT min(r.season), count(*)
    FROM races r JOIN circuits c USING (circuit_id)
    WHERE c.ref = :ref
""")

_TOP_DRIVERS = text("""
    SELECT d.forename || ' ' || d.surname, count(DISTINCT r.race_id) AS wins
    FROM results res
    JOIN races r USING (race_id)
    JOIN circuits c USING (circuit_id)
    JOIN drivers d USING (driver_id)
    WHERE c.ref = :ref AND res.position = 1
    GROUP BY d.driver_id, d.forename, d.surname
    ORDER BY wins DESC, max(r.season) DESC, d.surname
    LIMIT :top
""")

_TOP_CONSTRUCTORS = text("""
    SELECT k.name, count(DISTINCT r.race_id) AS wins
    FROM results res
    JOIN races r USING (race_id)
    JOIN circuits c USING (circuit_id)
    JOIN constructors k USING (constructor_id)
    WHERE c.ref = :ref AND res.position = 1
    GROUP BY k.constructor_id, k.name
    ORDER BY wins DESC, max(r.season) DESC, k.name
    LIMIT :top
""")

_RECENT = text("""
    SELECT r.season,
           array_agg(d.forename || ' ' || d.surname ORDER BY res.result_id),
           min(k.name)
    FROM results res
    JOIN races r USING (race_id)
    JOIN circuits c USING (circuit_id)
    JOIN drivers d USING (driver_id)
    JOIN constructors k USING (constructor_id)
    WHERE c.ref = :ref AND res.position = 1
    GROUP BY r.race_id, r.season, r.round
    ORDER BY r.season DESC, r.round DESC
    LIMIT :recent
""")

# A race counts when someone started from grid 1; it's a win from pole when a
# winner (any driver of a shared winning car) started there.
_POLE = text("""
    SELECT count(*) FILTER (WHERE won), count(*)
    FROM (
        SELECT bool_or(res.position = 1 AND res.grid = 1) AS won
        FROM results res
        JOIN races r USING (race_id)
        JOIN circuits c USING (circuit_id)
        WHERE c.ref = :ref
        GROUP BY r.race_id
        HAVING bool_or(res.grid = 1)
    ) AS per_race
""")

_LAP_RECORD = text("""
    SELECT res.fastest_lap_ms, d.forename || ' ' || d.surname, k.name, r.season
    FROM results res
    JOIN races r USING (race_id)
    JOIN circuits c USING (circuit_id)
    JOIN drivers d USING (driver_id)
    JOIN constructors k USING (constructor_id)
    WHERE c.ref = :ref AND r.season >= :since AND res.fastest_lap_ms IS NOT NULL
    ORDER BY res.fastest_lap_ms, r.season, res.result_id
    LIMIT 1
""")


def circuit_facts(session: Session, circuit_id: str) -> CircuitFacts | None:
    """The circuit's facts, or None when it has no races in the data.

    Raises SQLAlchemyError when the database fails.
    """
    params = {"ref": circuit_id}
    first, held = session.execute(_SUMMARY, params).one()
    if not held:
        return None

    def counts(query: object) -> list[WinCount]:
        rows = session.execute(query, {**params, "top": TOP}).all()  # type: ignore[call-overload]
        return [WinCount(name=name, wins=wins) for name, wins in rows]

    recent = [
        Winner(season=season, drivers=list(drivers), constructor=constructor)
        for season, drivers, constructor in session.execute(
            _RECENT, {**params, "recent": RECENT}
        ).all()
    ]
    from_pole, with_pole = session.execute(_POLE, params).one()

    lap_record = None
    if circuit_id in LAYOUT_SINCE:  # never guess a layout's age
        since = record_since(circuit_id)
        row = session.execute(_LAP_RECORD, {**params, "since": since}).first()
        if row is not None:
            time_ms, driver, constructor, season = row
            lap_record = LapRecord(
                time_ms=time_ms,
                driver=driver,
                constructor=constructor,
                season=season,
                layout_since=since,
            )

    return CircuitFacts(
        first_grand_prix=first,
        grands_prix=held,
        top_drivers=counts(_TOP_DRIVERS),
        top_constructors=counts(_TOP_CONSTRUCTORS),
        recent_winners=recent,
        pole=(
            PoleConversion(wins_from_pole=from_pole, races=with_pole)
            if with_pole
            else None
        ),
        lap_record=lap_record,
    )
