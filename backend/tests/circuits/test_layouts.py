"""The committed layout files (F9.1) and their loader (F9.2)."""

import json
import shutil
from pathlib import Path

import pytest

from app.circuits.history import FASTEST_LAPS_FROM, LAYOUT_SINCE, record_since
from app.circuits.layouts import LAYOUTS_DIR, LayoutError, load_layouts


def test_every_committed_layout_loads() -> None:
    layouts = load_layouts()
    assert len(layouts) == 23
    yas = layouts["yas_marina"]
    assert (yas.turns, yas.direction, yas.length_m) == (16, "anticlockwise", 5281)
    assert [c.number for c in yas.corners] == list(range(1, 17))
    assert layouts["marina_bay"].elevation.flat
    assert len(yas.lap.speeds_kph) == len(yas.points)
    assert 80_000 < yas.lap.lap_time_ms < 92_000  # the record is 1:25.637


def test_every_layout_has_a_layout_since_year() -> None:
    assert set(LAYOUT_SINCE) == set(load_layouts())


def test_record_since_starts_no_earlier_than_the_fastest_lap_data() -> None:
    assert record_since("interlagos") == FASTEST_LAPS_FROM  # layout from 1990
    assert record_since("albert_park") == 2022
    assert record_since("somewhere_new") == FASTEST_LAPS_FROM


@pytest.fixture
def layouts_copy(tmp_path: Path) -> Path:
    for name in ("spa.json", "monza.json"):
        shutil.copy(LAYOUTS_DIR / name, tmp_path / name)
    return tmp_path


def _edit(path: Path, **changes: object) -> None:
    data = json.loads(path.read_text())
    data.update(changes)
    path.write_text(json.dumps(data))


def test_load_layouts_from_a_directory(layouts_copy: Path) -> None:
    assert sorted(load_layouts(layouts_copy)) == ["monza", "spa"]


@pytest.mark.parametrize(
    "changes",
    [
        {"turns": 20},  # the corners no longer match the official count
        {"corners": []},
        {"schema_version": 1},  # before the modelled lap
        {"lap": {"lap_time_ms": 80000, "speeds_kph": [200.0]}},  # one per point
        {"lap": {"lap_time_ms": 0, "speeds_kph": []}},
        {"direction": "sideways"},
        {"points": [[0, 0, 0]]},
        {"unexpected": True},
        {"circuit_id": "Spa Francorchamps"},
    ],
)
def test_an_invalid_layout_stops_loading(layouts_copy: Path, changes: dict) -> None:
    _edit(layouts_copy / "spa.json", **changes)
    with pytest.raises(LayoutError, match="spa.json"):
        load_layouts(layouts_copy)


def test_a_file_named_for_another_circuit_is_rejected(layouts_copy: Path) -> None:
    _edit(layouts_copy / "spa.json", circuit_id="monza")
    with pytest.raises(LayoutError, match="holds the layout of monza"):
        load_layouts(layouts_copy)


def test_unreadable_json_is_rejected(layouts_copy: Path) -> None:
    (layouts_copy / "spa.json").write_text("{not json")
    with pytest.raises(LayoutError):
        load_layouts(layouts_copy)


def test_an_empty_directory_is_rejected(tmp_path: Path) -> None:
    with pytest.raises(LayoutError, match="no circuit layouts"):
        load_layouts(tmp_path)
