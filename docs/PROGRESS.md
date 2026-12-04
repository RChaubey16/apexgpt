# ApexGPT: Progress

Where the project stands, and the features worked on since the MVP. **Read this first when resuming work.**

- **How to update:** follow [WORKFLOW.md](./WORKFLOW.md).
  - When a feature's PR is raised, add or update its row under **Features**.
  - Tick it after the merge.
  - Keep **Current status** and **Next up** true.
  - Close or add **Open issues** as they change.
- **History:** the MVP's plan, checklists, Decision Log and day-by-day Session Log are in the [v1.0.0 MVP archive](./archive/v1.0.0-mvp/).

Related: [PLAN.md](./PLAN.md) (the features being built now) · [FEATURES.md](./FEATURES.md) (what's planned) · [DEPLOYMENT.md](./DEPLOYMENT.md) (running it) · [DATA-STRATEGY.md](./DATA-STRATEGY.md) (the data) · [WORKFLOW.md](./WORKFLOW.md) (how work is done)

---

## Current status

| | |
|---|---|
| **Version** | [v1.4.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.4.0): an animated lap (released 2026-12-04) · [v1.3.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.3.0), a daily answer limit (2026-12-03) · [v1.2.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.2.0), circuits in 3D (2026-11-30) · [v1.1.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.1.0), a new look and the current season (2026-11-27) · [v1.0.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.0.0), the MVP (2026-11-26) |
| **Live** | https://apexgpt.ruturaj.xyz · API https://apexgpt-api.ruturaj.xyz |
| **Hosting** | Coolify on one VPS (backend 768 MB / 1 CPU, frontend 384 MB) · Neon Postgres 18 + pgvector (~80 MB of the 1 GB free tier) |
| **Data** | Seasons 1950–2025: Jolpica-F1 statistics, 14,581 chunks from ~2,350 Wikipedia articles |
| **Health** | Production smoke test on v1.4.0: infrastructure 10/10, answers 7/8 (`multi-imola-record` fails when Gemini answers, see the open issues) · weekly encrypted backup verified by a test restore |
| **In progress** | Phase 12 (v1.5.0, agentic RAG: self-correction) is planned, awaiting the plan's merge |
| **Last updated** | 2026-12-04 |

**What v1.4.0 adds:**
- An animated lap on every circuit page: a car drives the 3D track at a speed modelled from its shape, with live speed, lap clock and turn, speed colours and a speed trace.

**What v1.3.0 adds:**
- A daily answer limit: 3 new answers per visitor a day (cached answers are free), with the allowance shown under the chat's input.

**What v1.2.0 adds:**
- Circuit pages: every track on the 2026 calendar in 3D (elevation, numbered turns), with its race, key figures, lap record and history.

**What v1.1.0 adds:**
- A `/season` page: live 2026 standings with team colours and gaps, the next race with a countdown in the visitor's time zone, and decided champions.
- A dark, compact redesign in the spirit of the F1 app; navigation; app icons; link previews.

**What v1.0.0 does:**
- Cited answers to F1 statistics questions (text-to-SQL over five stats views) and history questions (hybrid search with reranking over Wikipedia).
- Follow-ups, corrected false premises, and declined out-of-scope questions.
- A streaming chat UI with local history, copy and feedback.

The full list is in [FEATURES.md](./FEATURES.md#shipped-in-v140).

## Next up

**Phase 12**, agentic RAG: self-correction ([PLAN.md](./PLAN.md#phase-12-v150-agentic-rag-self-correction)): once the plan is merged, start with F12.1, the eval metrics and the baselines. It addresses the two answer-quality issues from the v1.4.0 smoke test (fallback answers cached for 24 hours, and Gemini not finding Imola).

Before shipping a change that affects answers, run the evaluation (`python -m evals run` or `rescore`, judged by one pinned provider) and, after deploying, the production smoke test (`python -m evals smoke`).

---

## Features

Work since v1.0.0. Status: ⬜ planned · 🟡 in progress · 🔍 PR raised · ✅ merged · ⛔ blocked.

### Phase 12: v1.5.0, agentic RAG: self-correction ⬜ planned ([plan](./PLAN.md#phase-12-v150-agentic-rag-self-correction))

| Feature | Branch | PR | Status | Notes |
|---|---|---|---|---|
| F12.1 Eval metrics and baselines | `feature/agent-eval-metrics` | | ⬜ | |
| F12.2 Empty-result recovery | `feature/empty-result-recovery` | | ⬜ | |
| F12.3 Cache only grounded answers | `feature/grounded-answer-cache` | | ⬜ | |
| F12.4 Name lookup tool (conditional) | `feature/lookup-names-tool` | | ⬜ | Built only if F12.2's eval shows it's needed |
| Deploy, smoke test, tag `v1.5.0` | | | ⬜ | |

### Phase 11: v1.4.0 ✅ released 2026-12-04 ([plan](./archive/v1.4.0/PLAN.md))

| Feature | Branch | PR | Status | Notes |
|---|---|---|---|---|
| F11.1 Modelled lap speeds | `feature/lap-speed-model` | #80 | ✅ | `ingestion/circuits/speed.py`: a quasi-steady-state lap (corner speed from the radius, a forward pass for power/grip/drag, a backward pass for braking; elevation ignored) with one `Car` for every circuit, fitted by `python -m circuits --calibrate` (smallest worst error) to the 22 lap records in `circuits/records.py` (copied from the live API, 2026-12-03). Every lap within ±4.8% (RMS 2.8%), top ≈ 334 km/h; each circuit's slowest point at its slowest corner. Layouts schema 2: `lap: {lap_time_ms, speeds_kph}`, the 23 files regenerated (~310 KB); the backend accepts only v2; the smoke test checks the circuit page carries the lap |
| F11.2 Animated lap | `feature/animated-lap` | #81 | ✅ | A Play button (the car waits on the line; never on its own), ×4 or real time. In 3D a stylised cyan F1 car (boxes and wheels, no model file: `src/lib/car.ts`; real proportions drawn 4 track widths long, facing along the track and pitching with the climbs, lit on its own while the track stays unlit) with a fading trail, placed every frame from a ref (`useLapClock`, capped frames so a background tab never jumps it; `Track3D` memoised with stable props); the slow turn stops while it drives. On the 2D plan a `Car2D` overlay. Readout: speed, lap clock, the turn (`Turn 6` within 4 points of the apex, else `Next: Turn 7`). `SpeedTrace`: speed against distance, turn ticks, the car marked, a crosshair readout on hover. The modelled lap time beside the record, and "modelled from the track's shape, not measured". Speed colours (red → amber → pale, switchable, with a scale) on the ribbon and the plan. Turn labels lifted (`LABEL_LIFT`) so the car passes under them. `src/lib/lap.ts` holds the pure parts. Desktop and phone screenshots in the PR |
| Deploy, smoke test, tag `v1.4.0` | | | ✅ | Deployed 2026-12-04; smoke test 10/10 and 7/8, with the bypass (the count stayed at 0); the live Yas Marina page carries the modelled lap. `multi-imola-record` failed on both runs (the second after a redeploy that cleared the cache), freshly answered by Gemini each time (Groq likely rate-limited): not a Phase 11 regression, see the open issues; [release](https://github.com/RChaubey16/apexgpt/releases/tag/v1.4.0) |

### Phase 10: v1.3.0 ✅ released 2026-12-03 ([plan](./archive/v1.3.0/PLAN.md))

| Feature | Branch | PR | Status | Notes |
|---|---|---|---|---|
| F10.1 Daily answer limit (API) | `feature/daily-answer-limit` | #77 | ✅ | `answer_quota` table (migration 0010): HMAC-SHA256 of the IP (IPv6 by /64) under `ANSWER_LIMIT_SECRET`, the UTC day, the count; rows older than 2 days purged on each take. `POST /api/chat` takes one atomically (`INSERT … ON CONFLICT … WHERE used < limit`) after the body validates, gives it back for a cached answer (follow-ups included) or an error; over the limit a 429 `{detail, code: "daily_limit", resets_at}` with `Retry-After` to midnight UTC, before any LLM work. `done` gains `answers_left`; `GET /api/quota` (`RATE_LIMIT_QUOTA`). Fails open if the database is down. `X-Answer-Limit-Bypass` = `ANSWER_LIMIT_BYPASS_TOKEN` (constant-time) for the smoke test, which sends it from the environment and checks `/api/quota` (infrastructure now 10 checks). Production won't start without the secret while the limit is on |
| F10.2 Daily answer limit (chat) | `feature/answer-limit-ui` | #78 | ✅ | "2 of 3 answers left today" under the input (left; the character counter shares the row), read from `GET /api/quota` when a chat opens (`src/lib/quota.ts`) and counted down from each answer's `answers_left`. At 0: the input, Send and starter questions disabled, "You've used today's 3 answers. More at 05:30." (midnight UTC in the visitor's time) and a "Back at 05:30" placeholder; the allowance is read again at the reset. The daily-limit 429 is its own `ChatError` kind (`daily_limit`, with `resetsAt`): the answer shows the same message instead of "try again in N seconds", and the input locks even when the allowance wasn't known. Hidden when it can't be read (no limit, the database down). Chats saved before this load with `answersLeft: null` |
| Deploy, smoke test, tag `v1.3.0` | | | ✅ | Deployed 2026-12-03 with `ANSWER_LIMIT_SECRET` and `ANSWER_LIMIT_BYPASS_TOKEN` set; smoke test 10/10 and 8/8, with the bypass (the count stayed at 0); the live `/api/quota` reads limit 3; [release](https://github.com/RChaubey16/apexgpt/releases/tag/v1.3.0) |

### Phase 9: v1.2.0 ✅ released 2026-11-30 ([plan](./archive/v1.2.0/PLAN.md))

| Feature | Branch | PR | Status | Notes |
|---|---|---|---|---|
| F9.1 Circuit layout data | `feature/circuit-data` | #70 | ✅ | `python -m circuits` (in `ingestion/`) writes `backend/app/circuits/layouts/<circuit_id>.json` for the 23 calendar circuits (~280 KB): GeoJSON outlines (bacinger/f1-circuits, MIT, pinned) + NASA SRTM elevation, every ~10 m; curated official turns (`circuits/corners.py`), reviewed by the user. FastF1 dropped: F1's timing archive now needs an account. Marina Bay reversed and drawn flat; Monaco's start moved |
| F9.2 Circuits endpoint | `feature/circuit-api` | #71 | ✅ | `GET /api/circuits` (the calendar's circuits, in order, with race dates) and `GET /api/circuits/{circuit_id}` (the 3D layout, this season's race, and facts: first GP, races held, top 3 drivers and teams, last 5 winners, wins from pole, the lap record on the current layout via curated `history.py`). Calendar from the season service's cache; facts cached per circuit; works without Jolpica or the database where it can; `RATE_LIMIT_CIRCUITS`. Smoke test: infrastructure now 9 checks |
| F9.3 3D track viewer | `feature/circuit-3d` | #72 | ✅ | `TrackView`: three.js + react-three-fiber (no drei), lazy-loaded (242 KB gz chunk); pale tarmac on a red height curtain, kerbs at the numbered turns, chequered start, DOM turn labels with a "Turn numbers" switch, Reset view. Heights ×3, three-quarter camera, slow turn until touched (none with reduced motion). 2D plan from above on the server, while loading, and without WebGL. Preview at `/dev/track` (development only) |
| F9.4 Circuit pages | `feature/circuit-pages` | #73 | ✅ | `/circuits` (the calendar as cards, the next race marked) and `/circuits/{id}` (the 3D track, the race countdown or date, key figures with the lap record, the history, credits); a "Circuits" header tab; the `/season` next-race card links to its circuit. 23 pages built ahead, unknown ids a real 404 (`src/proxy.ts`); titles and sitemap entries |
| Deploy, smoke test, tag `v1.2.0` | | | ✅ | Deployed 2026-11-30; smoke test 9/9 and 8/8; the live Yas Marina page renders in 3D; [release](https://github.com/RChaubey16/apexgpt/releases/tag/v1.2.0) |

### Phase 8: v1.1.0 ✅ released 2026-11-27 ([plan](./archive/v1.1.0/PLAN.md))

| Feature | Branch | PR | Status | Notes |
|---|---|---|---|---|
| F8.1 App icons and favicons | `feature/app-icons` | #59 | ✅ | Logo = the header's three speed stripes (`frontend/brand/`); `npm run icons` generates the favicon (16/32/48), SVG icon, Apple icon, manifest icons (192/512/maskable) and the API domain's favicon |
| F8.2 Page metadata and social previews | `feature/page-metadata` | #60 | ✅ | Title "ApexGPT: Formula 1 chat assistant"; Open Graph and Twitter cards with a 1200×630 image (`brand/og.svg`); per-page canonical URLs; `robots.txt` and `sitemap.xml`. Needs `NEXT_PUBLIC_SITE_URL` in Coolify (required) |
| F8.3 Current season endpoint | `feature/season-api` | #61 | ✅ | `GET /api/season/current`: standings and the next race (every session, UTC) from Jolpica; cached 10 min, stale data served for up to 24 h when Jolpica is down, 503 otherwise; off-season handled; `RATE_LIMIT_SEASON`. The smoke test checks it (infrastructure now 8 checks) |
| F8.4a Revamp: design system and site header | `feature/revamp-shell` | #62 | ✅ | The "pit wall" direction: slate, tyre-compound colours for status, Archivo (condensed for display); logo and share image recoloured; a shared `SiteHeader` with navigation (hidden until `/season` is live) |
| F8.4b Revamp: the chat screens | `feature/revamp-chat` | #63 | ✅ | Questions as condensed header lines (no bubbles); answers' timing-tower stripe shows their state; starter questions as timing-table rows; blue citations; no caps, italics or skew (a test guards it); white focus rings |
| F8.5 Current season page | `feature/season-page` | #64 | ✅ | `/season`: the next race (countdown, sessions in local time, the next one marked) and two timing towers with gap to the leader and team colour stripes; stale, off-season and error states. Turns on the header navigation and adds `/season` to the sitemap |
| F8.6 Restyle: the F1 app style | `feature/f1-restyle` | #65 | ✅ | Replaces the pit wall look of F8.4a/b and F8.5 (rejected: "all white and big text"): carbon, F1 red, Titillium Web, 14px base, card rows, boxed countdown |
| F8.7 Decided championships on `/season` | `feature/season-champions` | #66 | ✅ | `champions` in `GET /api/season/current` (decided once the leader's margin beats the points left, sprints included; P1 once the season's over); the page announces them and tags their rows. The frontend accepts a response without the field |
| Deploy, smoke test, tag `v1.1.0` | | | ✅ | Deployed 2026-11-27; smoke test 8/8 and 8/8 (`multi-imola-record` passed on a re-run, see the fallback-cache issue); [release](https://github.com/RChaubey16/apexgpt/releases/tag/v1.1.0) |

The MVP's 44 features (F0.1–F7.4) are listed in the [archived PROGRESS.md](./archive/v1.0.0-mvp/PROGRESS.md#feature-checklists).

---

## Open issues

Carried over from the MVP (each tag is the feature where the issue was found). ⭐ = most worth doing next.

### Answer quality
- ⭐ **The answer cache keeps fallback answers for 24 hours.** In the v1.1.0 smoke test, `multi-imola-record` was answered by the OpenRouter fallback while Groq was rate-limited: its SQL found no Imola winners, and that wrong answer was then served from the cache until the backend restarted. Cache fallback answers for a short time (or not at all), or only cache answers whose tools succeeded with rows. *(v1.1.0)*
- ⭐ **Gemini doesn't find Imola.** In the v1.4.0 smoke test, with every answer coming from Gemini, `multi-imola-record` ("Who has won the most races at the circuit where Ayrton Senna died?") failed on two fresh runs: "The statistics database does not contain race results for the Imola Circuit". It passes when Groq answers (expected: Michael Schumacher, 7). Probably the query looks for "Imola" while the circuit is stored under its full name (Autodromo Enzo e Dino Ferrari), and the model doesn't retry. Not yet checked against the SQL it ran. Give the stats views or the prompt circuit aliases (Imola, Monza, Silverstone…), or tell the model to retry an empty circuit lookup with `ILIKE` on the location. *(v1.4.0)*
- ⭐ **No before/after measurement of the F6.3 tuning yet.** The eval judge grades differently by provider: on identical answers, 7 of 54 verdicts changed between Groq (strict) and Gemini (lenient). Runs judged through the fallback chain can't be compared, which is why the judge is now pinned. Re-judge both runs with one pinned provider when its quota allows: `python -m evals rescore <run> --judge-provider groq` on `data/eval/runs/20261126T031244Z-baseline` and `…T034345Z-tuned`. *(F6.3)*
- ⭐ **Fallback "echo".** After a provider switch mid-answer, a model can repeat our flattened tool history as its answer (nemotron answered "I called query_stats with {…}."). `prepare_messages` in `backend/app/llm/client.py` writes other providers' tool calls as "I called X with Y."; rephrase or summarise, and test on all three providers. *(F3.3/F6.3)*
- **Prompt rules not checked live yet.** Two rules from F6.3 haven't been run against a live model:
  - a false premise must be checked with the tools (`trick-hamilton-ferrari-title` once answered from memory);
  - a race missing from the data must be explained, not reported as "data not available" (`trick-monaco-2020`).

  Run `python -m evals run --category trick`. *(F6.3)*
- **The follow-up rewrite can add a name** the conversation didn't contain ("the race director" → "Michael Masi"). Requests that aren't questions ("shorter please") are rewritten like questions. *(F4.2)*
- **Retrieval misses:** "the first ever World Championship race" (no year in the question) and the Indianapolis 500's championship years. Both are still answered correctly end to end, because the LLM picks better search terms. The 1988 season article drops from 5th to 8th after reranking. *(F6.2/F6.3)*
- **Fallback providers' answers** (Gemini flash-lite, nemotron) are less polished than gpt-oss-120b's. Score each provider on the golden set, and revisit the defaults as free tiers change. *(F6)*
- **Entity resolution:**
  - an everyday-word surname in an all-lowercase question isn't found ("pace" for Carlos Pace);
  - an ambiguous name ("Schumacher" alone, with no season) isn't mentioned as ambiguous in the answer. *(F3.4)*
- **Search terms:** words like "explain" or "tell me about" count towards the full-text and article lists. *(F3.6)*

### Capacity and cost
- **Free-tier LLM limits are the real capacity limit.** Groq allows ~8k tokens a minute (~1–2 answers) before fallback, and under pressure an answer can take ~60 s. The server itself handled 40 concurrent answers. *(F6.4/F7.4)*
- **The `query_stats` tool description** is ~6,000 characters, sent with every request that offers the tool. Offer tools only when needed, or shorten it. *(F3.7/F6.3)*

### Operations
- ⭐ **A deploy has a short outage.** Coolify removes the old containers before the new ones are healthy: a few seconds of HTTP 503. The answer cache also starts empty. Deploy outside busy hours, or look at Coolify's rolling updates. *(F7.4)*
- **Migrations run on every backend start.** Keep them additive, or deploy a non-backward-compatible one separately. *(F7.1)*
- **Logs rotate by size, not age** (10 MB × 5). They hold users' questions; add time-based rotation if a time limit is wanted, like feedback's 90 days. *(F4.5/F7.1)*
- **GitHub disables scheduled workflows** after 60 days without commits. If the weekly backup stops, re-enable it under **Actions**. *(F7.3)*

### Behaviour worth knowing (by design, for now)
- **The daily answer limit is per IP address,** so people behind one address (an office, a university, carrier-grade NAT) share the 3 answers, and changing networks gives 3 more. Without `ANSWER_LIMIT_SECRET` (development), the key is random at each start, so counts reset on a restart. *(F10.1)*
- **Turn numbers are curated** (`ingestion/circuits/corners.py`), checked against the Wikimedia Commons maps and by the user. Lower confidence: Spa (its map has 20 turns, the official count is 19), Yas Marina (map unnumbered), Madring (new) and Baku's castle section. A changed layout needs its outline, turns and `LAYOUT_SINCE` year updated together. *(F9.1/F9.2)*
- **Elevation is approximate:** NASA SRTM, smoothed. Marina Bay is drawn flat because the terrain data reads its buildings. *(F9.1)*
- **The docker compose frontend can serve stale CSS** after git switches branches: its dev server's file watcher misses changes on the bind mount. `docker compose restart frontend` fixes it. *(F8.7)*
- **Two browser tabs with the same chat open:** the last save wins. *(F5.4)*
- **The answer cache isn't cleared by a data reload;** entries expire after 24 h. *(F4.4)*
- **Corpus details:** 4 chunks are longer than the embedder's 512 tokens (their ends are only in full-text search), and 39 articles are very short stubs. *(F2.3/F2.4)*
