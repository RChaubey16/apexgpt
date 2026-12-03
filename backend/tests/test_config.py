from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.config import Settings
from tests.conftest import make_settings


def test_defaults() -> None:
    settings = make_settings()

    assert settings.environment == "development"
    assert settings.log_level == "INFO"
    assert settings.cors_origins == ["http://localhost:3000"]
    assert settings.is_production is False


def test_reads_values_from_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENVIRONMENT", "Production")
    monkeypatch.setenv("LOG_LEVEL", "debug")
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000, https://apexgpt.app/")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@db.example.com/apex")
    monkeypatch.setenv("ANSWER_LIMIT_SECRET", "k" * 32)

    settings = Settings(_env_file=None)

    assert settings.environment == "production"
    assert settings.is_production is True
    assert settings.log_level == "DEBUG"
    assert settings.cors_origins == ["http://localhost:3000", "https://apexgpt.app"]


def test_empty_entries_in_cors_list_are_ignored(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000,, ")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost/apex")

    assert Settings(_env_file=None).cors_origins == ["http://localhost:3000"]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("environment", "staging"),
        ("log_level", "VERBOSE"),
        ("cors_origins", ["*"]),
        ("cors_origins", ["not-a-url"]),
        ("cors_origins", ["ftp://example.com"]),
        ("database_connect_timeout", 0),
        ("database_connect_timeout", 61),
    ],
)
def test_invalid_values_fail_fast(field: str, value: object) -> None:
    with pytest.raises(ValidationError):
        make_settings(**{field: value})


# --- DATABASE_URL ---


def test_database_url_is_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)

    with pytest.raises(ValidationError, match="database_url"):
        Settings(_env_file=None)


@pytest.mark.parametrize(
    "raw",
    [
        "postgres://u:p@host:5432/apex",
        "postgresql://u:p@host:5432/apex",
        "postgresql+psycopg://u:p@host:5432/apex",
    ],
)
def test_database_url_normalised_to_psycopg(raw: str) -> None:
    url = make_settings(database_url=raw).database_url.get_secret_value()

    assert url == "postgresql+psycopg://u:p@host:5432/apex"


def test_database_url_keeps_query_params() -> None:
    raw = "postgresql://u:p@ep-x.neon.tech/apex?sslmode=require"

    url = make_settings(database_url=raw).database_url.get_secret_value()

    assert url == "postgresql+psycopg://u:p@ep-x.neon.tech/apex?sslmode=require"


@pytest.mark.parametrize(
    "raw",
    [
        "mysql://u:p@host/apex",
        "sqlite:///apex.db",
        "postgresql://u:p@host",  # no database name
        "postgresql:///apex",  # no host
        "not a url",
    ],
)
def test_invalid_database_url_rejected(raw: str) -> None:
    with pytest.raises(ValidationError):
        make_settings(database_url=raw)


def test_database_password_never_exposed() -> None:
    settings = make_settings(database_url="postgresql://u:s3cret-pw@host/apex")

    assert "s3cret-pw" not in repr(settings)
    assert "s3cret-pw" not in str(settings.model_dump())


def test_invalid_database_url_error_hides_password() -> None:
    with pytest.raises(ValidationError) as exc_info:
        make_settings(database_url="mysql://u:s3cret-pw@host/apex")

    assert "s3cret-pw" not in str(exc_info.value)


def test_embedding_cache_dir_defaults_to_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(
        "EMBEDDING_CACHE_DIR", raising=False
    )  # e.g. exported for corpus tests
    assert make_settings().embedding_cache_dir is None
    assert make_settings(embedding_cache_dir="  ").embedding_cache_dir is None


def test_embedding_cache_dir_is_read_as_a_path(tmp_path: Path) -> None:
    missing = tmp_path / "models"  # created by fastembed on first use
    assert (
        make_settings(embedding_cache_dir=str(missing)).embedding_cache_dir == missing
    )


def test_embedding_cache_dir_must_not_be_a_file(tmp_path: Path) -> None:
    file = tmp_path / "models"
    file.write_text("not a directory")
    with pytest.raises(
        ValidationError, match="EMBEDDING_CACHE_DIR must be a directory"
    ):
        make_settings(embedding_cache_dir=str(file))


def test_onnx_threads_default_to_one(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ONNX_THREADS", raising=False)
    assert make_settings().onnx_threads == 1
    assert make_settings(onnx_threads=4).onnx_threads == 4


@pytest.mark.parametrize("value", [0, 17, -1])
def test_onnx_threads_must_be_between_1_and_16(value: int) -> None:
    with pytest.raises(ValidationError, match="ONNX_THREADS must be between 1 and 16"):
        make_settings(onnx_threads=value)


# --- daily answer limit (F10.1) ---


def test_the_daily_answer_limit_defaults_to_three() -> None:
    settings = Settings(_env_file=None, database_url="postgresql://u:p@h/db")
    assert settings.answer_limit_per_day == 3
    assert settings.answer_limit_secret is None
    assert settings.answer_limit_bypass_token is None
    assert settings.rate_limit_quota == "60/minute;2000/day"


def test_production_needs_the_limit_secret() -> None:
    with pytest.raises(ValidationError, match="ANSWER_LIMIT_SECRET must be set"):
        make_settings(environment="production", answer_limit_per_day=3)
    assert make_settings(
        environment="production", answer_limit_per_day=3, answer_limit_secret="k" * 32
    ).is_production
    # No limit, no secret needed.
    assert make_settings(environment="production", answer_limit_per_day=0)


@pytest.mark.parametrize("field", ["answer_limit_secret", "answer_limit_bypass_token"])
def test_limit_secrets_are_long_enough_and_blank_is_unset(field: str) -> None:
    with pytest.raises(ValidationError, match="at least 32 characters") as caught:
        make_settings(**{field: "short-secret-value"})
    assert "short-secret-value" not in str(caught.value)
    assert getattr(make_settings(**{field: "   "}), field) is None
    value = getattr(make_settings(**{field: f"  {'k' * 32}  "}), field)
    assert value.get_secret_value() == "k" * 32
    assert "k" * 32 not in repr(make_settings(**{field: "k" * 32}))


@pytest.mark.parametrize("value", [-1, 1001])
def test_the_daily_limit_range(value: int) -> None:
    with pytest.raises(ValidationError, match="ANSWER_LIMIT_PER_DAY"):
        make_settings(answer_limit_per_day=value)
