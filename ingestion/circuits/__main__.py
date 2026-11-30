"""Generate the circuit layout files for the 3D track view (F9.1).

    cd ingestion
    uv run python -m circuits                    # every circuit on the calendar
    uv run python -m circuits --only yas_marina  # one or more circuits
    uv run python -m circuits --refresh          # ignore the download cache
    uv run python -m circuits --propose-corners madring  # draft a CORNERS entry

Downloads are cached in data/circuits/ (so a re-run makes no requests); the
layouts are written to backend/app/circuits/layouts/ and committed.
"""

import argparse
import functools
import json
import logging
import sys
from pathlib import Path

from circuits.calendar import BY_ID, CIRCUITS
from circuits.layout import build_layout, centre_line, propose_corners
from circuits.sources import SourceError, Throttle, fetch_elevations, fetch_outline

logger = logging.getLogger("circuits")

REPO = Path(__file__).resolve().parents[2]
DEFAULT_CACHE = REPO / "data" / "circuits"
DEFAULT_OUT = REPO / "backend" / "app" / "circuits" / "layouts"


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m circuits", description="Generate circuit layout files."
    )
    parser.add_argument(
        "--only", nargs="+", metavar="CIRCUIT_ID", choices=sorted(BY_ID)
    )
    parser.add_argument("--refresh", action="store_true", help="re-download everything")
    parser.add_argument(
        "--propose-corners",
        action="store_true",
        help="print curvature-detected corner fractions instead of building",
    )
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args = _parse_args(argv)
    circuits = [BY_ID[c] for c in args.only] if args.only else list(CIRCUITS)
    args.out.mkdir(parents=True, exist_ok=True)
    throttle = Throttle()

    for circuit in circuits:
        try:
            outline, length = fetch_outline(
                circuit.source_id, args.cache, refresh=args.refresh
            )
            if args.propose_corners:
                line, _ = centre_line(circuit, outline)
                proposed = propose_corners(line)
                print(
                    f"{circuit.circuit_id} ({len(proposed)}/{circuit.turns}): {proposed}"
                )
                continue
            layout = build_layout(
                circuit,
                outline,
                length,
                functools.partial(
                    fetch_elevations,
                    circuit.circuit_id,
                    cache_dir=args.cache,
                    throttle=throttle,
                    refresh=args.refresh,
                ),
            )
        except SourceError as exc:
            logger.error("%s: %s", circuit.circuit_id, exc)
            return 1
        path = args.out / f"{circuit.circuit_id}.json"
        path.write_text(
            json.dumps(layout.model_dump(mode="json"), separators=(",", ":")) + "\n"
        )
        logger.info(
            "%-14s %5d m  %4d points  climb %s  %2d turns",
            circuit.circuit_id,
            layout.length_m,
            len(layout.points),
            (
                "flat"
                if layout.elevation.flat
                else f"{max(p[2] for p in layout.points):.1f} m"
            ),
            len(layout.corners),
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
