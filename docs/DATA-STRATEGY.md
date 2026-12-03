# ApexGPT — Lean Data Strategy

**Rule:** store only what someone might actually ask about, and keep each fact in exactly one place. Numbers live in SQL tables. Stories live in the vector store. Nothing is stored in both.

**Why lean:** production uses the Neon free tier (1 GB storage per project; writes that add data fail beyond it). Lean data also improves answers, because removing tables and boilerplate means search results contain more story and less noise. Smaller indexes also load faster after Neon's cold starts.

**Target:** ~110–150 MB total, leaving ~85% headroom for post-MVP features.

---

## 1. Structured Data (SQL)

| Table | Keep? | Reason |
|---|---|---|
| `seasons`, `circuits`, `drivers`, `constructors`, `races`, `status` | ✅ | Core entities, small |
| `results`, `sprint_results` | ✅ | Most stats questions depend on these (wins, podiums, DNFs) |
| `qualifying` | ✅ | Pole and front-row questions (~10k rows) |
| `driver_standings`, `constructor_standings` | ✅ | "Who led after round 10?", future points charts; a few MB |
| `pit_stops` | ✅ | Small (2011+, ~11k rows); answers "fastest pit stop" questions |
| `lap_times` | ❌ Deferred | 600k+ rows, larger than everything else combined; rarely asked. Returns with FastF1 in the Live Season phase. |
| `driver_aliases`, `constructor_aliases` | ✅ | Tiny; needed to recognise names like "Schumi", "Checo" |
| `constructor_lineage` | ✅ | Tiny; team histories (Tyrrell → BAR → Honda → Brawn → Mercedes) |

**Column and type rules**
- Drop redundant columns (e.g. text duplicates of numeric fields such as `position_text`).
- Use compact types: `smallint` for positions/grid/laps/rounds, `int` for IDs, `numeric(6,2)` or `real` for points.
- Keep each entity's Wikipedia URL (used for citations).
- Times (race time, fastest lap, qualifying laps, pit stop duration) are stored once, as integer milliseconds (`*_ms`).
- `results.position` is the classified finishing position and is NULL for unclassified cars; `position_order` is the full classification order. Results are one row per car entry, not per (race, driver): 1950s shared drives mean a driver can appear twice in one race, and co-drivers share a position and split points.

- **Qualifying data exists only from 1994** (as in Ergast). Pole positions across all eras therefore come from `results.grid = 1`, which matches the official counts (Senna 65, Hamilton 104); `qualifying.position = 1` is only valid from 1994. The stats views (F1.4) must use the grid definition.
- A fastest-lap rank of 0 in the source means "no timed lap" and is stored as NULL.

- **Aliases** are stored normalised: lowercase ASCII letters/digits with single spaces, accents stripped ("Pérez" → "perez"); a check constraint enforces it, and lookups must use the same `normalise_alias` function. One alias may map to several entities ("schumacher", "kimi"). Three-letter driver codes are deliberately not aliases (PER, SAI, GAS match ordinary words). Entity resolution (F3.4) reads these tables plus `circuits` (ref, locality, name without generic words) into memory; it has no circuit alias table.
- **Constructor lineage** edges carry the first season under the new identity, so a team can return to an earlier identity (Sauber → BMW Sauber → Sauber → Alfa Romeo → Sauber). One Jolpica constructor can span several eras (`alfa` = 1950s Alfa Romeo and 2019–23 Alfa Romeo Racing; `renault` = three stints).

- **Stats views** (`v_race_winners`, `v_driver_career`, `v_season_summary`, `v_head_to_head_teammates`) are what the LLM queries. Definitions: wins/podiums count a race once even with two cars; poles = `grid = 1`; `fastest_laps_since_2004` (fastest laps aren't recorded for 1960–2003); `race_starts` = entries minus withdrawals/did-not-start/pre-race injuries (can exceed the official figure by 1–3 when a car failed on the formation lap, e.g. Schumacher 308 v 306); titles and season summaries use the standings after each season's last race; teammate qualifying comparisons use qualifying positions from 1994 and the grid before. Points are as scored (1950s values come from the source and can differ slightly from official totals, e.g. Fangio 279.14 v 277.64).

**Source:** the Jolpica-F1 CSV database dump (free tier, delayed 14 days, non-commercial use). It covers 1950 to the current season in Jolpica's own session-based schema, so the loader (F1.2) transforms it rather than copying it.

**Estimated size:** ~15–25 MB including indexes.

---

## 2. Narrative Corpus (Vectors)

### 2a. Content Stripping

Remove from every article:
- **All tables**: classification tables, standings after each race, "Complete Formula One World Championship results" grids. SQL already holds these numbers. Removing tables alone cuts the corpus by ~40–60%.
- **Sections:** References, External links, See also, Notes, Further reading, Bibliography, Helmet, Racing record, Career summary. Also any results/records/classification/standings section ("Indianapolis 500 results", "Karting record", "Race classification"), book lists, and the table notes left behind ("Source: …", "^1 – …").
- **Page furniture:** infoboxes, navboxes, image captions, citation markers (`[1]`, `[citation needed]`), hatnotes, maintenance boxes, coordinates.

Measured on the 2,349 selected articles (F2.3): 426 MB of fetched HTML → 17.7 MB of clean text, ~2.8M words (~3.7M tokens).

### 2b. Article Selection by Importance

| Article set | Depth | Approx. count |
|---|---|---|
| Season articles ("YYYY Formula One World Championship", 1950–2025) | Full text | 76 |
| Grand Prix race reports | Background + race report sections only (in practice: everything except the practice / qualifying / sprint / entry-list sections, since articles name their narrative sections many ways) | ~1,150 |
| **Notable drivers** | Full biography | ~250 |
| Other drivers | Intro paragraph only | ~530 |
| **Major constructors** | Full article | ~60 |
| Minor constructors | Intro paragraph only | ~100 |
| Circuits | Intro + history sections (plus layout/track description and fatal-accident sections) | ~77 |
| **Curated topic articles** | Full article | ~150 |

**Notable driver** = meets any of: World Champion, race winner, podium finisher, or 30+ championship starts. Computed from the structured data, not hand-picked.

**Major constructor** = meets any of: Constructors' Champion, race winner, or 5+ seasons entered. Computed from the structured data.

**Curated topics** live in a hand-maintained list (`ingestion/narrative/topics.yaml`), grouped into:
- Rivalries (Senna–Prost, Hunt–Lauda, Hamilton–Rosberg, Hamilton–Verstappen, …)
- Fatal accidents and major crashes, and the safety changes that followed
- Controversies (Spygate, Crashgate, Indianapolis 2005, Abu Dhabi 2021, …)
- Regulation eras (ground effect, turbo era, V10s, hybrid era, 2022 regulations, …)
- Iconic races and title deciders
- Sport concepts (points systems history, DRS, safety car, flags)

The curated topic list is the most valuable part of the corpus: it targets the "crashes, rivalries, famous races" questions directly.

### 2c. Chunking and Storage Rules

| Rule | Detail |
|---|---|
| Chunk size | Up to ~450–500 tokens (bge-small reads 512, so not 600), heading included; split on section boundaries. Small subsections of one top-level section are packed together; the lead is its own chunk |
| Overlap | ~50 tokens (whole sentences) within a section; none across section boundaries |
| Vector type | `halfvec(384)` (16-bit), which halves vector and index size with negligible quality loss |
| Vector index | HNSW on the `halfvec` column (`halfvec_cosine_ops`) |
| Full-text search | GIN index directly on `to_tsvector('apex_english', title \|\| ' ' \|\| text)` (title included so continuation chunks still match the race/driver name), with **no stored `tsvector` column**. `apex_english` is English stemming with `unaccent`, so accents are folded (F3.1, migration 0007) |
| Metadata | Integer columns/arrays: `season`, `race_id`, `driver_ids int[]`, `constructor_ids int[]`, `circuit_id`, `topic` (short text), `source_url`, `section` |
| Raw articles | Not stored in the DB. Kept in a git-ignored `data/` folder on the dev machine; chunks store only `source_url` |

**Estimated corpus:** ~2,400 articles → ~12–15k chunks → ~80–120 MB. Measured (F2.4): 2,349 articles → 14,581 chunks, median ~280 real tokens, 17.3 MB of chunk text. Loaded (F2.5): the `chunks` table is **~57 MB** in total (heap 20 MB, HNSW 16 MB, GIN 9 MB), so the whole local database is 76 MB.

---

## 3. Operational Data

| Data | Where | Retention |
|---|---|---|
| Answer cache | In memory on the backend (LRU) | Process lifetime |
| Query logs | Rotated log files on the VPS | 14 days |
| Feedback (👍/👎) | DB table: question, short answer excerpt (≤500 chars), rating, timestamp | 90 days, then deleted |

**Estimated size:** <10 MB.

### 3a. Circuit layouts (F9.1)

The 3D track view's data is **files, not database rows**: one JSON file per circuit on the current calendar in `backend/app/circuits/layouts/` (~310 KB for 23), generated offline and committed.

| | Source | Licence |
|---|---|---|
| Centre line, official length | [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) GeoJSON, pinned to one commit | MIT |
| Elevation | NASA SRTM 30 m via the public [OpenTopoData](https://www.opentopodata.org/) API | Public domain |
| Turn numbers | Curated in `ingestion/circuits/corners.py`, checked against the maps on Wikimedia Commons | Ours |
| Modelled speeds (F11.1) | Our speed model (`ingestion/circuits/speed.py`), calibrated against the lap records in `ingestion/circuits/records.py` (from the 1950–2025 data, via `GET /api/circuits/{id}`) | Ours |

- **Regenerate:** `cd ingestion && uv run python -m circuits` (downloads are cached in `data/circuits/`). A new circuit needs a row in `circuits/calendar.py` and its turns in `circuits/corners.py` (`--propose-corners` drafts them).
- **Each file (schema 2):** the centre line as `[x, y, z]` in metres, every ~10 m from the start line in the driving direction (x east, y north, z above the lowest point), the numbered turns as indices into it, the official length, turn count and direction, and the **modelled lap** (F11.1): a speed in km/h for every point and the lap time over the official length.
- **The modelled lap is not telemetry.** A quasi-steady-state simulation: each point's top speed from the corner's radius (grip plus downforce), then a forward pass for acceleration (power, the grip left from cornering, drag) and a backward pass for braking. One car for every circuit, fitted with `python -m circuits --calibrate` (the car whose worst error is smallest): every modelled lap is within ±4.8% of its record (the requirement is ±7%), top speed ≈ 334 km/h. Elevation, gears, tyres and the racing line are left out; the grip is an effective value that also stands in for the racing line. After changing the model or the car, regenerate the files (a test checks they match).
- **F1's own timing data (FastF1) isn't used:** its source, F1's timing archive, now needs an F1 account (checked 2026-11-30).

---

## 4. Size Guard

The ingestion pipeline enforces the budget:
- Prints the size of each table (`pg_total_relation_size`) after every run.
- **Warns at 700 MB** total database size.
- **Refuses to load at 900 MB**, which keeps a safe margin below Neon's 1 GB per-project limit.

Implemented in F2.6 (`ingestion/common/size_guard.py`):
- Sizes use `pg_database_size()`, which also counts rows a running load has written but not yet committed.
- The structured load is a single transaction: the guard runs before it and again before commit, so crossing the limit rolls it back.
- The chunk sync commits in batches: the guard runs before each batch.
- `python -m common.size_guard` prints the report alone and exits 1 over the limit.
- Measured after Phase 2: **80 MB** in total (chunks 59.5 MB, structured tables ~11 MB, plus Postgres catalogs).

---

## 5. Budget Summary

| Area | Estimate |
|---|---|
| Structured | ~15–25 MB |
| Narrative | ~80–120 MB |
| Operational | <10 MB |
| **Total** | **~110–150 MB of 1 GB** (measured after Phase 2: 80 MB: structured ~11 MB, narrative ~60 MB) |

---

## 6. Deferred Data (Post-MVP)

| Data | Returns with |
|---|---|
| `lap_times` | Live Season phase (FastF1 telemetry, 2018+) |
| Fuller bios for non-notable drivers | Only if eval/feedback shows demand |
| Live season results and race reports | Live Season phase |

If the data later approaches 1 GB, upgrade the Neon plan or move to self-hosted pgvector with a `pg_dump`/restore, because the schema stays the same.
