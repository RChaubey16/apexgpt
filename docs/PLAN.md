# ApexGPT: Plan

The features being built now. Each is one branch and one PR, built one at a time ([WORKFLOW.md](./WORKFLOW.md)); progress is tracked in [PROGRESS.md](./PROGRESS.md#features).

Earlier plans are archived: Phase 8 (v1.1.0) in [archive/v1.1.0/PLAN.md](./archive/v1.1.0/PLAN.md), and the MVP's in [archive/v1.0.0-mvp/](./archive/v1.0.0-mvp/).

---

## Phase 9: v1.2.0, circuits in 3D

**Goal:**
- A page for **every circuit on the current calendar**, built around a 3D model of the track that visitors can rotate and zoom.
- The next-race card on `/season` links to its circuit's page.

**Out of scope:**
- **The animated lap** (a car driving the track). It's a follow-up phase ([FEATURES.md](./FEATURES.md#planned)).
- **Circuits not on the current calendar** (Imola, Hockenheim, …).
- **Real-world 3D map tiles** (satellite imagery, buildings): API keys, quotas and a heavy bundle.

**Done when:**
- v1.2.0 is deployed;
- the production smoke test passes, extended to the circuits endpoint;
- the release is tagged.

| ID | Branch | Scope | Commit message |
|---|---|---|---|
| F9.1 | `feature/circuit-data` | An **offline generator script** for the calendar's 23 circuits, keyed by Jolpica's `circuit_id`: the centre line in X/Y/Z from the MIT-licensed GeoJSON outlines ([bacinger/f1-circuits](https://github.com/bacinger/f1-circuits)) and NASA SRTM elevation (via OpenTopoData); the official turns, curated; the start line; the official length. The output is small JSON files, committed. Tests: the schema, the loop closes, the length is within 3% of the official one, plausible elevation. *(Planned with FastF1; changed when it started, see below)* | `feat: add circuit layout data generator` |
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
- **F9.1, settled when it started (2026-11-30):**
  - **No FastF1.** F1's timing archive now needs an F1 account (`livetiming.formula1.com/static/…` answers 401; FastF1 3.10 asks for `F1_USERNAME`/`F1_PASSWORD`). The user chose the open sources instead: no login, open licences, re-runnable.
  - **Outlines:** bacinger/f1-circuits, pinned to commit `fda4a2f`; all 23 circuits are there (Madring as `es-2026`). Their lengths are within ~1% of the official ones. Two needed fixing, found by comparing every outline with its map on Wikimedia Commons: **Marina Bay's** is drawn clockwise (reversed, as the race runs anticlockwise) and **Monaco's** starts near Casino Square (`start_offset` moves it to the line).
  - **Elevation:** NASA SRTM 30 m through the public OpenTopoData API (sampled every 50 m, cached, ≤ 1 request a second), smoothed over ~250 m. Spa climbs 100 m, Yas Marina 5 m. **Marina Bay is drawn flat:** SRTM reads its buildings (samples jump 0–40 m between neighbours).
  - **Corners are curated,** not detected: curvature detection matched the official count on only 9 of 23 circuits, because numbering is partly convention. `circuits/corners.py` places each official turn as a fraction of the lap, checked against the Commons maps; the user reviewed a rendered sheet of all 23. Lower confidence: Spa (map has 20 turns, official 19), Yas Marina (map unnumbered), Madring (new) and Baku's castle section.
  - **No speed trace:** it was to come from FastF1. The animated lap (a follow-up) will model speed from the track's curvature instead.
  - **The files live in the backend** (`backend/app/circuits/layouts/`, ~280 KB for 23), served by F9.2.
  - **Credit:** "Track outlines: bacinger/f1-circuits (MIT) · elevation: NASA SRTM via OpenTopoData", on the circuit page (F9.4).
- **F9.2, settled when it started (2026-11-30):**
  - **Facts (the user chose all four):** the first Grand Prix and the number held; the top 3 drivers and teams by wins; the last 5 winners; how often the pole-sitter (grid 1) won. A shared drive counts for both drivers and once for the team. Madring (first race 2026) has none.
  - **The lap record counts only the current layout:** a curated "layout since" year per circuit (`backend/app/circuits/history.py`: Albert Park 2022, Yas Marina 2021, Barcelona 2023, Marina Bay 2023, …), and fastest laps exist only from 2004. Checked against the official records for all 22 (e.g. Monaco 1:12.909 Hamilton 2021, Spa 1:44.701 Pérez 2024).
  - **The calendar comes from the season service's cached Jolpica calendar** (kept in its snapshot, not in `/api/season/current`), so the circuits endpoints add no Jolpica requests. After the finale it moves to the next season once that calendar is published.
  - **Facts are cached for the process's lifetime** (the data ends with 2025). A database failure leaves them out (`facts_unavailable: true`), isn't cached, and the page isn't cached by browsers either.
  - **When Jolpica is down,** the list is a 503 but a circuit's page still works, named from the database, with `race: null`. Only a circuit unknown to both (Madring) is then a 503.
  - **The layouts are validated at startup:** a bad file stops the app instead of reaching a visitor. `RATE_LIMIT_CIRCUITS` (60/minute, 2,000/day) covers both endpoints. The smoke test checks them (infrastructure now 9 checks).
- **F9.3, settled when it started (2026-11-30),** chosen from screenshots of the options:
  - **Heights ×3** (the caption says so), the **three-quarter camera** (38° above the ground, from the south-east), and **turn numbers on, with a "Turn numbers" switch** (on phones they crowd tight sections such as Spa 3–5).
  - **The look:** a pale tarmac ribbon on a red curtain that fades to the ground, so every climb reads at a glance; red-and-white kerbs at the numbered turns; a chequered start line; a faint grid. No sector colours: the data has no sector boundaries.
  - **Three.js and react-three-fiber only, no drei:** orbit controls come with three, and turn labels are DOM elements placed over the canvas each frame (crisp Titillium). The 3D code is one 242 KB (gzipped) chunk that loads only where a track view appears.
  - **2D first:** the plan from above renders on the server, in tests and while the 3D code loads; it stays when WebGL isn't available or its context is lost. Reduced motion keeps 3D but drops the slow turn.
  - **Reviewed on its own** at `/dev/track?circuit=…` (development only: a 404 in production builds).
- **F9.4, settled when it started (2026-11-30):**
  - **Navigation:** a third header tab, **Circuits**; the `/season` next-race card also links to its circuit ("See the track in 3D").
  - **URLs by Jolpica's id:** `/circuits/yas_marina`. The 23 pages are built ahead (`CIRCUITS` in `src/lib/circuits.ts`; a test keeps it in step with the backend's layout files), with their own titles ("Yas Marina in 3D") and sitemap entries.
  - **Unknown ids are a real 404:** a small proxy (`src/proxy.ts`) answers before rendering, because with `cacheComponents` the first request for an unknown id was otherwise a streamed "not found" with a 200 status.
  - **`/circuits`:** the calendar as cards; the next race has the red edge. **A circuit's page:** the track beside the race (the boxed countdown, now shared with `/season`, or the date once raced) and the key figures (length, turns, direction, height change, lap record), then the history and the data credits.

### Facts checked while planning (2026-11-30)

- **Jolpica's 2026 calendar has 23 rounds,** each with a `circuit_id`, a locality and coordinates: `albert_park`, `shanghai`, `suzuka`, `miami`, `villeneuve`, `monaco`, `catalunya`, `red_bull_ring`, `silverstone`, `spa`, `hungaroring`, `zandvoort`, `monza`, `madring`, `baku`, `sepang`, `marina_bay`, `americas`, `rodriguez`, `interlagos`, `vegas`, `losail`, `yas_marina`.
- **The next race is round 23, Abu Dhabi (`yas_marina`), on 6 December.** Every other circuit has been raced in 2026, so FastF1 should have this year's layout for them; Yas Marina would use 2025.
- **`GET /api/season/current` already returns the next race's `circuit_id`** (`CircuitInfo` in `backend/app/season/service.py`), so the link from `/season` needs no backend change.

### Open questions (settled when each feature starts)
