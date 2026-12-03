import json
import math
from collections.abc import Sequence
from pathlib import Path

import pytest
from pydantic import ValidationError

from circuits import __main__ as cli
from circuits import geometry, layout, speed
from circuits.calendar import CircuitSource
from circuits.layout import CircuitLayout, build_layout

TEST_ID = "test_ring"


def circle_lonlat(*, clockwise: bool, n: int = 120) -> list[tuple[float, float]]:
    """A ~3.1 km circular track near Abu Dhabi, closed like the source files."""
    sign = -1 if clockwise else 1
    pts = [
        (
            54.6 + 0.005 * math.cos(sign * 2 * math.pi * i / n),
            24.47 + 0.0045 * math.sin(sign * 2 * math.pi * i / n),
        )
        for i in range(n)
    ]
    return [*pts, pts[0]]


@pytest.fixture(autouse=True)
def test_corners(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(layout.CORNERS, TEST_ID, (0.25, 0.5, 0.75))


def hills(lonlat: Sequence[tuple[float, float]]) -> list[float]:
    """Higher in the north: 10 m + 1 m per 0.0001° of latitude above 24.47."""
    return [10 + (lat - 24.47) * 10_000 for _lon, lat in lonlat]


def ring(**kwargs: object) -> CircuitSource:
    return CircuitSource(TEST_ID, "xx-0000", 3, kwargs.pop("direction", "anticlockwise"), **kwargs)  # type: ignore[arg-type]


def test_build_layout() -> None:
    built = build_layout(ring(), circle_lonlat(clockwise=False), 3150, hills)
    assert built.circuit_id == TEST_ID
    assert built.length_m == 3150
    assert built.step_m == pytest.approx(10, rel=0.05)
    xy = [(p[0], p[1]) for p in built.points]
    assert geometry.direction(xy) == "anticlockwise"
    assert min(p[2] for p in built.points) == 0
    # ±0.0045° of latitude = ±45 m: 90 m of climb, a little less after smoothing.
    assert 80 < max(p[2] for p in built.points) <= 90
    assert built.elevation.min_m == pytest.approx(-35, abs=6)
    assert [c.number for c in built.corners] == [1, 2, 3]
    n = len(built.points)
    assert [c.index for c in built.corners] == [
        round(0.25 * n),
        round(0.5 * n),
        round(0.75 * n),
    ]
    assert built.source.outline_ref
    # A ~3.15 km circle: one long, fast bend, driven at a steady speed.
    speeds = built.lap.speeds_kph
    assert len(speeds) == n
    assert max(speeds) - min(speeds) < 0.02 * max(speeds)
    assert built.lap.lap_time_ms == pytest.approx(
        3150 / (min(speeds) / 3.6) * 1000, rel=0.02
    )


def test_build_layout_reverses_an_outline_drawn_the_wrong_way() -> None:
    built = build_layout(ring(), circle_lonlat(clockwise=True), 3150, hills)
    xy = [(p[0], p[1]) for p in built.points]
    assert geometry.direction(xy) == "anticlockwise"


def test_build_layout_moves_the_start_line() -> None:
    plain = build_layout(ring(), circle_lonlat(clockwise=False), 3150, hills)
    moved = build_layout(
        ring(start_offset=0.25), circle_lonlat(clockwise=False), 3150, hills
    )
    # A quarter-lap anticlockwise from the east point is the north point.
    assert plain.points[0][0] > 400
    assert moved.points[0][1] > 400
    assert abs(moved.points[0][0]) < 20


def test_build_layout_flat_circuit_skips_the_terrain_data() -> None:
    def must_not_fetch(_: object) -> list[float]:
        raise AssertionError("a flat circuit must not fetch elevations")

    built = build_layout(
        ring(flat=True), circle_lonlat(clockwise=False), 3150, must_not_fetch
    )
    assert all(p[2] == 0 for p in built.points)
    assert built.elevation.flat
    assert built.elevation.min_m is None
    assert built.source.elevation is None


def valid_layout_data() -> dict[str, object]:
    built = build_layout(ring(), circle_lonlat(clockwise=False), 3150, hills)
    return built.model_dump(mode="json")


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d["corners"].pop(),  # fewer corners than turns
        lambda d: d["corners"].reverse(),  # out of order
        lambda d: d["corners"][0].update(number=5),  # not numbered 1..n
        lambda d: d["corners"][2].update(index=10_000),  # beyond the points
        lambda d: d["points"].__setitem__(0, [0, 0, -1]),  # z below 0
        lambda d: d["elevation"].update(flat=True),  # flat, but with values
        lambda d: d.update(direction="sideways"),
        lambda d: d.update(extra=1),
        lambda d: d["lap"]["speeds_kph"].pop(),  # one speed short
        lambda d: d["lap"]["speeds_kph"].__setitem__(0, 0),  # standing still
        lambda d: d["lap"].update(lap_time_ms=0),
        lambda d: d.update(schema_version=1),
    ],
)
def test_layout_model_rejects_inconsistent_data(change: object) -> None:
    data = valid_layout_data()
    change(data)  # type: ignore[operator]
    with pytest.raises(ValidationError):
        CircuitLayout.model_validate(data)


def test_cli_writes_one_file_per_circuit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setitem(layout.CORNERS, "yas_marina", (0.25, 0.5, 0.75))
    monkeypatch.setattr(
        cli, "fetch_outline", lambda *_a, **_k: (circle_lonlat(clockwise=False), 3150)
    )
    monkeypatch.setattr(
        cli, "fetch_elevations", lambda _id, lonlat, **_k: hills(lonlat)
    )
    monkeypatch.setattr(
        cli,
        "BY_ID",
        {"yas_marina": CircuitSource("yas_marina", "ae-2009", 3, "anticlockwise")},
    )
    out = tmp_path / "layouts"
    assert (
        cli.main(["--only", "yas_marina", "--out", str(out), "--cache", str(tmp_path)])
        == 0
    )
    written = json.loads((out / "yas_marina.json").read_text())
    assert CircuitLayout.model_validate(written).circuit_id == "yas_marina"

    assert (
        cli.main(
            ["--only", "yas_marina", "--propose-corners", "--cache", str(tmp_path)]
        )
        == 0
    )
    assert capsys.readouterr().out.startswith("yas_marina (")


def test_cli_calibrates_against_the_committed_layouts(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    car = speed.CAR
    monkeypatch.setattr(speed, "GRID", {k: (v,) for k, v in car.__dict__.items()})
    assert cli.main(["--calibrate"]) == 0
    out = capsys.readouterr().out
    assert out.startswith(f"{car}\n")
    assert "yas_marina" in out and "madring" not in out
    assert "worst " in out


def test_cli_calibration_fails_outside_the_tolerance(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    slow = {**speed.CAR.__dict__, "power": 300.0}
    monkeypatch.setattr(speed, "GRID", {k: (v,) for k, v in slow.items()})
    assert cli.main(["--calibrate"]) == 1
    assert "worst " in capsys.readouterr().out


def test_cli_calibration_needs_every_layout(tmp_path: Path) -> None:
    assert cli.main(["--calibrate", "--out", str(tmp_path)]) == 1


def test_cli_fails_cleanly_when_a_download_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_a: object, **_k: object) -> None:
        raise cli.SourceError("HTTP 404 from raw.githubusercontent.com")

    monkeypatch.setattr(cli, "fetch_outline", fail)
    assert (
        cli.main(["--only", "spa", "--out", str(tmp_path), "--cache", str(tmp_path)])
        == 1
    )
    assert not list(tmp_path.glob("*.json"))
