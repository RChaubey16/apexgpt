"""Checks on the committed layout files (backend/app/circuits/layouts/)."""

import json
import math
from pathlib import Path

import pytest

from circuits import geometry
from circuits.__main__ import DEFAULT_OUT
from circuits.calendar import BY_ID, CIRCUITS
from circuits.corners import CORNERS
from circuits.layout import CircuitLayout

IDS = [c.circuit_id for c in CIRCUITS]


def load(circuit_id: str) -> CircuitLayout:
    return CircuitLayout.model_validate_json(
        (DEFAULT_OUT / f"{circuit_id}.json").read_text()
    )


def test_one_file_per_calendar_circuit() -> None:
    assert sorted(p.stem for p in DEFAULT_OUT.glob("*.json")) == sorted(IDS)


def test_files_are_small() -> None:
    for path in DEFAULT_OUT.glob("*.json"):
        assert path.stat().st_size < 40_000, path.name


@pytest.mark.parametrize("circuit_id", IDS)
def test_layout_is_consistent(circuit_id: str) -> None:
    layout = load(circuit_id)
    source = BY_ID[circuit_id]
    xy = [(p[0], p[1]) for p in layout.points]

    assert layout.circuit_id == circuit_id
    assert layout.turns == source.turns == len(layout.corners)
    assert layout.direction == source.direction == geometry.direction(xy)
    # The loop closes: the last point is one step from the first.
    assert math.dist(xy[-1], xy[0]) < 2 * layout.step_m
    # The drawn lap is within 3% of the official length.
    assert geometry.loop_length(xy) == pytest.approx(layout.length_m, rel=0.03)
    assert layout.elevation.flat == source.flat


@pytest.mark.parametrize("circuit_id", IDS)
def test_corner_table(circuit_id: str) -> None:
    fractions = CORNERS[circuit_id]
    assert len(fractions) == BY_ID[circuit_id].turns
    assert list(fractions) == sorted(set(fractions))
    assert all(0 < f < 1 for f in fractions)


def test_corner_table_has_no_unknown_circuits() -> None:
    assert set(CORNERS) == set(IDS)


@pytest.mark.parametrize(
    ("circuit_id", "low", "high"),
    [
        ("spa", 85, 115),  # ~100 m between La Source and Les Combes
        ("red_bull_ring", 45, 70),
        ("monaco", 30, 55),
        ("interlagos", 30, 50),
        ("yas_marina", 0, 12),  # built on flat reclaimed land
        ("shanghai", 0, 12),
    ],
)
def test_elevation_is_plausible(circuit_id: str, low: float, high: float) -> None:
    climb = max(p[2] for p in load(circuit_id).points)
    assert low <= climb <= high


def test_monaco_starts_on_the_pit_straight() -> None:
    # Ste Devote (turn 1) is ~200 m after the line, not most of a lap.
    layout = load("monaco")
    assert layout.corners[0].index * layout.step_m < 300


def test_files_are_compact_json() -> None:
    text = (DEFAULT_OUT / "spa.json").read_text()
    assert text.endswith("\n")
    assert json.loads(text)["schema_version"] == 1
    assert ", " not in text


def test_default_out_is_the_backend() -> None:
    assert DEFAULT_OUT.parts[-4:] == ("backend", "app", "circuits", "layouts")
    assert isinstance(DEFAULT_OUT, Path)
