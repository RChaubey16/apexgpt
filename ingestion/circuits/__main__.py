"""Generate the circuit layout files for the 3D track view (F9.1).

    cd ingestion
    uv run python -m circuits                    # every circuit on the calendar
    uv run python -m circuits --only yas_marina  # one or more circuits
    uv run python -m circuits --refresh          # ignore the download cache
    uv run python -m circuits --propose-corners madring  # draft a CORNERS entry
    uv run python -m circuits --calibrate        # fit the lap model's car (F11.1)

Downloads are cached in data/circuits/ (so a re-run makes no requests); the
layouts are written to backend/app/circuits/layouts/ and committed.

`--calibrate` reads the committed layouts, searches `speed.GRID` for the car
that best matches the lap records, and prints it with each circuit's error.
Copy it into `speed.CAR`, then regenerate.
"""

import argparse
import functools
import json
import logging
import sys
from pathlib import Path

from circuits import speed
from circuits.calendar import BY_ID, CIRCUITS
from circuits.layout import build_layout, centre_line, propose_corners
from circuits.records import LAP_RECORDS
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
    parser.add_argument(
        "--calibrate",
        action="store_true",
        help="fit the lap model's car to the lap records (reads --out)",
    )
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    return parser.parse_args(argv)


def _lap(ms: float) -> str:
    minutes, seconds = divmod(ms / 1000, 60)
    return f"{int(minutes)}:{seconds:06.3f}"


def calibrate(out: Path) -> int:
    """Print the best car on `speed.GRID` and each circuit's lap against its
    record. Exits 1 if any is outside `speed.TOLERANCE`."""
    tracks = {}
    for path in sorted(out.glob("*.json")):
        # Only the shape is needed, so a file from an older schema works too.
        data = json.loads(path.read_text())
        tracks[path.stem] = (
            [(float(p[0]), float(p[1])) for p in data["points"]],
            float(data["length_m"]),
        )
    missing = sorted(set(LAP_RECORDS) - set(tracks))
    if missing:
        logger.error("no layout for %s in %s", ", ".join(missing), out)
        return 1
    records = {cid: r.seconds for cid, r in LAP_RECORDS.items()}
    found = speed.calibrate(tracks, records)
    print(f"{found.car}")
    print(f"top speed {found.car.top_speed * 3.6:.0f} km/h")
    for cid, error in sorted(found.errors.items(), key=lambda e: e[1]):
        record = LAP_RECORDS[cid]
        modelled = record.time_ms * (1 + error)
        print(
            f"{cid:14s} {error:+6.1%}  modelled {_lap(modelled)}"
            f"  record {_lap(record.time_ms)}"
        )
    print(f"worst {found.worst:.1%}, rms {found.rms:.1%}")
    return 0 if found.worst <= speed.TOLERANCE else 1


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args = _parse_args(argv)
    if args.calibrate:
        return calibrate(args.out)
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
            "%-14s %5d m  %4d points  climb %s  %2d turns  lap %s",
            circuit.circuit_id,
            layout.length_m,
            len(layout.points),
            (
                "flat"
                if layout.elevation.flat
                else f"{max(p[2] for p in layout.points):.1f} m"
            ),
            len(layout.corners),
            _lap(layout.lap.lap_time_ms),
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
