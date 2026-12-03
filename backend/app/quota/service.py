"""The daily answer limit (F10.1): ANSWER_LIMIT_PER_DAY new answers per
visitor per UTC day, counted in Postgres.

    ticket = quota.take(host)    # before any LLM work; raises DailyLimitExceeded
    ...                          # answer
    quota.refund(ticket)         # if the answer came from the cache or failed

- **Atomic:** one `INSERT … ON CONFLICT … DO UPDATE … WHERE used < limit`, so
  parallel requests from one visitor can't go over the limit.
- **Fails open:** if the database can't be reached, the answer goes ahead
  uncounted and the error is logged; the limit never takes the chat down.
- **Resets at midnight UTC,** the same moment for everyone.
- **Retention:** each take deletes rows older than RETENTION_DAYS in the same
  transaction (an indexed DELETE; the database is awake for the insert anyway).
- **Bypass:** a request carrying BYPASS_HEADER with ANSWER_LIMIT_BYPASS_TOKEN
  (the production smoke test) isn't counted. Compared in constant time.
"""

import hmac
import logging
import math
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Protocol

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.quota.keys import client_hash

logger = logging.getLogger(__name__)

RETENTION_DAYS = 2
BYPASS_HEADER = "X-Answer-Limit-Bypass"


def utc_now() -> datetime:
    return datetime.now(UTC)


def next_reset(now: datetime) -> datetime:
    """The next midnight UTC after `now`."""
    today = now.astimezone(UTC).date()
    return datetime.combine(today + timedelta(days=1), time(), tzinfo=UTC)


def iso_utc(moment: datetime) -> str:
    """'2026-12-04T00:00:00Z'"""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class DailyLimitExceeded(Exception):
    def __init__(self, limit: int, resets_at: datetime, retry_after: int) -> None:
        super().__init__(f"daily answer limit of {limit} reached")
        self.limit = limit
        self.resets_at = resets_at
        self.retry_after = retry_after


@dataclass(frozen=True)
class Ticket:
    """One answer taken from a visitor's allowance."""

    client_hash: str
    day: date
    used: int  # this visitor's answers today, this one included
    limit: int

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.used)


@dataclass(frozen=True)
class QuotaStatus:
    limit: int  # 0 = no limit
    used: int
    remaining: int | None  # None when there's no limit
    resets_at: datetime | None  # None when there's no limit


class QuotaStore(Protocol):
    def take(self, client: str, day: date, limit: int) -> int | None:
        """Count one answer unless `limit` is reached: the new count, or None
        when the visitor is at the limit."""

    def refund(self, client: str, day: date) -> int:
        """Give one answer back (never below 0): the new count."""

    def used(self, client: str, day: date) -> int:
        """The visitor's answers on `day`."""


_TAKE = text(
    "INSERT INTO answer_quota (client_hash, day, used) VALUES (:client, :day, 1) "
    "ON CONFLICT (client_hash, day) DO UPDATE SET used = answer_quota.used + 1 "
    "WHERE answer_quota.used < :limit "
    "RETURNING used"
)
_PURGE = text("DELETE FROM answer_quota WHERE day < :oldest")
_REFUND = text(
    "UPDATE answer_quota SET used = used - 1 "
    "WHERE client_hash = :client AND day = :day AND used > 0 "
    "RETURNING used"
)
_USED = text("SELECT used FROM answer_quota WHERE client_hash = :client AND day = :day")


class PostgresQuotaStore:
    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._session_factory = session_factory

    def take(self, client: str, day: date, limit: int) -> int | None:
        with self._session_factory() as session:
            used = session.execute(
                _TAKE, {"client": client, "day": day, "limit": limit}
            ).scalar_one_or_none()
            purged = session.execute(
                _PURGE, {"oldest": day - timedelta(days=RETENTION_DAYS)}
            ).rowcount
            session.commit()
        if purged:
            logger.info("Answer quota purged: %d rows", purged)
        return used

    def refund(self, client: str, day: date) -> int:
        with self._session_factory() as session:
            used = session.execute(
                _REFUND, {"client": client, "day": day}
            ).scalar_one_or_none()
            session.commit()
        return used or 0

    def used(self, client: str, day: date) -> int:
        with self._session_factory() as session:
            used = session.execute(
                _USED, {"client": client, "day": day}
            ).scalar_one_or_none()
        return used or 0


class AnswerQuota:
    def __init__(
        self,
        store: QuotaStore,
        limit: int,
        secret: bytes,
        bypass_token: str | None = None,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._store = store
        self.limit = limit
        self._secret = secret
        self._bypass_token = bypass_token
        self._clock = clock

    @property
    def enabled(self) -> bool:
        return self.limit > 0

    def bypassed(self, token: str | None) -> bool:
        """Whether a request's BYPASS_HEADER value skips the limit."""
        if not token or not self._bypass_token:
            return False
        return hmac.compare_digest(token.encode(), self._bypass_token.encode())

    def take(self, host: str) -> Ticket | None:
        """Take one answer for the visitor at `host`. None when it isn't counted
        (no limit, or the database failed). Raises DailyLimitExceeded."""
        if not self.enabled:
            return None
        now = self._clock()
        client, day = client_hash(self._secret, host), now.astimezone(UTC).date()
        try:
            used = self._store.take(client, day, self.limit)
        except SQLAlchemyError as exc:
            # The error class only: driver messages can include host details.
            logger.warning(
                "Answer quota unavailable; answering uncounted: %s",
                type(exc).__name__,
                extra={"event": "answer_quota_error", "error_type": type(exc).__name__},
            )
            return None
        if used is None:
            resets_at = next_reset(now)
            retry_after = max(1, math.ceil((resets_at - now).total_seconds()))
            logger.warning(
                "Daily answer limit reached (%d)",
                self.limit,
                extra={"event": "daily_limit", "limit": self.limit,
                       "retry_after": retry_after},
            )  # fmt: skip
            raise DailyLimitExceeded(self.limit, resets_at, retry_after)
        return Ticket(client, day, used, self.limit)

    def refund(self, ticket: Ticket) -> Ticket:
        """Give the ticket's answer back; the ticket after the refund (the same
        one, with its count, if the database failed)."""
        try:
            used = self._store.refund(ticket.client_hash, ticket.day)
        except SQLAlchemyError as exc:
            logger.warning(
                "Answer quota refund failed: %s",
                type(exc).__name__,
                extra={"event": "answer_quota_error", "error_type": type(exc).__name__},
            )
            return ticket
        return Ticket(ticket.client_hash, ticket.day, used, ticket.limit)

    def status(self, host: str) -> QuotaStatus:
        """The visitor's allowance today. Raises SQLAlchemyError."""
        if not self.enabled:
            return QuotaStatus(limit=0, used=0, remaining=None, resets_at=None)
        now = self._clock()
        day = now.astimezone(UTC).date()
        used = min(self._store.used(client_hash(self._secret, host), day), self.limit)
        return QuotaStatus(self.limit, used, self.limit - used, next_reset(now))
