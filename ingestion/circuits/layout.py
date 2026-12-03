"""Build a circuit's layout file from its outline and elevation samples.

The file holds the centre line as [x, y, z] in metres, evenly spaced, starting
at the start/finish line and in the driving direction: x east and y north of
the circuit's centre, z above the lowest point. Corners are the official
turns, placed from the curated table in `circuits.corners`. `lap` is the
modelled flying lap (`circuits.speed`): a speed for every point, and the lap
time over the official length (each step counts as length_m / len(points)).
"""

import math
from collections.abc import Callable, Sequence
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from circuits import geometry, speed
from circuits.calendar import CircuitSource
from circuits.corners import CORNERS
from circuits.sources import ELEVATION_DATASET, OUTLINE_REF, OUTLINE_REPO

SCHEMA_VERSION = 2  # 2: the modelled lap (F11.1)

DENSE_STEP_M = 2.0  # resampling before smoothing the outline
OUTLINE_SMOOTH_POINTS = 9  # at DENSE_STEP_M: rounds the source's polygon corners
STEP_M = 10.0  # spacing of the saved points
ELEVATION_STEP_M = 50.0  # spacing of the elevation samples
ELEVATION_SMOOTH_POINTS = 25  # at STEP_M: irons out terrain-model noise

# Curvature detection, only to propose a first draft of a circuit's corners.
CORNER_WINDOW = 3
CORNER_MIN_RATE = math.radians(5)  # per CORNER_WINDOW points
CORNER_MIN_TOTAL = math.radians(10)
CORNER_MIN_GAP = 6


class Corner(BaseModel):
    model_config = ConfigDict(extra="forbid")

    number: int = Field(ge=1)
    index: int = Field(ge=0, description="Index into `points` of the apex")


class Elevation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    flat: bool = Field(description="Drawn flat: the terrain data isn't usable here")
    min_m: float | None = Field(description="Above sea level, metres")
    max_m: float | None
    dataset: str | None

    @model_validator(mode="after")
    def _check(self) -> "Elevation":
        values = (self.min_m, self.max_m, self.dataset)
        if self.flat != all(v is None for v in values) or (
            not self.flat and any(v is None for v in values)
        ):
            raise ValueError("a flat circuit has no elevation values; others need all")
        return self


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outline: str
    outline_ref: str
    outline_licence: str
    elevation: str | None


class Lap(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lap_time_ms: int = Field(gt=0, description="Modelled, over the official length")
    speeds_kph: list[float] = Field(description="Modelled speed at each point")


class CircuitLayout(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[2] = SCHEMA_VERSION
    circuit_id: str
    length_m: int = Field(gt=0, description="Official lap length")
    turns: int = Field(gt=0, description="Official number of turns")
    direction: Literal["clockwise", "anticlockwise"]
    step_m: float = Field(gt=0)
    points: list[tuple[float, float, float]] = Field(min_length=100)
    corners: list[Corner]
    elevation: Elevation
    lap: Lap
    source: Source

    @model_validator(mode="after")
    def _check(self) -> "CircuitLayout":
        if len(self.lap.speeds_kph) != len(self.points) or any(
            not 0 < v < 500 for v in self.lap.speeds_kph
        ):
            raise ValueError("the lap needs a speed (0–500 km/h) for every point")
        if min(p[2] for p in self.points) != 0:
            raise ValueError("z must start at 0 (the lowest point)")
        indices = [c.index for c in self.corners]
        if indices != sorted(set(indices)) or any(
            i >= len(self.points) for i in indices
        ):
            raise ValueError("corner indices must be increasing and within points")
        if [c.number for c in self.corners] != list(range(1, len(self.corners) + 1)):
            raise ValueError("corners must be numbered 1..n")
        if len(self.corners) != self.turns:
            raise ValueError("there must be one corner per official turn")
        return self


ElevationFetcher = Callable[[Sequence[tuple[float, float]]], list[float]]


def centre_line(
    circuit: CircuitSource, outline_lonlat: Sequence[tuple[float, float]]
) -> tuple[list[geometry.Point], geometry.Point]:
    """The evenly spaced centre line in metres (driving direction, from the
    start line) and the projection's centre."""
    pts, centre = geometry.project(geometry.open_loop(outline_lonlat))
    if geometry.direction(pts) != circuit.direction:
        pts = geometry.reverse_keeping_start(pts)
    pts = geometry.move_start(pts, circuit.start_offset)
    dense = geometry.resample(pts, DENSE_STEP_M)
    dense = geometry.smooth_points(dense, OUTLINE_SMOOTH_POINTS)
    return geometry.resample(dense, STEP_M), centre


def propose_corners(line: Sequence[geometry.Point]) -> list[float]:
    """Curvature-detected apexes as lap fractions: a first draft for CORNERS."""
    apexes = geometry.detect_corners(
        line,
        window=CORNER_WINDOW,
        min_rate=CORNER_MIN_RATE,
        min_total=CORNER_MIN_TOTAL,
        min_gap=CORNER_MIN_GAP,
    )
    return [round(a / len(line), 3) for a in sorted(apexes)]


def build_layout(
    circuit: CircuitSource,
    outline_lonlat: Sequence[tuple[float, float]],
    official_length_m: int,
    fetch_elevations: ElevationFetcher,
) -> CircuitLayout:
    line, centre = centre_line(circuit, outline_lonlat)

    if circuit.flat:
        heights = [0.0] * len(line)
        elevation = Elevation(flat=True, min_m=None, max_m=None, dataset=None)
    else:
        samples_xy = geometry.resample(line, ELEVATION_STEP_M)
        raw = fetch_elevations(geometry.unproject(samples_xy, centre))
        heights = geometry.interpolate_periodic(raw, len(line))
        heights = geometry.smooth(heights, ELEVATION_SMOOTH_POINTS)
        elevation = Elevation(
            flat=False,
            min_m=round(min(heights), 1),
            max_m=round(max(heights), 1),
            dataset=ELEVATION_DATASET,
        )
    low = min(heights)

    fractions = CORNERS[circuit.circuit_id]
    corners = [
        Corner(number=i + 1, index=round(f * len(line)) % len(line))
        for i, f in enumerate(fractions)
    ]

    points = [
        (round(x, 1), round(y, 1), round(h - low, 1))
        for (x, y), h in zip(line, heights, strict=True)
    ]
    modelled = speed.simulate_lap([(x, y) for x, y, _ in points], official_length_m)

    return CircuitLayout(
        circuit_id=circuit.circuit_id,
        length_m=official_length_m,
        turns=circuit.turns,
        direction=circuit.direction,
        step_m=round(geometry.loop_length(line) / len(line), 3),
        points=points,
        corners=corners,
        elevation=elevation,
        lap=Lap(
            lap_time_ms=round(modelled.lap_time * 1000),
            speeds_kph=[round(v * 3.6, 1) for v in modelled.speeds],
        ),
        source=Source(
            outline=OUTLINE_REPO,
            outline_ref=OUTLINE_REF,
            outline_licence="MIT",
            elevation=None if circuit.flat else "NASA SRTM via OpenTopoData",
        ),
    )
