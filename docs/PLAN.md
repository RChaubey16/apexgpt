# ApexGPT: Plan

The features being built now. Each is one branch and one PR, built one at a time ([WORKFLOW.md](./WORKFLOW.md)); progress is tracked in [PROGRESS.md](./PROGRESS.md#features).

Earlier plans are archived: Phase 10 (v1.3.0) in [archive/v1.3.0/PLAN.md](./archive/v1.3.0/PLAN.md), Phase 9 (v1.2.0) in [archive/v1.2.0/PLAN.md](./archive/v1.2.0/PLAN.md), Phase 8 (v1.1.0) in [archive/v1.1.0/PLAN.md](./archive/v1.1.0/PLAN.md), and the MVP's in [archive/v1.0.0-mvp/](./archive/v1.0.0-mvp/).

---

## Phase 11: v1.4.0, an animated lap

**Goal:**
- On each circuit page, a car drives a lap of the 3D track at a believable speed: braking for the hairpins, flat out on the straights.
- A live readout shows its speed and the turn it's at.

**Out of scope:**
- **Real telemetry:** F1's timing archive needs an F1 account (found in F9.1), so the speed is modelled. The page says so: "modelled from the track's shape", never presented as telemetry.
- Racing lines, gears and throttle, tyre or fuel effects, and comparing drivers.

**Done when:**
- v1.4.0 is deployed;
- the production smoke test passes;
- the release is tagged.

| ID | Branch | Scope | Commit message |
|---|---|---|---|
| F11.1 | `feature/lap-speed-model` | **The speed model,** in the offline generator (`ingestion/circuits`): a quasi-steady-state lap simulation. Each point's top speed is set by the corner's radius (grip); a forward pass applies acceleration and a backward pass braking. One set of car parameters for every circuit, calibrated against the lap records on the current layouts (F9.2). Each layout file gains a speed for every point and a modelled lap time (schema v2). The 23 files are regenerated, and the backend accepts v2. Tests: the model on simple shapes, and every circuit's modelled lap within a set tolerance of its record | `feat: add a modelled speed profile to the circuit layouts` |
| F11.2 | `feature/animated-lap` | **The animation** in `TrackView` (F9.3): a car marker with a short trail driving the ribbon at the modelled speed; Play/Pause; a readout (speed, lap time, the current turn); the car also moves on the 2D plan; no autoplay with reduced motion. Desktop and phone screenshots in the PR | `feat: add an animated lap to the track view` |

**After F11.2:** deploy, run the smoke test, and tag `v1.4.0` with a GitHub Release.

### Decided

- **The speed is computed offline, not in the browser:** one model, tested in Python against the real lap records, shipped as data. The browser only plays it back.
- **Calibrated, not hand-tuned per circuit:** one set of parameters for all 23 circuits, so no circuit is fudged to match its record.
- **Two features:** the data first (F11.1), then the animation (F11.2), so the speeds are checked before anything draws them.
- **F11.1's open questions, settled with the user (2026-11-30):**
  - **Tolerance:** every circuit's modelled lap within **±7%** of its record, with one set of car parameters for the 22 circuits that have one.
  - **Elevation:** corners only. Slope doesn't affect the speed, because the smoothed SRTM heights would add noise rather than realism.
  - **Lap records:** a committed table in `ingestion/circuits` (time, driver, year), checked once against `GET /api/circuits/{id}`, so the generator and its tests run offline.

- **F11.1, as built (2026-12-03):**
  - **The fit:** `python -m circuits --calibrate` searches a grid of plausible cars for the one whose worst lap error is smallest. Every modelled lap is within **±4.8%** of its record (RMS 2.8%); top speed ≈ 334 km/h. The car follows the centre line, so its grip is an effective value that also stands in for the racing line.
  - **The file:** each layout gains `lap: {lap_time_ms, speeds_kph}` (schema 2), a speed for every point. The lap time is over the official length, so F11.2 plays each step back as `length_m / len(points)` metres.
  - **The smoke test** also checks that the circuit page carries the modelled lap.

### Facts checked while planning (2026-11-30)

- **Each layout already has what the model needs:** the centre line every ~10 m (from which corner radii follow), the official length and the turns (F9.1).
- **Lap records on the current layouts exist for 22 circuits** (`GET /api/circuits/{id}`, F9.2), from 1:05.619 (Red Bull Ring) to 1:44.701 (Spa). Madring has none (first raced in 2026).

### Open questions

None left. F11.2's were settled with the user (2026-12-03):
- **Playback:** ×4 by default, with a switch to real time.
- **Starting:** on a Play button. The car waits on the line; nothing moves until the visitor asks.
- **Camera:** the current orbit view, with the car moving through it; the slow turn stops while it drives.
- **Extras:** all three. The modelled lap time beside the record, the track coloured by speed (with a switch and a scale), and a speed trace under the track with the car marked on it.

**F11.2, as built:**
- **Speed colours:** F1 red (slow) through amber to pale (fast), rising in lightness with the speed (checked against the dark surface). The car is cyan, clear of both ends.
- **The car** is a stylised F1 car built from boxes and wheels (no model file, nothing to download): a cyan body with dark wings, wheels and cockpit, drawn 4 track widths long so it reads at the default zoom, facing along the track. It replaced a plain marker after the user's review.
- **Turn labels** float a little higher above their apexes, so the car passes under them rather than behind them.
- **Without WebGL** the car drives the 2D plan, which also takes the speed colours.
