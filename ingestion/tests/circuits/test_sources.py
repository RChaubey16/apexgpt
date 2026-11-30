import io
import json
import urllib.parse
from pathlib import Path
from typing import Any

import pytest

from circuits import sources
from circuits.sources import SourceError, Throttle


def geojson(
    n: int = 12, length: int = 5281, kind: str = "LineString"
) -> dict[str, Any]:
    coords = [[54.6 + i * 0.001, 24.46] for i in range(n)]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"id": "ae-2009", "length": length},
                "geometry": {"type": kind, "coordinates": coords},
            }
        ],
    }


class FakeOpener:
    """Returns queued bodies in order and records the URLs requested."""

    def __init__(self, *bodies: bytes) -> None:
        self.bodies = list(bodies)
        self.urls: list[str] = []

    def __call__(self, request: Any, timeout: float) -> io.BytesIO:
        self.urls.append(request.full_url)
        return io.BytesIO(self.bodies.pop(0))


def no_wait() -> Throttle:
    return Throttle(0, sleep=lambda _s: None)


# --- outlines ---


def test_parse_outline() -> None:
    coords, length = sources.parse_outline(geojson())
    assert length == 5281
    assert len(coords) == 12
    assert coords[0] == (54.6, 24.46)


@pytest.mark.parametrize(
    "data",
    [
        {},
        {"features": []},
        geojson(kind="Polygon"),
        geojson(n=5),
        {
            "features": [
                {
                    "geometry": {"type": "LineString", "coordinates": [[1, 2]] * 20},
                    "properties": {},
                }
            ]
        },
    ],
)
def test_parse_outline_rejects_bad_files(data: object) -> None:
    with pytest.raises(SourceError):
        sources.parse_outline(data)


def test_fetch_outline_downloads_once_from_the_pinned_commit(tmp_path: Path) -> None:
    opener = FakeOpener(json.dumps(geojson()).encode())
    first = sources.fetch_outline("ae-2009", tmp_path, opener=opener)
    second = sources.fetch_outline("ae-2009", tmp_path, opener=opener)
    assert first == second
    assert len(opener.urls) == 1
    assert sources.OUTLINE_REF in opener.urls[0]
    assert opener.urls[0].endswith("/circuits/ae-2009.geojson")


def test_fetch_outline_does_not_cache_a_bad_file(tmp_path: Path) -> None:
    opener = FakeOpener(b"not json")
    with pytest.raises(SourceError):
        sources.fetch_outline("ae-2009", tmp_path, opener=opener)
    assert not list(tmp_path.rglob("*.geojson"))


# --- elevation ---


def elevation_body(url: str, value: float = 7.0) -> bytes:
    query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
    count = len(query["locations"][0].split("|"))
    return json.dumps(
        {"status": "OK", "results": [{"elevation": value + i} for i in range(count)]}
    ).encode()


class ElevationOpener(FakeOpener):
    def __call__(self, request: Any, timeout: float) -> io.BytesIO:
        self.urls.append(request.full_url)
        return io.BytesIO(elevation_body(request.full_url))


def test_fetch_elevations_batches_in_order_and_caches(tmp_path: Path) -> None:
    lonlat = [(54.6 + i * 1e-4, 24.46) for i in range(250)]
    opener = ElevationOpener()
    values = sources.fetch_elevations(
        "yas_marina", lonlat, tmp_path, opener=opener, throttle=no_wait()
    )
    assert len(opener.urls) == 3
    assert values[:3] == [7.0, 8.0, 9.0]
    assert values[100] == 7.0  # the second batch starts again
    assert len(values) == 250
    first = urllib.parse.parse_qs(urllib.parse.urlsplit(opener.urls[0]).query)[
        "locations"
    ][0]
    assert first.startswith("24.460000,54.600000|")  # lat,lon order

    again = sources.fetch_elevations(
        "yas_marina", lonlat, tmp_path, opener=opener, throttle=no_wait()
    )
    assert again == values
    assert len(opener.urls) == 3  # served from the cache

    moved = [(lon, lat + 1e-3) for lon, lat in lonlat]
    sources.fetch_elevations(
        "yas_marina", moved, tmp_path, opener=opener, throttle=no_wait()
    )
    assert len(opener.urls) == 6  # different points: fetched again


@pytest.mark.parametrize(
    "body",
    [
        {"status": "INVALID_REQUEST", "error": "too many"},
        {"status": "OK", "results": [{"elevation": None}]},
        {"status": "OK", "results": []},
        {"results": []},
    ],
)
def test_fetch_elevations_rejects_bad_responses(
    tmp_path: Path, body: dict[str, Any]
) -> None:
    opener = FakeOpener(json.dumps(body).encode())
    with pytest.raises(SourceError):
        sources.fetch_elevations(
            "x", [(1.0, 2.0)], tmp_path, opener=opener, throttle=no_wait()
        )
    assert not list(tmp_path.rglob("*.json"))


def test_throttle_spaces_requests() -> None:
    now = [100.0]
    slept: list[float] = []

    def sleep(seconds: float) -> None:
        slept.append(seconds)
        now[0] += seconds

    throttle = Throttle(1.1, clock=lambda: now[0], sleep=sleep)
    throttle.wait()
    now[0] += 0.5
    throttle.wait()
    now[0] += 2.0
    throttle.wait()
    assert slept == [pytest.approx(0.6)]
