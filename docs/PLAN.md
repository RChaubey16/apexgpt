# ApexGPT: Plan

The features being built now. Each is one branch and one PR, built one at a time ([WORKFLOW.md](./WORKFLOW.md)); progress is tracked in [PROGRESS.md](./PROGRESS.md#features).

Earlier plans are archived: Phase 11 (v1.4.0) in [archive/v1.4.0/PLAN.md](./archive/v1.4.0/PLAN.md), Phase 10 (v1.3.0) in [archive/v1.3.0/PLAN.md](./archive/v1.3.0/PLAN.md), Phase 9 (v1.2.0) in [archive/v1.2.0/PLAN.md](./archive/v1.2.0/PLAN.md), Phase 8 (v1.1.0) in [archive/v1.1.0/PLAN.md](./archive/v1.1.0/PLAN.md), and the MVP's in [archive/v1.0.0-mvp/](./archive/v1.0.0-mvp/).

---

## Phase 12: v1.5.0, agentic RAG: self-correction

ApexGPT is already agentic RAG: the model chooses between `query_stats` and `search_f1_knowledge`, sees each result, and can call again (`app/answer/orchestrator.py`: up to 3 rounds and 4 tool calls, then one last turn without tools). This phase makes that loop **correct itself** when a step finds nothing, and stops the cache from keeping answers that didn't find anything.

**Goal:**
- When a stats query returns no rows because a name didn't match, the answer recovers and finds the data, whichever provider writes it. The v1.4.0 smoke test failure (`multi-imola-record` on Gemini) passes.
- An answer that didn't find its data is not cached, so a wrong answer can't be served for 24 hours.
- Every change is measured against the golden set (100 questions) before and after, judged by one pinned provider.

**Out of scope:**
- An LLM reviewing or grading answers (a second model call per answer): the free tiers' token budgets can't carry it (see "Facts checked").
- Splitting comparison questions into planned sub-queries: it belongs with the comparison features in [FEATURES.md](./FEATURES.md#planned).
- More rounds or tool calls by default, and new providers or models.

**Done when:**
- F12.2's and F12.3's eval runs are no worse than the baseline overall, and better on the questions that hit an empty result;
- v1.5.0 is deployed and the production smoke test passes 8/8 (on whichever provider answers);
- the release is tagged.

| ID | Branch | Scope | Commit message |
|---|---|---|---|
| F12.1 | `feature/agent-eval-metrics` | **Measure the loop.** Each eval answer records how the loop went: rounds used, tool calls, stats queries that returned no rows, whether a later query in the same answer returned rows (a recovery), and whether it ran out of rounds. The run report adds a section with these per provider and per category. Then two **baseline runs** of `main` on the golden set, one answered by Groq and one by Gemini, both judged by the same pinned provider, kept in `data/eval/runs/` and summarised in PROGRESS.md. Tests: the metrics from recorded tool calls, and the report section | `feat: record the answer loop's rounds and empty results in evals` |
| F12.2 | `feature/empty-result-recovery` | **Recover from an empty stats query.** When `query_stats` returns 0 rows, the tool result says so and suggests a fix, with no extra LLM call: the string literals in the validated SQL (from the parse tree `sql_guard` already builds) are looked up in the entity index (F3.4, with its circuit aliases), and each match is named with the value to use, e.g. `0 rows. 'Imola' is the circuit "Autodromo Enzo e Dino Ferrari" (circuit_name; circuit_locality 'Imola').` With no match, a short generic note (check the names, the view, the years). The round budget leaves room for that retry (see the open questions). Eval run on both providers against F12.1's baselines. Tests: the hint for circuits, drivers and teams, no hint when nothing matches, literals in `LIKE`/`IN`, and the orchestrator recovering in a scripted two-query answer | `feat: suggest names when a stats query finds no rows` |
| F12.3 | `feature/grounded-answer-cache` | **Cache only answers that found their data.** Today every answer whose tool calls didn't error is cached for 24 hours, including one built on an empty query. An answer is cached only when every tool call worked, the last stats query (if any) returned rows, and the answer used at least one tool. Answers written by a fallback provider are cached for a shorter time (`ANSWER_CACHE_FALLBACK_TTL_SECONDS`, see the open questions). Closes the ⭐ fallback-cache issue. Tests: each rule, the shorter TTL, and a recovered answer (empty, then rows) still being cached | `feat: cache only answers grounded in tool results` |
| F12.4 | `feature/lookup-names-tool` | **Conditional, decided after F12.2's eval.** A `lookup_names` tool: the model gives names (`"Imola"`, `"Prost"`) and gets back the stored drivers, teams and circuits that match, with the values the views use, so it can look a name up before writing SQL rather than after a query fails. Built only if F12.2's runs still show name misses that a lookup would have caught; it costs a tool definition in every request and possibly a round. Tests: lookups by every alias kind, unknown and ambiguous names, the tool's limits | `feat: add a name lookup tool for the answer loop` |

**After F12.3 (or F12.4):** deploy, run the smoke test, and tag `v1.5.0` with a GitHub Release.

### Decided

Settled with the user (2026-12-04):
- **"Agentic RAG" here means self-correction** in the loop that exists, not a new architecture: recovering from empty results, a name lookup if it's still needed, and caching only grounded answers. Splitting comparison questions waits for the comparison features.
- **Measured, not assumed:** a baseline first (F12.1), and each change compared with it on the same golden set with the same pinned judge. This also closes the ⭐ "no before/after measurement" issue's method, for this phase onwards.

Also decided:
- **Fixes go in tool results, not the prompt.** The prompt already says "if a query returns no rows, check the names (circuit_locality holds the town, e.g. Imola)", and Gemini didn't follow it in the v1.4.0 smoke test. A hint in the tool result sits next to the failure, with the exact value to use.
- **No extra LLM calls per answer** in F12.2 and F12.3: the hint and the cache rules are deterministic.
- **F12.4 is conditional:** a new tool costs tokens on every request, so it's built only if F12.2's numbers show it's needed. If it isn't, the phase is released after F12.3.

### Facts checked while planning (2026-12-04)

- **The loop** (`orchestrator.py`): `MAX_ROUNDS = 3`, `MAX_TOOL_CALLS = 4`, then a last request without tools. Every tool outcome, errors included, goes back to the model.
- **Why Imola fails:** the question ("the circuit where Ayrton Senna died") never names Imola. Entity hints (F3.4) are made from the question only, so the name the model learns from the knowledge search in round 1 gets no hint when it writes SQL in round 2. The golden SQL uses `circuit_name = 'Autodromo Enzo e Dino Ferrari'`.
- **The entity index already knows circuit aliases** (`circuit_aliases` in `app/retrieval/entities.py`: the ref, the name, the locality, the name without generic words), and drivers' and teams' names.
- **Caching** (`_cacheable`): an answer is cached when every tool was available and every call returned without an error. An empty result isn't an error, so the wrong Imola answer was cacheable.
- **Token budget:** Groq's free tier allows ~8,000 tokens a minute for gpt-oss-120b, and an answer is ~2 requests of 2–3.5k prompt tokens. In both v1.4.0 smoke runs every answer came from Gemini. Each extra round costs ~3k tokens.
- **The eval** (`python -m evals run`) can answer with one provider (`--provider`) and judge with another (`--judge-provider`). The golden set has 100 questions in 9 categories.

### Known limits

- The hint only helps when the model's name matches something in the entity index. A wrong name that matches nothing still gets only the generic note.
- Evals on free tiers are slow and can't be repeated often: a full run per provider takes most of a day's quota.

### Open questions

To settle when each feature starts:
- **F12.1:** a full 100-question run per provider, or a subset (stats, multi-hop, trick and follow-up questions, where SQL matters)? Which provider judges?
- **F12.2:** does a recovery fit in 3 rounds (search, empty query, retried query, then the answer), or should an empty result grant one extra round? To be read from F12.1's metrics (how often answers run out of rounds).
- **F12.3:** the fallback answers' TTL (1 hour? not cached at all?), and whether an answer that says it couldn't find something should ever be cached.
- **F12.4:** whether to build it, from F12.2's eval.
