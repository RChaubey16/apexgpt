"""Download (and cache) the outlines and the elevation samples.

- Outlines: GeoJSON from bacinger/f1-circuits (MIT), pinned to one commit.
- Elevation: NASA SRTM (30 m) through the public OpenTopoData API: at most
  100 locations a request and one request a second.

Both are cached under data/circuits/, so a re-run makes no requests.
"""

import json
import logging
import time
import urllib.parse
import urllib.request
from collections.abc import Callable, Sequence
from pathlib import Path

from common.http import Opener, open_url

logger = logging.getLogger(__name__)

USER_AGENT = "apexgpt-circuits/0.1"

OUTLINE_REPO = "bacinger/f1-circuits"
OUTLINE_REF = "fda4a2f74728fa033c81ba8d3b628966a4a095d2"
OUTLINE_URL = (
    "https://raw.githubusercontent.com/" + OUTLINE_REPO + "/{ref}/circuits/{id}.geojson"
)

ELEVATION_DATASET = "srtm30m"
ELEVATION_URL = "https://api.opentopodata.org/v1/{dataset}?locations={locations}"
ELEVATION_BATCH = 100
ELEVATION_INTERVAL_SECONDS = 1.1

MAX_RESPONSE_BYTES = 5 * 1024 * 1024


class SourceError(Exception):
    """An outline or elevation request failed or returned something unusable."""


class Throttle:
    """Spaces requests at least `interval` seconds apart (across circuits)."""

    def __init__(
        self,
        interval: float = ELEVATION_INTERVAL_SECONDS,
        *,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.interval = interval
        self._clock = clock
        self._sleep = sleep
        self._last: float | None = None

    def wait(self) -> None:
        if self._last is not None:
            remaining = self.interval - (self._clock() - self._last)
            if remaining > 0:
                self._sleep(remaining)
        self._last = self._clock()


def _read_json(url: str, opener: Opener) -> object:
    with open_url(url, opener, user_agent=USER_AGENT, error=SourceError) as resp:
        body = resp.read(MAX_RESPONSE_BYTES + 1)
    if len(body) > MAX_RESPONSE_BYTES:
        raise SourceError(
            f"response from {urllib.parse.urlsplit(url).netloc} is too large"
        )
    try:
        return json.loads(body)
    except ValueError:
        raise SourceError("response is not JSON") from None


def parse_outline(data: object) -> tuple[list[tuple[float, float]], int]:
    """The (lon, lat) line and the official length in metres from a GeoJSON file."""
    try:
        feature = data["features"][0]  # type: ignore[index]
        geometry = feature["geometry"]
        length = int(feature["properties"]["length"])
        if geometry["type"] != "LineString":
            raise SourceError(f"expected a LineString, got {geometry['type']}")
        coords = [(float(p[0]), float(p[1])) for p in geometry["coordinates"]]
    except (KeyError, IndexError, TypeError, ValueError):
        raise SourceError("unexpected GeoJSON shape") from None
    if len(coords) < 10:
        raise SourceError("outline has too few points")
    return coords, length


def fetch_outline(
    source_id: str,
    cache_dir: Path,
    *,
    opener: Opener = urllib.request.urlopen,
    refresh: bool = False,
) -> tuple[list[tuple[float, float]], int]:
    path = cache_dir / "outlines" / OUTLINE_REF / f"{source_id}.geojson"
    if refresh or not path.exists():
        data = _read_json(OUTLINE_URL.format(ref=OUTLINE_REF, id=source_id), opener)
        parse_outline(data)  # validate before caching
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data))
    return parse_outline(json.loads(path.read_text()))


def _elevation_batch(
    lonlat: Sequence[tuple[float, float]], opener: Opener
) -> list[float]:
    locations = "|".join(f"{lat:.6f},{lon:.6f}" for lon, lat in lonlat)
    url = ELEVATION_URL.format(
        dataset=ELEVATION_DATASET, locations=urllib.parse.quote(locations, safe=",|.-")
    )
    data = _read_json(url, opener)
    try:
        if data["status"] != "OK":  # type: ignore[index]
            raise SourceError(f"elevation API status {data['status']!r}")  # type: ignore[index]
        values = [r["elevation"] for r in data["results"]]  # type: ignore[index]
    except (KeyError, TypeError):
        raise SourceError("unexpected elevation response") from None
    if len(values) != len(lonlat) or any(
        not isinstance(v, int | float) for v in values
    ):
        raise SourceError("elevation response is missing values")
    return [float(v) for v in values]


def fetch_elevations(
    circuit_id: str,
    lonlat: Sequence[tuple[float, float]],
    cache_dir: Path,
    *,
    opener: Opener = urllib.request.urlopen,
    throttle: Throttle | None = None,
    refresh: bool = False,
) -> list[float]:
    """Elevation (metres) at each point, in order. Cached per circuit; the
    cache is only reused for the exact same points."""
    throttle = throttle or Throttle()
    key = [[round(lon, 6), round(lat, 6)] for lon, lat in lonlat]
    path = cache_dir / "elevation" / ELEVATION_DATASET / f"{circuit_id}.json"
    if not refresh and path.exists():
        cached = json.loads(path.read_text())
        if cached.get("points") == key:
            return [float(v) for v in cached["elevations"]]
    values: list[float] = []
    for start in range(0, len(lonlat), ELEVATION_BATCH):
        throttle.wait()
        values += _elevation_batch(lonlat[start : start + ELEVATION_BATCH], opener)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"points": key, "elevations": values}))
    return values
