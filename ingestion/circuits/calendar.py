"""The circuits on the current calendar and where their outlines come from.

Keyed by Jolpica's `circuit_id` (what `GET /api/season/current` returns).
`source_id` is the file in bacinger/f1-circuits. `turns` is the official
count (Wikipedia's infobox; Madring's from its 2026 announcement) and
`direction` the way the race runs.

The outlines are drawn in the driving direction from the start line, with
these exceptions (found by comparing each outline with the circuit's map):
- Marina Bay's runs clockwise in the source although the race runs
  anticlockwise: the build reverses any outline whose direction disagrees.
- Monaco's starts near Casino Square: `start_offset` moves the start to the
  real line (a fraction of the source lap).
Madring's direction is taken from the source (not checked independently).

`flat`: the terrain model reads buildings, not the road (Marina Bay's samples
jump 0–40 m between neighbours on a flat street circuit), so it's drawn flat.
"""

from dataclasses import dataclass
from typing import Literal

Direction = Literal["clockwise", "anticlockwise"]


@dataclass(frozen=True)
class CircuitSource:
    circuit_id: str
    source_id: str
    turns: int
    direction: Direction
    start_offset: float = 0.0
    flat: bool = False


CW: Direction = "clockwise"
ACW: Direction = "anticlockwise"

# 2026 calendar order.
CIRCUITS: tuple[CircuitSource, ...] = (
    CircuitSource("albert_park", "au-1953", 14, CW),
    CircuitSource("shanghai", "cn-2004", 16, CW),
    CircuitSource("suzuka", "jp-1962", 18, CW),
    CircuitSource("miami", "us-2022", 19, ACW),
    CircuitSource("villeneuve", "ca-1978", 14, CW),
    CircuitSource("monaco", "mc-1929", 19, CW, start_offset=0.726),
    CircuitSource("catalunya", "es-1991", 14, CW),
    CircuitSource("red_bull_ring", "at-1969", 10, CW),
    CircuitSource("silverstone", "gb-1948", 18, CW),
    CircuitSource("spa", "be-1925", 19, CW),
    CircuitSource("hungaroring", "hu-1986", 14, CW),
    CircuitSource("zandvoort", "nl-1948", 14, CW),
    CircuitSource("monza", "it-1922", 11, CW),
    CircuitSource("madring", "es-2026", 22, CW),
    CircuitSource("baku", "az-2016", 20, ACW),
    CircuitSource("sepang", "my-1999", 15, CW),
    CircuitSource("marina_bay", "sg-2008", 19, ACW, flat=True),
    CircuitSource("americas", "us-2012", 20, ACW),
    CircuitSource("rodriguez", "mx-1962", 17, CW),
    CircuitSource("interlagos", "br-1940", 15, ACW),
    CircuitSource("vegas", "us-2023", 17, ACW),
    CircuitSource("losail", "qa-2004", 16, CW),
    CircuitSource("yas_marina", "ae-2009", 16, ACW),
)

BY_ID = {c.circuit_id: c for c in CIRCUITS}
