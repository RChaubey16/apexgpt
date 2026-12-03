"""The circuits on the calendar, and one circuit's page (F9.2).

`GET /api/circuits`: this season's circuits in calendar order, each with its
race (round, name, date, UTC start). 503 when Jolpica can't be reached and
nothing is cached.

    {"season": 2026, "stale": false,
     "circuits": [{"circuit_id": "albert_park", "name": "Albert Park Grand Prix
                   Circuit", "locality": "Melbourne", "country": "Australia",
                   "race": {"season": 2026, "round": 1, "name": "Australian Grand
                            Prix", "date": "2026-03-08", "start": "..."}}, ...]}

`GET /api/circuits/{circuit_id}` (Jolpica's id, e.g. `yas_marina`): the 3D
layout (F9.1), this season's race, and facts from the 1950–2025 data.

    {"circuit_id": "yas_marina", "name": "Yas Marina Circuit", ...,
     "race": {...} | null,
     "layout": {"points": [[x, y, z], ...], "corners": [{"number": 1,
                "index": 26}, ...], "length_m": 5281, "turns": 16,
                "lap": {"lap_time_ms": 85926, "speeds_kph": [286.3, ...]},
                ...},
     "facts": {"first_grand_prix": 2009, "grands_prix": 17,
               "top_drivers": [{"name": "Max Verstappen", "wins": 5}, ...],
               "top_constructors": [...], "recent_winners": [{"season": 2025,
               "drivers": ["Max Verstappen"], "constructor": "Red Bull"}, ...],
               "pole": {"wins_from_pole": 12, "races": 17},
               "lap_record": {"time_ms": 85637, "driver": "Kevin Magnussen",
                              "season": 2024, "layout_since": 2021, ...},
               "data_through": 2025} | null,
     "facts_unavailable": false, "stale": false}

`facts` is null for a circuit new since 2025; `facts_unavailable: true` means
the database couldn't be reached this time. 404 for an unknown circuit; 503
when the circuit can't be named (Jolpica and the database both down).

Both: 429 with Retry-After over the per-IP limit (RATE_LIMIT_CIRCUITS).
Browsers may cache a response for a minute.
"""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.circuits.layouts import CIRCUIT_ID_PATTERN
from app.circuits.service import (
    CircuitDetail,
    CircuitList,
    CircuitService,
    CircuitUnavailable,
)
from app.core.rate_limit import rate_limit
from app.season.service import SeasonUnavailable

router = APIRouter(prefix="/api/circuits", tags=["circuits"])

UNAVAILABLE = "Circuit data is unavailable right now; please try again later"
NOT_FOUND = "No such circuit on this season's calendar"
BROWSER_CACHE_SECONDS = 60


class ErrorResponse(BaseModel):
    detail: str


def get_circuit_service(request: Request) -> CircuitService:
    return request.app.state.circuit_service


def _unavailable() -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": UNAVAILABLE},
        headers={"Cache-Control": "no-store"},
    )


@router.get(
    "",
    response_model=CircuitList,
    responses={429: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
    dependencies=[Depends(rate_limit("circuits"))],
)
async def list_circuits(
    service: Annotated[CircuitService, Depends(get_circuit_service)],
    response: Response,
) -> CircuitList | JSONResponse:
    try:
        circuits = await service.calendar()
    except SeasonUnavailable:
        return _unavailable()
    response.headers["Cache-Control"] = f"public, max-age={BROWSER_CACHE_SECONDS}"
    return circuits


@router.get(
    "/{circuit_id}",
    response_model=CircuitDetail,
    responses={
        404: {"model": ErrorResponse},
        429: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
    dependencies=[Depends(rate_limit("circuits"))],
)
async def get_circuit(
    circuit_id: Annotated[str, Path(max_length=50)],
    service: Annotated[CircuitService, Depends(get_circuit_service)],
    response: Response,
) -> CircuitDetail | JSONResponse:
    if not re.fullmatch(CIRCUIT_ID_PATTERN, circuit_id):
        return _not_found()
    try:
        detail = await service.circuit(circuit_id)
    except CircuitUnavailable:
        return _unavailable()
    if detail is None:
        return _not_found()
    # Don't let a browser keep a page missing its facts or race.
    cacheable = not detail.facts_unavailable and not detail.stale
    response.headers["Cache-Control"] = (
        f"public, max-age={BROWSER_CACHE_SECONDS}" if cacheable else "no-store"
    )
    return detail


def _not_found() -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND, content={"detail": NOT_FOUND}
    )
