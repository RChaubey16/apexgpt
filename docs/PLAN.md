# ApexGPT: Plan

The features being built now. Each is one branch and one PR, built one at a time ([WORKFLOW.md](./WORKFLOW.md)); progress is tracked in [PROGRESS.md](./PROGRESS.md#features).

Earlier plans are archived: Phase 8 (v1.1.0) in [archive/v1.1.0/PLAN.md](./archive/v1.1.0/PLAN.md), and the MVP's in [archive/v1.0.0-mvp/](./archive/v1.0.0-mvp/).

---

## Phase 9: v1.2.0, circuits in 3D

**Goal:**
- A page for **every circuit on the current calendar**, built around a 3D model of the track that visitors can rotate and zoom.
- The next-race card on `/season` links to its circuit's page.

**Out of scope:**
- **The animated lap** (a car driving the track at real speed). It's a follow-up phase ([FEATURES.md](./FEATURES.md#planned)); F9.1 already saves the speed trace it needs.
- **Circuits not on the current calendar** (Imola, Hockenheim, …).
- **Real-world 3D map tiles** (satellite imagery, buildings): API keys, quotas and a heavy bundle.

**Done when:**
- v1.2.0 is deployed;
- the production smoke test passes, extended to the circuits endpoint;
- the release is tagged.

| ID | Branch | Scope | Commit message |
|---|---|---|---|
| F9.1 | `feature/circuit-data` | An **offline generator script** for the calendar's 23 circuits, keyed by Jolpica's `circuit_id`. From FastF1 (the latest weekend's fastest qualifying lap): the centre line in X/Y/Z, resampled and normalised; the corners (number and position); the start/finish line; the lap length; and the speed trace (kept for the animated lap). Circuits FastF1 has no data for fall back to the MIT-licensed GeoJSON outline ([bacinger/f1-circuits](https://github.com/bacinger/f1-circuits)), marked `elevation: false`. The output is small JSON files, committed. Tests: the schema, the loop closes, the length is within a few % of the official one | `feat: add circuit layout data generator` |
| F9.2 | `feature/circuit-api` | `GET /api/circuits`: the calendar's circuits with round and date. `GET /api/circuits/{circuit_id}`: the layout plus facts from the 1950–2025 data (first Grand Prix, races held, the most successful drivers and teams, recent winners). A cache, a rate limit, a 404 for an unknown circuit, validated output | `feat: add circuits endpoint` |
| F9.3 | `feature/circuit-3d` | A standalone `TrackView` component: Three.js through react-three-fiber, lazy-loaded without SSR. The track as a ribbon with F1-red kerbs and sector colours; elevation exaggerated; corner labels; a chequered start line; orbit and zoom, and a slow auto-rotate. A 2D SVG fallback for no WebGL, `prefers-reduced-motion` and tests. Reviewed on its own before a page uses it | `feat: add 3D track viewer` |
| F9.4 | `feature/circuit-pages` | `/circuits/[id]`: the 3D track, the facts, and this season's race date with a countdown. `/circuits`: the calendar as cards. The `/season` next-race card links to its circuit; navigation, sitemap entries and per-page metadata. Desktop and phone screenshots in the PR | `feat: add circuit pages` |

**After F9.4:** deploy, add a circuits check to the smoke test, and tag `v1.2.0` with a GitHub Release.

### Decided

- **Every circuit on the current calendar,** not only the next race's. The data is generated for all of them anyway.
- **A dedicated circuit page** (`/circuits/[id]`), linked from the next-race card on `/season`, rather than a 3D view inside the card.
- **The animated lap is a follow-up,** not part of this phase.
- **The track data is built offline and committed.** FastF1 never runs in production, so the backend's 768 MB limit isn't affected, and a FastF1 or F1 timing outage can't break the page.
- **One standalone component PR (F9.3) before the pages (F9.4),** so the 3D look is reviewed before it's placed, as with the F8.4a/b split.

### Facts checked while planning (2026-11-30)

- **Jolpica's 2026 calendar has 23 rounds,** each with a `circuit_id`, a locality and coordinates: `albert_park`, `shanghai`, `suzuka`, `miami`, `villeneuve`, `monaco`, `catalunya`, `red_bull_ring`, `silverstone`, `spa`, `hungaroring`, `zandvoort`, `monza`, `madring`, `baku`, `sepang`, `marina_bay`, `americas`, `rodriguez`, `interlagos`, `vegas`, `losail`, `yas_marina`.
- **The next race is round 23, Abu Dhabi (`yas_marina`), on 6 December.** Every other circuit has been raced in 2026, so FastF1 should have this year's layout for them; Yas Marina would use 2025.
- **`GET /api/season/current` already returns the next race's `circuit_id`** (`CircuitInfo` in `backend/app/season/service.py`), so the link from `/season` needs no backend change.

### Open questions (settled when each feature starts)

- **F9.1:**
  - Does FastF1 have usable position data for every circuit, in particular `madring` (new in 2026) and `sepang`? Not checked yet; any gaps use the GeoJSON fallback.
  - FastF1 reads unofficial F1 live-timing data: how should the page credit it?
  - Where the JSON files live: in the backend (served by F9.2, the leaning) or the frontend's `public/`.
- **F9.2:** which facts the page shows, and whether a lap record is possible (lap times were left out of the MVP, [DATA-STRATEGY.md](./DATA-STRATEGY.md)).
- **F9.3:** how much to exaggerate elevation; the camera's starting angle; whether corner labels show on phones.
- **F9.4:** a "Circuits" navigation entry, or only links from `/season`; URLs by `circuit_id` (`/circuits/yas_marina`) or a friendlier slug (`/circuits/abu-dhabi`).
