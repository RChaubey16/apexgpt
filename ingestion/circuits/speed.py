"""A modelled lap: the speed at every point of a circuit (F11.1).

F1's own speed data needs an F1 account (found in F9.1), so the speed is
modelled from the track's shape with a quasi-steady-state lap simulation:

1. **Corners:** each point's top speed is set by the corner's radius, where the
   sideways grip `grip × (g + downforce × v²)` equals `v² / radius`.
2. **Forward pass:** the car accelerates from each point to the next with
   what its power gives (`power / v`), limited by the grip left over from
   cornering (a friction circle), less the drag (`drag × v²`). At a corner's
   limit it holds its speed (the corner speed ignores drag).
3. **Backward pass:** the same, driven backwards, for braking: grip plus drag.

The speed at each point is the lowest of the three. Elevation is ignored (the
smoothed terrain heights would add noise rather than realism); so are gears,
tyres, fuel and the racing line (the car follows the centre line).

One `Car` for every circuit, calibrated against the lap records on the
current layouts (`circuits.records`) with `python -m circuits --calibrate`;
no circuit is tuned on its own. Its grip is an effective value: it also
stands in for the racing line, which opens every corner up beyond the centre
line's radius, so its cornering forces read higher than a real car's.
"""

import itertools
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

G = 9.81  # m/s²

# Curvature from the circle through a point and the points this many steps
# either side (~20 m at 10 m spacing): close enough to follow a hairpin,
# wide enough to ride over the outline's small wiggles.
CURVATURE_SPAN = 2

TOLERANCE = 0.07  # every modelled lap within ±7% of its record (settled)

Point = tuple[float, float]


@dataclass(frozen=True)
class Car:
    """Per kilogram, so the mass drops out."""

    grip: float  # tyre friction coefficient
    downforce: float  # 1/m: downforce acceleration = downforce × v² (m/s²)
    drag: float  # 1/m: drag deceleration = drag × v² (m/s²)
    power: float  # W/kg at the wheels

    @property
    def top_speed(self) -> float:
        """m/s, where the power is all spent on drag."""
        return (self.power / self.drag) ** (1 / 3)

    def grip_at(self, v: float) -> float:
        """The total grip (m/s²) at speed v."""
        return self.grip * (G + self.downforce * v * v)

    def corner_speed(self, curvature: float) -> float:
        """The fastest steady speed (m/s) through a bend of this curvature."""
        excess = curvature - self.grip * self.downforce
        if excess <= 0:  # downforce grows faster than the bend needs
            return self.top_speed
        return min(self.top_speed, math.sqrt(self.grip * G / excess))


# Calibrated with `python -m circuits --calibrate` (2026-12-03) against the 22
# lap records: every modelled lap within ±4.8%, RMS 2.8%. For an 800 kg car:
# ~700 kW at the wheels, ClA ≈ 3.9 and CdA ≈ 1.4; top speed ≈ 334 km/h.
CAR = Car(grip=2.3, downforce=3.0e-3, drag=1.1e-3, power=875.0)


@dataclass(frozen=True)
class ModelledLap:
    speeds: list[float]  # m/s at each point
    lap_time: float  # seconds


def curvatures(points: Sequence[Point], span: int = CURVATURE_SPAN) -> list[float]:
    """1 / radius (1/m) at each point of a closed loop, from the circle through
    it and the points `span` steps either side (0 on a straight)."""
    n = len(points)
    out = []
    for i in range(n):
        a, b, c = points[(i - span) % n], points[i], points[(i + span) % n]
        sides = math.dist(a, b) * math.dist(b, c) * math.dist(c, a)
        cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        out.append(0.0 if sides == 0 else 2 * abs(cross) / sides)
    return out


def _grip_left(car: Car, v: float, curvature: float) -> float:
    """The grip (m/s²) left for braking or accelerating while cornering."""
    total = car.grip_at(v)
    sideways = v * v * curvature
    return total * math.sqrt(max(0.0, 1 - (sideways / total) ** 2))


def simulate_lap(
    points: Sequence[Point], length_m: float, car: Car = CAR
) -> ModelledLap:
    """A flying lap of a closed, evenly spaced loop (x, y in metres).

    The loop is scaled to `length_m`, the official length, so the lap time is
    over the real distance even where the outline is a little short or long.
    """
    n = len(points)
    if n < 3 or length_m <= 0:
        raise ValueError("a lap needs at least 3 points and a positive length")
    drawn = sum(math.dist(points[i], points[(i + 1) % n]) for i in range(n))
    scale = length_m / drawn
    curv = curvatures([(x * scale, y * scale) for x, y in points])
    step = length_m / n
    limit = [car.corner_speed(c) for c in curv]

    # Start both passes at the slowest corner: nothing can arrive there faster.
    start = min(range(n), key=limit.__getitem__)

    speeds = limit[:]
    v = limit[start]
    for k in range(1, n + 1):  # forward: accelerating
        i = (start + k - 1) % n
        j = (start + k) % n
        drive = min(car.power / v, _grip_left(car, v, curv[i]))
        accel = max(0.0, drive - car.drag * v * v)
        v = min(math.sqrt(v * v + 2 * accel * step), speeds[j])
        speeds[j] = v

    v = speeds[start]
    for k in range(1, n + 1):  # backward: braking
        i = (start - k + 1) % n
        j = (start - k) % n
        decel = _grip_left(car, v, curv[i]) + car.drag * v * v
        v = min(math.sqrt(v * v + 2 * decel * step), speeds[j])
        speeds[j] = v

    lap_time = sum(2 * step / (speeds[i] + speeds[(i + 1) % n]) for i in range(n))
    return ModelledLap(speeds=speeds, lap_time=lap_time)


@dataclass(frozen=True)
class Calibration:
    car: Car
    errors: dict[str, float]  # modelled / record − 1, by circuit

    @property
    def worst(self) -> float:
        return max(abs(e) for e in self.errors.values())

    @property
    def rms(self) -> float:
        return math.sqrt(sum(e * e for e in self.errors.values()) / len(self.errors))


def _steps(low: float, high: float, step: float) -> tuple[float, ...]:
    count = round((high - low) / step)
    return tuple(round(low + i * step, 6) for i in range(count + 1))


# The grid searched by `calibrate`: plausible values for a modern F1 car (the
# power is capped at ~720 kW). Drag is held at CdA ≈ 1.4, so the power sets
# the top speed.
GRID = {
    "grip": _steps(1.7, 2.5, 0.05),
    "downforce": _steps(3.0e-3, 6.0e-3, 0.25e-3),
    "drag": (1.1e-3,),
    "power": _steps(700.0, 900.0, 25.0),
}


def lap_errors(
    tracks: Mapping[str, tuple[Sequence[Point], float]],
    records: Mapping[str, float],
    car: Car,
) -> dict[str, float]:
    """modelled / record − 1 for every track with a record (seconds)."""
    return {
        cid: simulate_lap(*tracks[cid], car).lap_time / record - 1
        for cid, record in records.items()
    }


def calibrate(
    tracks: Mapping[str, tuple[Sequence[Point], float]],
    records: Mapping[str, float],
    grid: Mapping[str, Sequence[float]] | None = None,
) -> Calibration:
    """The car on `grid` whose worst lap-time error over the records is the
    smallest (the tolerance applies to every circuit), the RMS error breaking
    ties. `tracks` maps a circuit to its points and official length; `grid`
    defaults to GRID."""
    grid = GRID if grid is None else grid
    if not records or set(records) - set(tracks):
        raise ValueError("every record needs its track, and there must be one")
    best: Calibration | None = None
    for values in itertools.product(*grid.values()):
        car = Car(**dict(zip(grid, values, strict=True)))
        found = Calibration(car, lap_errors(tracks, records, car))
        if best is None or (found.worst, found.rms) < (best.worst, best.rms):
            best = found
    if best is None:
        raise ValueError("the grid has no cars to try")
    return best
