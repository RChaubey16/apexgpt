import math

import pytest

from circuits import geometry


def circle(
    radius: float, n: int = 360, *, clockwise: bool = False
) -> list[geometry.Point]:
    sign = -1 if clockwise else 1
    return [
        (
            radius * math.cos(sign * 2 * math.pi * i / n),
            radius * math.sin(sign * 2 * math.pi * i / n),
        )
        for i in range(n)
    ]


def rounded_square(
    side: float, radius: float, step: float = 1.0
) -> list[geometry.Point]:
    """An anticlockwise square with rounded corners, starting mid-way along
    the bottom edge."""
    half = side / 2
    inner = half - radius
    pts: list[geometry.Point] = []
    corners = [(inner, -inner), (inner, inner), (-inner, inner), (-inner, -inner)]
    for k, (cx, cy) in enumerate(corners):
        start_angle = -math.pi / 2 + k * math.pi / 2
        for j in range(30):
            a = start_angle + (math.pi / 2) * j / 30
            pts.append((cx + radius * math.cos(a), cy + radius * math.sin(a)))
    pts = geometry.resample(pts, step)
    return geometry.move_start(pts, 0.875)  # mid-way along the bottom edge


def test_open_loop_drops_the_closing_point() -> None:
    assert geometry.open_loop([(0, 0), (1, 0), (1, 1), (0, 0)]) == [
        (0, 0),
        (1, 0),
        (1, 1),
    ]
    assert geometry.open_loop([(0, 0), (1, 0), (1, 1)]) == [(0, 0), (1, 0), (1, 1)]


def test_project_gives_metres_and_round_trips() -> None:
    lonlat = [(5.97, 50.43), (5.98, 50.43), (5.98, 50.44), (5.97, 50.44)]
    pts, centre = geometry.project(lonlat)
    # 0.01° of latitude is ~1.1 km; of longitude at 50.4°N ~0.71 km.
    assert math.dist(pts[1], pts[2]) == pytest.approx(1105, rel=0.01)
    assert math.dist(pts[0], pts[1]) == pytest.approx(710, rel=0.01)
    back = geometry.unproject(pts, centre)
    for (a, b), (c, d) in zip(back, lonlat, strict=True):
        assert a == pytest.approx(c, abs=1e-9)
        assert b == pytest.approx(d, abs=1e-9)


def test_length_area_and_direction() -> None:
    square = [(0, 0), (10, 0), (10, 10), (0, 10)]
    assert geometry.loop_length(square) == 40
    assert geometry.signed_area(square) == 100
    assert geometry.direction(square) == "anticlockwise"
    reversed_square = geometry.reverse_keeping_start(square)
    assert reversed_square[0] == square[0]
    assert geometry.direction(reversed_square) == "clockwise"
    assert geometry.loop_length(reversed_square) == 40


def test_resample_spaces_points_evenly_from_the_start() -> None:
    square = [(0, 0), (10, 0), (10, 10), (0, 10)]
    out = geometry.resample(square, 3)
    assert out[0] == (0, 0)
    assert len(out) == round(40 / 3)
    gaps = [math.dist(out[i], out[(i + 1) % len(out)]) for i in range(len(out))]
    # Corners cut the chord, so gaps are at most the spacing, never more.
    assert max(gaps) == pytest.approx(40 / len(out))
    with pytest.raises(ValueError):
        geometry.resample(square, 0)


def test_smooth_keeps_constants_and_wraps() -> None:
    assert geometry.smooth([2.0] * 9, 3) == pytest.approx([2.0] * 9)
    spike = [0.0] * 9
    spike[0] = 9.0
    smoothed = geometry.smooth(spike, 3, passes=1)
    assert smoothed[0] == pytest.approx(3.0)
    assert smoothed[-1] == pytest.approx(3.0)  # the loop wraps around
    with pytest.raises(ValueError):
        geometry.smooth([1.0, 2.0], 2)


def test_smooth_points_barely_shrinks_a_circle() -> None:
    pts = geometry.smooth_points(circle(500, 1000), 9)
    assert geometry.loop_length(pts) == pytest.approx(2 * math.pi * 500, rel=0.001)


def test_interpolate_periodic() -> None:
    assert geometry.interpolate_periodic([0.0, 10.0], 4) == pytest.approx([0, 5, 10, 5])


def test_move_start() -> None:
    square = [(0, 0), (10, 0), (10, 10), (0, 10)]
    moved = geometry.move_start(square, 0.375)  # 15 m along: (10, 5)
    assert moved[0] == pytest.approx((10, 5))
    assert geometry.loop_length(moved) == pytest.approx(40)
    assert geometry.direction(moved) == "anticlockwise"
    assert geometry.move_start(square, 0) == square


def test_detect_corners_finds_each_corner_of_a_rounded_square() -> None:
    pts = geometry.resample(rounded_square(400, 30), 10)
    apexes = geometry.detect_corners(
        pts, window=3, min_rate=math.radians(5), min_total=math.radians(10), min_gap=6
    )
    assert len(apexes) == 4
    for i in apexes:  # each apex is in a corner, near the square's diagonal
        x, y = pts[i]
        assert abs(abs(x) - abs(y)) < 30


def test_detect_corners_splits_a_chicane_and_ignores_a_straight() -> None:
    # A straight with a left-right flick in the middle, closed by a big circle.
    flick = [(x * 10.0, 0.0) for x in range(30)]
    flick += [(300 + 10 * i, 20.0 * math.sin(math.pi * i / 6)) for i in range(1, 13)]
    flick += [(420 + x * 10.0, 0.0) for x in range(30)]
    back = [
        (360 + 360 * math.cos(a), 360 * math.sin(a))
        for a in [math.pi * j / 60 for j in range(-60, 1)]
    ]
    loop = geometry.resample(flick + back[::-1][1:-1], 10)
    apexes = geometry.detect_corners(
        loop, window=3, min_rate=math.radians(5), min_total=math.radians(10), min_gap=6
    )
    on_straight = [i for i in apexes if abs(loop[i][1]) < 25 and 250 < loop[i][0] < 480]
    assert len(on_straight) >= 2
