"""The daily answer limit on real Postgres (F10.1): migration 0010, the atomic
take, refunds, retention, and POST /api/chat counting through the database.

Skipped unless TEST_DATABASE_URL is set (see test_database.py for the warning).
"""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.api.routes.chat import get_orchestrator
from app.main import create_app
from app.quota import PostgresQuotaStore
from tests.conftest import make_settings
from tests.integration import test_f1_schema as f1
from tests.test_chat_api import FakeOrchestrator, frames

pytestmark = pytest.mark.integration

DAY = date(2026, 12, 3)
A, B = "a" * 64, "b" * 64


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    """A freshly migrated, empty schema (whatever ran before), reset afterwards."""
    command.downgrade(f1._alembic_config(), "base")
    command.upgrade(f1._alembic_config(), "head")
    eng = create_engine(
        f1.DATABASE_URL, connect_args={"prepare_threshold": None}, pool_size=10
    )
    yield eng
    eng.dispose()
    command.downgrade(f1._alembic_config(), "base")


@pytest.fixture
def store(engine: Engine) -> PostgresQuotaStore:
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM answer_quota"))
    return PostgresQuotaStore(sessionmaker(bind=engine))


def _rows(engine: Engine) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(
            text("SELECT client_hash, day, used FROM answer_quota ORDER BY day, client_hash")
        )]  # fmt: skip


def test_the_migration_creates_the_table(engine: Engine) -> None:
    inspector = inspect(engine)
    assert "answer_quota" in inspector.get_table_names()
    assert inspector.get_pk_constraint("answer_quota")["constrained_columns"] == [
        "client_hash",
        "day",
    ]
    assert {i["name"] for i in inspector.get_indexes("answer_quota")} == {
        "ix_answer_quota_day"
    }


def test_the_llm_role_cant_read_it(engine: Engine) -> None:
    with engine.connect() as conn:
        granted = conn.execute(
            text(
                "SELECT count(*) FROM information_schema.role_table_grants "
                "WHERE table_name = 'answer_quota' AND grantee = 'apexgpt_llm_reader'"
            )
        ).scalar_one()
    assert granted == 0


def test_take_counts_up_to_the_limit(store: PostgresQuotaStore, engine: Engine) -> None:
    assert [store.take(A, DAY, 3) for _ in range(4)] == [1, 2, 3, None]
    assert store.take(B, DAY, 3) == 1
    assert store.take(A, DAY + timedelta(days=1), 3) == 1  # a new day
    assert store.used(A, DAY) == 3
    assert store.used("c" * 64, DAY) == 0


def test_parallel_takes_never_overshoot(store: PostgresQuotaStore) -> None:
    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda _: store.take(A, DAY, 3), range(30)))

    assert sorted(r for r in results if r is not None) == [1, 2, 3]
    assert results.count(None) == 27
    assert store.used(A, DAY) == 3


def test_refund(store: PostgresQuotaStore) -> None:
    store.take(A, DAY, 3)
    store.take(A, DAY, 3)
    assert store.refund(A, DAY) == 1
    assert store.refund(A, DAY) == 0
    assert store.refund(A, DAY) == 0  # never below zero
    assert store.refund(B, DAY) == 0  # no row: nothing to give back
    assert store.used(A, DAY) == 0


def test_rows_older_than_two_days_are_deleted(
    store: PostgresQuotaStore, engine: Engine
) -> None:
    for days_ago in (0, 1, 2, 3, 10):
        store.take(B, DAY - timedelta(days=days_ago), 3)

    store.take(A, DAY, 3)

    assert {(day, client) for client, day, _ in _rows(engine)} == {
        (DAY - timedelta(days=2), B),
        (DAY - timedelta(days=1), B),
        (DAY, A),
        (DAY, B),
    }


@pytest.mark.parametrize(("client", "used"), [("short", 1), (A, -1)])
def test_the_constraints(
    engine: Engine, store: PostgresQuotaStore, client: str, used: int
) -> None:
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            text("INSERT INTO answer_quota VALUES (:client, :day, :used)"),
            {"client": client, "day": DAY, "used": used},
        )


def test_the_chat_counts_through_the_database(
    store: PostgresQuotaStore, engine: Engine
) -> None:
    app = create_app(
        make_settings(database_url=f1.DATABASE_URL, environment="test",
                      answer_limit_per_day=2, answer_limit_secret="k" * 32,
                      rate_limit_chat="")
    )  # fmt: skip
    app.dependency_overrides[get_orchestrator] = lambda: FakeOrchestrator()
    client = TestClient(app, client=("203.0.113.7", 4242))

    statuses = [
        client.post("/api/chat", json={"question": "q"}).status_code for _ in range(3)
    ]
    quota = client.get("/api/quota").json()

    assert statuses == [200, 200, 429]
    assert (quota["used"], quota["remaining"]) == (2, 0)
    [(client_hash, _, used)] = _rows(engine)
    assert used == 2 and len(client_hash) == 64
    assert "203.0.113.7" not in client_hash


def test_the_answer_comes_through_when_the_database_is_down() -> None:
    app = create_app(
        make_settings(environment="test", answer_limit_per_day=1, rate_limit_chat="")
    )  # make_settings' database is unreachable
    app.dependency_overrides[get_orchestrator] = lambda: FakeOrchestrator()
    client = TestClient(app)

    for _ in range(2):
        response = client.post("/api/chat", json={"question": "q"})
        done = next(d for e, d in frames(response) if e == "done")
        assert done["answers_left"] is None
    assert client.get("/api/quota").status_code == 503
