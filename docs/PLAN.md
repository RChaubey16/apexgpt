# ApexGPT: Plan

The features being built now. Each is one branch and one PR, built one at a time ([WORKFLOW.md](./WORKFLOW.md)); progress is tracked in [PROGRESS.md](./PROGRESS.md#features).

Earlier plans are archived: Phase 9 (v1.2.0) in [archive/v1.2.0/PLAN.md](./archive/v1.2.0/PLAN.md), Phase 8 (v1.1.0) in [archive/v1.1.0/PLAN.md](./archive/v1.1.0/PLAN.md), and the MVP's in [archive/v1.0.0-mvp/](./archive/v1.0.0-mvp/).

---

## Phase 10: v1.3.0, a daily answer limit

**Goal:**
- Each visitor gets **3 new answers a day**, counted per IP address, to keep the free LLM tiers from being used up by a few people.
- The chat shows how many answers are left today, and when more are available once they're used up.

**Out of scope:**
- Accounts, sign-ins or paid tiers: the IP address is the only key.
- CAPTCHAs, and stopping someone who changes IP (a VPN or another network) to get more answers.
- Changes to the other endpoints' limits (feedback, season, circuits).

**Done when:**
- v1.3.0 is deployed with the limit on;
- the production smoke test passes;
- the release is tagged.

| ID | Branch | Scope | Commit message |
|---|---|---|---|
| F10.1 | `feature/daily-answer-limit` | **The limit in the API.** A new `answer_quota` table (one Alembic migration): a keyed hash of the IP (HMAC-SHA256 with `ANSWER_LIMIT_SECRET`, never the IP itself), the UTC day and a count; rows older than 2 days are deleted. `ANSWER_LIMIT_PER_DAY` (default 3, 0 turns it off). `POST /api/chat` takes one answer atomically before answering (one `INSERT … ON CONFLICT … WHERE count < limit`, so parallel requests can't overshoot) and gives it back if the answer came from the cache or ended in an error. Over the limit: 429 with `{"detail": …, "code": "daily_limit", "resets_at": …}` and `Retry-After` until midnight UTC, before any LLM work. The `done` event gains `answers_left`; `GET /api/quota` returns `{limit, used, remaining, resets_at}`. The smoke test sends a secret header (`ANSWER_LIMIT_BYPASS_TOKEN`, compared in constant time) that skips the limit. Tests: counting, the reset, refunds, parallel requests, the bypass, IPv6 grouping, the limit turned off | `feat: limit each visitor to 3 new answers a day` |
| F10.2 | `feature/answer-limit-ui` | **The limit in the chat.** A small "2 of 3 answers left today" line by the input, read from `GET /api/quota` when the page loads and updated from each answer's `answers_left`. At 0, the input and starter questions are disabled, with "You've used today's 3 answers. More at 05:30" (midnight UTC in the visitor's local time). The daily-limit 429 is shown differently from the per-minute one. Desktop and phone screenshots in the PR | `feat: show the daily answer allowance in the chat` |

**After F10.2:** set `ANSWER_LIMIT_SECRET` and `ANSWER_LIMIT_BYPASS_TOKEN` in Coolify (and the token for the smoke test), deploy, run the smoke test, and tag `v1.3.0` with a GitHub Release.

### Decided

Settled with the user (2026-11-30):
- **3 answers a day per IP address,** resetting at **midnight UTC** (the same moment for everyone; the chat shows it in local time).
- **Only new LLM answers count.** A cached answer and an answer that fails with an error are free. A declined, off-topic question counts, because it uses the LLM.
- **The counts are kept in Postgres,** so a deploy or restart doesn't reset them. IP addresses are stored only as a keyed hash.
- **Numbering:** this is Phase 10 (v1.3.0); the animated lap moves to Phase 11 (v1.4.0).

Also decided:
- **IPv6 addresses are grouped by their /64 prefix,** because one device can use many addresses in its /64.
- **If the quota table can't be reached, the answer goes ahead** and the error is logged: the limit never takes the chat down.
- **The existing per-minute limit stays** (`RATE_LIMIT_CHAT`, 6 a minute) to stop bursts.
- **Two features:** the API first (F10.1), then the chat (F10.2).
- **F10.1, settled with the user (2026-12-03):** a cached answer is free even when a follow-up's rewrite used the LLM first. One rule: a cached answer never counts.
- **Also in F10.1:** an answer the visitor walks away from mid-stream still counts (the LLM ran). The backend refuses to start in production without `ANSWER_LIMIT_SECRET` while the limit is on; elsewhere a random key is used. `GET /api/quota` has its own per-minute limit (`RATE_LIMIT_QUOTA`), and the smoke test gains an infrastructure check for it (10 checks).

### Facts checked while planning (2026-11-30)

- **A per-IP limit already exists** (`app/core/rate_limit.py`, F4.4): `RATE_LIMIT_CHAT = "6/minute;100/day"`. Its counts are in memory (one uvicorn worker) and reset on every restart, and its "day" is a rolling 24 hours. The key is the visitor's IP, which uvicorn takes from X-Forwarded-For only from trusted proxies.
- **The `done` event already says whether an answer was cached** (`cached`).
- **The production smoke test asks 8 questions** through `POST /api/chat`, so it needs the bypass.

### Known limits

- **People who share an IP share the 3 answers:** an office, a university, or a mobile network behind carrier-grade NAT.
- **Changing IP** (a VPN or mobile data) gives someone 3 more.

### Open questions

None left. F10.2's were settled with the user (2026-12-03):
- **Wording:** the plan's. "2 of 3 answers left today"; at 0, "You've used today's 3 answers. More at 05:30.", with "Back at 05:30" as the input's placeholder. The time is in the visitor's own zone and clock style.
- **Placement:** under the input, on the left, on desktop and phone alike, sharing its row with the character counter.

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

### Facts checked while planning (2026-11-30)

- **Each layout already has what the model needs:** the centre line every ~10 m (from which corner radii follow), the official length and the turns (F9.1).
- **Lap records on the current layouts exist for 22 circuits** (`GET /api/circuits/{id}`, F9.2), from 1:05.619 (Red Bull Ring) to 1:44.701 (Spa). Madring has none (first raced in 2026).

### Open questions (settled when F11.2 starts)

- **F11.2:**
  - Playback speed: real time (a lap takes 1:05–1:47), sped up (e.g. ×4), or a choice.
  - Starting: automatically when the page opens, or on a button press.
  - Camera: the current orbit view with the car moving through it, or a chase camera following the car.
  - Extras: the track coloured by speed (a heat map); a small speed-trace chart under the track; the modelled lap time beside the real lap record.
