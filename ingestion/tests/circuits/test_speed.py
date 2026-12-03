import itertools
import math

import pytest

from circuits.speed import (
    CAR,
    Calibration,
    Car,
    G,
    calibrate,
    curvatures,
    lap_errors,
    simulate_lap,
)

CAR_A = Car(grip=2.0, downforce=3.0e-3, drag=1.0e-3, power=800.0)


def circle(radius: float, step: float = 10.0) -> list[tuple[float, float]]:
    n = round(2 * math.pi * radius / step)
    return [
        (radius * math.cos(2 * math.pi * i / n), radius * math.sin(2 * math.pi * i / n))
        for i in range(n)
    ]


def stadium(
    straight: float, radius: float, step: float = 10.0
) -> list[tuple[float, float]]:
    """Two straights joined by two half circles, anticlockwise, evenly spaced,
    starting at the beginning of the bottom straight."""
    bend = math.pi * radius
    total = 2 * straight + 2 * bend
    n = round(total / step)
    points = []
    for i in range(n):
        s = i * total / n
        if s < straight:  # bottom, heading east
            points.append((s, -radius))
        elif s < straight + bend:  # right-hand end
            a = (s - straight) / radius - math.pi / 2
            points.append((straight + radius * math.cos(a), radius * math.sin(a)))
        elif s < 2 * straight + bend:  # top, heading west
            points.append((straight - (s - straight - bend), radius))
        else:  # left-hand end
            a = (s - 2 * straight - bend) / radius + math.pi / 2
            points.append((radius * math.cos(a), radius * math.sin(a)))
    return points


def length(points: list[tuple[float, float]]) -> float:
    n = len(points)
    return sum(math.dist(points[i], points[(i + 1) % n]) for i in range(n))


class TestCar:
    def test_top_speed_spends_all_the_power_on_drag(self) -> None:
        v = CAR_A.top_speed
        assert CAR_A.power / v == pytest.approx(CAR_A.drag * v * v)

    def test_corner_speed_balances_grip_and_cornering(self) -> None:
        curvature = 1 / 50
        v = CAR_A.corner_speed(curvature)
        assert v * v * curvature == pytest.approx(CAR_A.grip_at(v))
        assert v < CAR_A.top_speed

    def test_a_straight_or_a_fast_enough_bend_is_flat_out(self) -> None:
        assert CAR_A.corner_speed(0) == CAR_A.top_speed
        # Above grip × downforce in curvature, downforce outgrows the bend.
        assert CAR_A.corner_speed(CAR_A.grip * CAR_A.downforce) == CAR_A.top_speed

    def test_the_calibrated_car_is_plausible(self) -> None:
        assert 300 < CAR.top_speed * 3.6 < 360
        # A 20 m-radius hairpin on the centre line (a slow F1 corner).
        assert 60 < CAR.corner_speed(1 / 20) * 3.6 < 110
        # Grip at rest: a sliding tyre, before any downforce.
        assert CAR.grip_at(0) == pytest.approx(CAR.grip * G)


class TestCurvatures:
    def test_a_circle_is_one_over_its_radius(self) -> None:
        assert curvatures(circle(80)) == pytest.approx([1 / 80] * 50, rel=0.01)

    def test_a_straight_is_zero(self) -> None:
        values = curvatures(stadium(500, 60))
        assert values[25] == 0  # the middle of the bottom straight
        assert values[10] == 0


class TestSimulateLap:
    def test_a_circle_is_driven_at_its_corner_speed(self) -> None:
        points = circle(80)
        lap = simulate_lap(points, length(points), CAR_A)
        v = CAR_A.corner_speed(1 / 80)
        assert lap.speeds == pytest.approx([v] * len(points), rel=0.01)
        assert lap.lap_time == pytest.approx(length(points) / v, rel=0.01)

    def test_it_brakes_into_the_bends_and_accelerates_out(self) -> None:
        points = stadium(1500, 50)
        lap = simulate_lap(points, length(points), CAR_A)
        v = lap.speeds
        bend = CAR_A.corner_speed(1 / 50)
        assert min(v) == pytest.approx(bend, rel=0.02)
        assert bend * 2 < max(v) < CAR_A.top_speed
        # The bottom straight: accelerating, then braking for the bend.
        straight = v[:150]
        peak = straight.index(max(straight))
        assert all(a <= b for a, b in itertools.pairwise(straight[: peak + 1]))
        assert all(a >= b for a, b in itertools.pairwise(straight[peak:]))
        # Braking is far stronger than accelerating: a tenth of the distance.
        assert 0 < 150 - peak < peak / 10

    def test_the_lap_time_is_over_the_official_length(self) -> None:
        points = stadium(800, 60)
        drawn = simulate_lap(points, length(points), CAR_A)
        longer = simulate_lap(points, length(points) * 1.03, CAR_A)
        assert longer.lap_time > drawn.lap_time * 1.01

    def test_more_power_or_grip_is_faster(self) -> None:
        points = stadium(800, 60)
        base = simulate_lap(points, length(points), CAR_A).lap_time
        stronger = Car(**{**CAR_A.__dict__, "power": 1000.0})
        grippier = Car(**{**CAR_A.__dict__, "grip": 2.4})
        assert simulate_lap(points, length(points), stronger).lap_time < base
        assert simulate_lap(points, length(points), grippier).lap_time < base

    def test_it_rejects_a_degenerate_track(self) -> None:
        with pytest.raises(ValueError):
            simulate_lap([(0, 0), (1, 1)], 100)
        with pytest.raises(ValueError):
            simulate_lap(circle(50), 0)


class TestCalibrate:
    GRID = {
        "grip": (1.8, 2.0, 2.2),
        "downforce": (3.0e-3, 4.0e-3),
        "drag": (1.0e-3,),
        "power": (800.0, 900.0),
    }

    def tracks(self) -> dict[str, tuple[list[tuple[float, float]], float]]:
        shapes = {
            "oval": stadium(1200, 80),
            "twisty": stadium(300, 30),
            "ring": circle(150),
        }
        return {cid: (pts, length(pts)) for cid, pts in shapes.items()}

    def test_it_finds_the_car_that_set_the_records(self) -> None:
        tracks = self.tracks()
        records = {cid: simulate_lap(*t, CAR_A).lap_time for cid, t in tracks.items()}
        found = calibrate(tracks, records, self.GRID)
        assert found.car == CAR_A
        assert found.worst == pytest.approx(0, abs=1e-9)

    def test_it_minimises_the_worst_error(self) -> None:
        tracks = self.tracks()
        records = {cid: simulate_lap(*t, CAR_A).lap_time for cid, t in tracks.items()}
        records["twisty"] *= 1.05  # a record the grid can't match exactly
        found = calibrate(tracks, records, self.GRID)
        for values in [(2.0, 3.0e-3, 1.0e-3, 800.0), (2.2, 4.0e-3, 1.0e-3, 900.0)]:
            other = Car(*values)
            errors = lap_errors(tracks, records, other)
            assert found.worst <= max(abs(e) for e in errors.values())

    def test_an_empty_grid_is_an_error(self) -> None:
        tracks = self.tracks()
        records = {"ring": 30.0}
        with pytest.raises(ValueError):
            calibrate(tracks, records, {**self.GRID, "grip": ()})

    def test_every_record_needs_a_track(self) -> None:
        with pytest.raises(ValueError):
            calibrate(self.tracks(), {"nowhere": 80.0}, self.GRID)
        with pytest.raises(ValueError):
            calibrate(self.tracks(), {}, self.GRID)


def test_calibration_summaries() -> None:
    found = Calibration(CAR_A, {"a": 0.03, "b": -0.04})
    assert found.worst == pytest.approx(0.04)
    assert found.rms == pytest.approx(math.sqrt((0.03**2 + 0.04**2) / 2))
