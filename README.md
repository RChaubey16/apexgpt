# ApexGPT

A Formula 1 chat assistant. Ask about drivers, teams, circuits, seasons, races, crashes, rivalries and title battles from **1950 to 2025**, and get answers grounded in real data, with sources.

> **Status:** [v1.0.0](https://github.com/RChaubey16/apexgpt/releases/tag/v1.0.0) (the MVP) is live at **https://apexgpt.ruturaj.xyz**. See [docs/PROGRESS.md](docs/PROGRESS.md).

## How it works

ApexGPT uses hybrid retrieval-augmented generation (RAG):

- **Stats questions** ("Who has the most wins at Monza?") are answered with SQL over structured race data from 1950 to 2025.
- **Story questions** ("Explain Abu Dhabi 2021") are answered from curated Wikipedia articles, using vector and full-text search plus a reranker.
- An LLM decides which of the two to use, then writes the answer and cites its sources.

It runs entirely on free models and free-tier services.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Backend | Python, FastAPI, SQLAlchemy, Alembic |
| Database | Postgres + pgvector (Docker locally, Neon in production) |
| Embeddings & reranking | fastembed (ONNX, CPU) |
| LLMs | Free tiers of Groq, Gemini and OpenRouter, through their OpenAI-compatible APIs, falling back in that order |
| Data | [Jolpica-F1](https://github.com/jolpica/jolpica-f1) (stats), Wikipedia (narrative) |
| Tooling | uv, npm, Docker Compose, pre-commit, GitHub Actions |

## Repository layout

```
backend/     FastAPI app: chat API, retrieval, LLM tools
frontend/    Next.js chat UI
ingestion/   Offline pipelines that load the F1 data and the Wikipedia corpus
eval/        Golden question set for evaluating answers
docs/        Plans, data strategy and progress tracker
data/        Downloads, caches and models (git-ignored)
```

## Architecture

```mermaid
flowchart LR
  browser["Browser"]
  web["Frontend<br/>Next.js"]

  subgraph api["API (FastAPI)"]
    orch["Answer orchestrator<br/>follow-ups, entity hints,<br/>answer cache, citation checks"]
    stats["query_stats<br/>SQL guard"]
    knowledge["search_f1_knowledge<br/>hybrid search + reranker<br/>(fastembed, CPU)"]
    feedback["Feedback store"]
    season["Season service<br/>10-minute cache"]
    circuits["Circuit service<br/>3D layouts + facts"]
  end

  llm["LLM providers<br/>Groq → Gemini → OpenRouter"]
  pg[("Postgres + pgvector")]
  jolpica["Jolpica-F1 API"]

  subgraph ingestion["Ingestion (offline)"]
    structured["structured<br/>Jolpica-F1 dump, 1950–2025"]
    narrative["narrative<br/>Wikipedia: fetch, clean,<br/>chunk, embed"]
    circuitgen["circuits<br/>track outlines + terrain<br/>→ layout files"]
  end

  browser -- "pages" --> web
  browser -- "POST /api/chat<br/>(Server-Sent Events)" --> orch
  browser -- "POST /api/feedback" --> feedback
  browser -- "GET /api/season/current" --> season
  browser -- "GET /api/circuits" --> circuits
  orch -- "messages and tools,<br/>streamed replies" --> llm
  orch --> stats
  orch --> knowledge
  orch -- "driver, team and<br/>circuit names" --> pg
  stats -- "SELECT on the stats views<br/>(read-only role)" --> pg
  knowledge -- "vector + full-text search<br/>over Wikipedia chunks" --> pg
  feedback -- "ratings, kept 90 days" --> pg
  season -- "standings, next race" --> jolpica
  circuits -- "the calendar" --> season
  circuits -- "circuit history<br/>(1950–2025)" --> pg
  structured -- "races, results, aliases" --> pg
  narrative -- "chunks and embeddings" --> pg
  circuitgen -- "committed JSON" --> circuits
```

- **Frontend (`frontend/`):** the chat UI, the season page, and the circuit pages with each track in 3D (three.js, loaded only on those pages) and an animated lap at the modelled speeds. The browser calls the API directly (`NEXT_PUBLIC_API_URL`) and reads the chat answer as a stream of Server-Sent Events.
- **Answer orchestrator (`backend/app/answer`):** turns a follow-up into a standalone question, finds the drivers, teams and circuits it names, and gives the LLM two tools. It runs up to 3 tool rounds and 4 tool calls, then streams the answer, keeping only the citations that point to real sources. A repeated question is replayed from an in-memory cache without calling the LLM.
- **`query_stats` (`backend/app/tools/stats.py`):** runs SQL that the LLM writes. Postgres's own parser checks the query against allowlists, the checked tree is turned back into SQL with a row limit, and it runs in a read-only transaction as a role that can only read the four stats views.
- **`search_f1_knowledge` (`backend/app/tools/knowledge.py`):** combines vector, full-text and article-level search with Reciprocal Rank Fusion, reranks the 10 candidates with a cross-encoder, and keeps the top 5 as sources `S1`, `S2`, … The embedding and reranking models (fastembed, ONNX) run on the API's CPU and are built into the production image.
- **LLM providers (`backend/app/llm`):** Groq, Gemini and OpenRouter, all through the OpenAI SDK. If one fails, the next is tried.
- **Postgres + pgvector** stores the race data from 1950 to 2025, name aliases, Wikipedia chunks with their embeddings, feedback, and the daily answer counts. Docker runs it locally; Neon runs it in production.
- **Season service (`backend/app/season`):** fetches the current season's standings and next race live from Jolpica-F1 and caches them for 10 minutes. If Jolpica is down, it serves the last data it fetched. The chat's own data still ends with 2025.
- **Circuit service (`backend/app/circuits`):** a page for each circuit on the calendar. It combines the 3D track layout (JSON files generated offline by `ingestion/circuits` and loaded at startup, with a modelled speed for every point, calibrated against the lap records), the race date from the season service's calendar, and the circuit's history from the database (first Grand Prix, most wins, recent winners, wins from pole, the lap record on the current layout). The history is cached per circuit, since the data ends with 2025.
- **Ingestion (`ingestion/`):** offline pipelines that load the data. The API never writes race data or articles.
- Per-IP rate limits apply to the chat, feedback, season, circuits and quota endpoints. They are kept in memory, because there is one API process.
- **Daily answer limit (`backend/app/quota`):** each visitor gets 3 new answers a day (`ANSWER_LIMIT_PER_DAY`), resetting at midnight UTC. The count is in Postgres, keyed by an HMAC of the IP address (IPv6 by /64), never the address. Answers from the cache and answers that fail are given back. `GET /api/quota` returns the allowance, and the chat's `done` event says how many are left. The chat shows "2 of 3 answers left today" under the input and, once they're used, when more are available in the visitor's own time. If the count can't be reached, the answer goes ahead.

### A question's life

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  participant L as LLM providers
  participant P as Postgres

  B->>A: POST /api/chat {question, history}
  A->>A: check the rate limit and the body
  A->>P: take one of today's answers (429 at the daily limit)
  opt history sent
    A->>L: rewrite the follow-up as a standalone question
    A-->>B: question event
  end
  alt question in the answer cache
    A-->>B: replay the recorded events (no LLM, no tools)
    A->>P: give the answer back (cached answers are free)
  else new question
    A->>P: find the drivers, teams and circuits named
    loop until the model answers (at most 3 tool rounds and 4 calls)
      A->>L: question, name hints and the tool definitions
      L-->>A: tool calls
      alt query_stats
        A->>A: validate the SQL against the allowlists
        A->>P: read-only SELECT on the stats views
        A-->>B: tool and table events
      else search_f1_knowledge
        A->>P: vector + full-text search, 10 candidates
        A->>A: rerank and keep the top 5 as S1 to S5
        A-->>B: tool event
      end
    end
    A->>L: the tool results
    L-->>A: the answer, streamed
    A-->>B: token and citation events
  end
  A-->>B: done {provider, model, sources, cached}
```

The answer streams as it is written. A citation marker is held back until it is complete, then normalised to `[S3]` or dropped if it names no source, so the UI never shows a citation without its source. When a tool fails (for example, the SQL is rejected or the database is down), the error goes back to the LLM as a message it can act on, and the answer is not cached. The API returns an `error` event only when no provider can answer.

## Local setup

### Prerequisites

- Docker with Docker Compose
- Python 3.12+ and [uv](https://docs.astral.sh/uv/)
- Node.js 22+
- A free [Groq API key](https://console.groq.com/keys). Gemini and OpenRouter keys are optional and add fallbacks.

### 1. Clone and configure

```bash
git clone https://github.com/RChaubey16/apexgpt.git
cd apexgpt
cp .env.example .env
```

In `.env`, set at least:

- `GROQ_API_KEY`
- the passwords: the `POSTGRES_PASSWORD` and read-only password must match the database URLs below them
- `WIKI_USER_AGENT`, a client name with your contact details (Wikipedia requires it)

### 2. Start the stack

```bash
docker compose up --build
```

This starts Postgres, the backend and the frontend with hot reload, and runs the database migrations.

| Service | URL |
|---|---|
| Chat UI | http://localhost:3000 |
| API (interactive docs at `/docs`) | http://localhost:8000 |

### 3. Load the data

A fresh clone has an empty database. In a second terminal:

```bash
# Let the LLM's read-only database role log in
(cd backend && uv sync && uv run python -m app.db.readonly_role)

cd ingestion
uv sync

# Structured F1 data, 1950–2025 (about 10 seconds)
uv run python -m structured

# Wikipedia corpus: select, fetch, clean, chunk, embed
uv run python -m narrative.select
uv run python -m narrative --selection   # about 4 hours; resumable
uv run python -m narrative.clean
uv run python -m narrative.chunk
uv run python -m narrative.embed         # about 20–40 minutes
```

Stats questions work as soon as the structured data is loaded. The Wikipedia fetch is slow on purpose, because requests are sent one at a time to follow Wikipedia's API rules. To skip it, copy `data/wikipedia/` from a machine that already has it.

### Running tests

```bash
cd backend && uv run pytest        # backend unit tests
cd ingestion && uv run pytest      # ingestion unit tests
cd frontend && npm ci && npm test  # frontend tests
```

To evaluate answers against the golden question set in `eval/` (uses LLM quota; select questions while iterating):

```bash
cd backend
uv run python -m evals run --category stats   # results and a report in data/eval/runs/
uv run python -m evals retrieval              # retrieval-only check, no LLM
```

Load and cold-start tests (production image, stub LLM, no quota): see [backend/loadtest/README.md](backend/loadtest/README.md).

To run the backend outside Docker: `cd backend && uv run uvicorn app.main:create_app --factory --reload`. For the frontend, see [frontend/README.md](frontend/README.md).

## Deployment

Production runs on a VPS with Coolify ([docker-compose.prod.yml](docker-compose.prod.yml)) and a Neon database. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Contributing

- Create one `feature/<name>` branch from `main` per change, and open a pull request against `main`.
- Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, …).
- Install the hooks with `uv tool install pre-commit`, then `(cd frontend && npm ci) && pre-commit install`. CI runs lint, tests and Docker builds on every pull request.

## Documentation

- [Progress](docs/PROGRESS.md): current status, features in progress, open issues
- [Plan](docs/PLAN.md): the features being built now (none yet; the next phase is planned there)
- [Features](docs/FEATURES.md): what shipped in v1.0.0 and what's planned
- [Deployment](docs/DEPLOYMENT.md): Coolify, Neon, backups and the smoke test
- [Data strategy](docs/DATA-STRATEGY.md): what data is stored and why
- [Workflow](docs/WORKFLOW.md): branches, PRs and the feature checklist
- [v1.0.0 MVP archive](docs/archive/v1.0.0-mvp/): the MVP plan, its progress tracker, Decision Log and Session Log

## Data attribution

Narrative content comes from [Wikipedia](https://www.wikipedia.org/) articles, licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Structured data comes from [Jolpica-F1](https://github.com/jolpica/jolpica-f1), which is free for non-commercial use.
