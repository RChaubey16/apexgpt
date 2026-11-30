"""Pure geometry on closed loops (a track's centre line), in metres.

A loop is a list of points with the first point NOT repeated at the end; every
function treats the last point as joined back to the first.
"""

import math
from collections.abc import Sequence

Point = tuple[float, float]

EARTH_METRES_PER_DEGREE_LAT = 110_540.0
EARTH_METRES_PER_DEGREE_LON_AT_EQUATOR = 111_320.0


def open_loop(points: Sequence[Point]) -> list[Point]:
    """Drop the repeated closing point, if there is one."""
    pts = list(points)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts


def project(lonlat: Sequence[Point]) -> tuple[list[Point], Point]:
    """Longitude/latitude to metres east/north of the loop's centre.

    Equirectangular around the centre: the error over a few km is far below
    the outline's own accuracy. Returns the points and the centre (lon, lat).
    """
    lon0 = sum(p[0] for p in lonlat) / len(lonlat)
    lat0 = sum(p[1] for p in lonlat) / len(lonlat)
    kx = EARTH_METRES_PER_DEGREE_LON_AT_EQUATOR * math.cos(math.radians(lat0))
    ky = EARTH_METRES_PER_DEGREE_LAT
    return [((lon - lon0) * kx, (lat - lat0) * ky) for lon, lat in lonlat], (lon0, lat0)


def unproject(points: Sequence[Point], centre: Point) -> list[Point]:
    """The inverse of `project`: metres back to longitude/latitude."""
    lon0, lat0 = centre
    kx = EARTH_METRES_PER_DEGREE_LON_AT_EQUATOR * math.cos(math.radians(lat0))
    ky = EARTH_METRES_PER_DEGREE_LAT
    return [(lon0 + x / kx, lat0 + y / ky) for x, y in points]


def loop_length(points: Sequence[Point]) -> float:
    n = len(points)
    return sum(math.dist(points[i], points[(i + 1) % n]) for i in range(n))


def signed_area(points: Sequence[Point]) -> float:
    """Shoelace area: positive when the loop runs anticlockwise (x east, y north)."""
    n = len(points)
    return 0.5 * sum(
        points[i][0] * points[(i + 1) % n][1] - points[(i + 1) % n][0] * points[i][1]
        for i in range(n)
    )


def direction(points: Sequence[Point]) -> str:
    return "anticlockwise" if signed_area(points) > 0 else "clockwise"


def reverse_keeping_start(points: Sequence[Point]) -> list[Point]:
    """The same loop driven the other way, still starting at points[0]."""
    return [points[0], *reversed(points[1:])]


def point_at(points: Sequence[Point], distance: float) -> tuple[Point, int]:
    """The point `distance` metres along the loop, and the index of the
    segment it falls on."""
    n = len(points)
    distance %= loop_length(points)
    for i in range(n):
        a, b = points[i], points[(i + 1) % n]
        seg = math.dist(a, b)
        if distance <= seg and seg > 0:
            t = distance / seg
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), i
        distance -= seg
    return points[0], 0


def move_start(points: Sequence[Point], fraction: float) -> list[Point]:
    """The same loop starting `fraction` of a lap further along."""
    if fraction % 1 == 0:
        return list(points)
    start, seg = point_at(points, fraction * loop_length(points))
    return [start, *points[seg + 1 :], *points[: seg + 1]]


def resample(points: Sequence[Point], step: float) -> list[Point]:
    """Evenly spaced points along the loop, starting at points[0].

    The spacing is adjusted slightly so that a whole number of steps fits the
    loop exactly (no short last segment).
    """
    if step <= 0:
        raise ValueError("step must be positive")
    total = loop_length(points)
    count = max(3, round(total / step))
    spacing = total / count
    n = len(points)
    out: list[Point] = []
    seg = 0
    seg_start = 0.0  # distance along the loop where segment `seg` starts
    seg_len = math.dist(points[0], points[1 % n])
    for k in range(count):
        target = k * spacing
        while seg_start + seg_len < target and seg < n - 1:
            seg_start += seg_len
            seg += 1
            seg_len = math.dist(points[seg], points[(seg + 1) % n])
        a, b = points[seg], points[(seg + 1) % n]
        t = 0.0 if seg_len == 0 else (target - seg_start) / seg_len
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def smooth(values: Sequence[float], window: int, passes: int = 2) -> list[float]:
    """Circular moving average (`passes` box passes ≈ a Gaussian)."""
    if window < 1 or window % 2 == 0:
        raise ValueError("window must be a positive odd number")
    out = list(values)
    n = len(out)
    half = window // 2
    for _ in range(passes):
        out = [
            sum(out[(i + j) % n] for j in range(-half, half + 1)) / window
            for i in range(n)
        ]
    return out


def smooth_points(points: Sequence[Point], window: int, passes: int = 2) -> list[Point]:
    xs = smooth([p[0] for p in points], window, passes)
    ys = smooth([p[1] for p in points], window, passes)
    return list(zip(xs, ys, strict=True))


def interpolate_periodic(
    samples: Sequence[float], sample_count_out: int
) -> list[float]:
    """Linearly interpolate evenly spaced loop samples onto `sample_count_out`
    evenly spaced positions (both starting at the loop's start)."""
    m = len(samples)
    out = []
    for i in range(sample_count_out):
        pos = i * m / sample_count_out
        j = int(pos)
        t = pos - j
        out.append(samples[j % m] * (1 - t) + samples[(j + 1) % m] * t)
    return out


def headings(points: Sequence[Point]) -> list[float]:
    """Heading (radians) of each segment i → i+1."""
    n = len(points)
    return [
        math.atan2(
            points[(i + 1) % n][1] - points[i][1], points[(i + 1) % n][0] - points[i][0]
        )
        for i in range(n)
    ]


def _wrap(angle: float) -> float:
    return (angle + math.pi) % (2 * math.pi) - math.pi


def turning(points: Sequence[Point]) -> list[float]:
    """Signed turn (radians) at each point: positive = left."""
    h = headings(points)
    n = len(h)
    return [_wrap(h[i] - h[i - 1]) for i in range(n)]


def detect_corners(
    points: Sequence[Point],
    *,
    window: int,
    min_rate: float,
    min_total: float,
    min_gap: int,
) -> list[int]:
    """Indices of corner apexes on an evenly spaced loop.

    The turn is summed over `window` points (a rate per window); a corner is a
    run of points turning the same way faster than `min_rate`, and it counts
    when its whole turn exceeds `min_total` (radians). A direction change
    starts a new corner, so a chicane is two. Apexes closer than `min_gap`
    points and turning the same way are merged (a long double-apex bend is one
    corner). Returned in driving order from the start line.
    """
    n = len(points)
    t = turning(points)
    half = window // 2
    rate = [sum(t[(i + j) % n] for j in range(-half, half + 1)) for i in range(n)]

    # Start scanning on a straight so no corner is split by the wrap-around.
    start = min(range(n), key=lambda i: abs(rate[i]))
    runs: list[tuple[int, float, float]] = []  # (apex index, total turn, sign)
    i = 0
    while i < n:
        idx = (start + i) % n
        if abs(rate[idx]) < min_rate:
            i += 1
            continue
        sign = 1.0 if rate[idx] > 0 else -1.0
        total = 0.0
        apex, peak = idx, 0.0
        while i < n:
            idx = (start + i) % n
            if abs(rate[idx]) < min_rate or (rate[idx] > 0) != (sign > 0):
                break
            total += t[idx]
            if abs(rate[idx]) > peak:
                apex, peak = idx, abs(rate[idx])
            i += 1
        if abs(total) >= min_total:
            runs.append((apex, total, sign))

    # Merge same-direction apexes that are very close (one long bend).
    runs.sort(key=lambda r: r[0])
    merged: list[tuple[int, float, float]] = []
    for run in runs:
        if merged and run[2] == merged[-1][2] and run[0] - merged[-1][0] < min_gap:
            prev = merged[-1]
            merged[-1] = (
                prev[0] if abs(prev[1]) >= abs(run[1]) else run[0],
                prev[1] + run[1],
                prev[2],
            )
        else:
            merged.append(run)
    return [r[0] for r in merged]
