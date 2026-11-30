"""When each circuit's current layout was first raced (F9.2, curated).

The lap record is the fastest race lap since then: an older lap on a different
layout isn't comparable. Fastest laps are only in the data from 2004, so a
layout older than that counts from 2004. Only changes that alter the lap
matter (kerbs and resurfacing don't). Keyed by Jolpica's circuit_id.
"""

FASTEST_LAPS_FROM = 2004

LAYOUT_SINCE: dict[str, int] = {
    "albert_park": 2022,  # the Turn 9/10 chicane removed, Turns 11/12 opened up
    "shanghai": 2004,
    "suzuka": 2003,  # Casio chicane reprofiled
    "miami": 2022,
    "villeneuve": 2002,
    "monaco": 2003,  # the Pool section reprofiled
    "catalunya": 2023,  # the final chicane removed
    "red_bull_ring": 1997,  # the A1-Ring layout (first raced with fastest laps 2014)
    "silverstone": 2010,  # the Arena section
    "spa": 2007,  # the Bus Stop chicane rebuilt
    "hungaroring": 2003,  # the main straight lengthened
    "zandvoort": 2021,
    "monza": 2000,  # the Rettifilo chicane rebuilt
    "madring": 2026,
    "baku": 2016,
    "sepang": 1999,
    "marina_bay": 2023,  # Turns 16–19 under the grandstand removed
    "americas": 2012,
    "rodriguez": 2015,
    "interlagos": 1990,
    "vegas": 2023,
    "losail": 2021,
    "yas_marina": 2021,  # the hairpin and Turn 9 rebuilt
}


def record_since(circuit_id: str) -> int:
    """The first season counted for the lap record."""
    return max(LAYOUT_SINCE.get(circuit_id, FASTEST_LAPS_FROM), FASTEST_LAPS_FROM)
