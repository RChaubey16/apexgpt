"""The daily answer limit's rules (F10.1), on an in-memory store."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime

import pytest

from app.quota import AnswerQuota, DailyLimitExceeded, Ticket, iso_utc, next_reset
from tests.quota.fakes import MemoryQuotaStore

SECRET = b"s" * 32
TOKEN = "b" * 40
IP = "203.0.113.7"


class Clock:
    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def quota(limit: int = 3, store=None, clock=None, token=None):  # noqa: ANN001, ANN201
    store = store if store is not None else MemoryQuotaStore()
    clock = clock or Clock(datetime(2026, 12, 3, 18, 30, tzinfo=UTC))
    return AnswerQuota(store, limit, SECRET, token, clock), store, clock


def test_three_answers_then_the_limit() -> None:
    q, _, _ = quota()
    assert [q.take(IP).remaining for _ in range(3)] == [2, 1, 0]

    with pytest.raises(DailyLimitExceeded) as caught:
        q.take(IP)

    assert caught.value.limit == 3
    assert iso_utc(caught.value.resets_at) == "2026-12-04T00:00:00Z"
    assert caught.value.retry_after == 5 * 3600 + 30 * 60  # 18:30 → midnight


def test_visitors_are_counted_apart() -> None:
    q, _, _ = quota(limit=1)
    q.take(IP)
    assert q.take("203.0.113.8").remaining == 0
    assert q.take("2001:db8::1").remaining == 0
    with pytest.raises(DailyLimitExceeded):
        q.take("2001:db8::2")  # the same /64


def test_the_count_resets_at_midnight_utc() -> None:
    q, _, clock = quota(limit=1)
    q.take(IP)
    clock.now = datetime(2026, 12, 3, 23, 59, 59, tzinfo=UTC)
    with pytest.raises(DailyLimitExceeded) as caught:
        q.take(IP)
    assert caught.value.retry_after == 1

    clock.now = datetime(2026, 12, 4, 0, 0, tzinfo=UTC)
    assert q.take(IP).day == date(2026, 12, 4)


def test_the_day_is_utc_whatever_the_clock_zone() -> None:
    from datetime import timedelta, timezone

    india = timezone(timedelta(hours=5, minutes=30))
    # 03:00 on the 4th in India is 21:30 on the 3rd in UTC.
    q, _, _ = quota(clock=Clock(datetime(2026, 12, 4, 3, 0, tzinfo=india)))
    assert q.take(IP).day == date(2026, 12, 3)
    assert next_reset(datetime(2026, 12, 4, 3, 0, tzinfo=india)) == datetime(
        2026, 12, 4, tzinfo=UTC
    )


def test_a_refund_gives_the_answer_back() -> None:
    q, _, _ = quota(limit=1)
    ticket = q.take(IP)
    assert ticket.remaining == 0

    after = q.refund(ticket)

    assert after.remaining == 1
    assert q.take(IP).remaining == 0  # usable again


def test_a_refund_never_goes_below_zero() -> None:
    q, store, _ = quota()
    ticket = q.take(IP)
    q.refund(ticket)
    assert q.refund(ticket).used == 0
    assert store.counts[(ticket.client_hash, ticket.day)] == 0


def test_parallel_takes_never_overshoot() -> None:
    q, _, _ = quota()

    def attempt(_: int) -> bool:
        try:
            q.take(IP)
        except DailyLimitExceeded:
            return False
        return True

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(attempt, range(20)))

    assert results.count(True) == 3


def test_no_limit_counts_nothing() -> None:
    q, store, _ = quota(limit=0)
    assert not q.enabled
    assert all(q.take(IP) is None for _ in range(10))
    assert store.counts == {}
    status = q.status(IP)
    assert (status.limit, status.used, status.remaining, status.resets_at) == (
        0, 0, None, None,
    )  # fmt: skip


def test_an_unreachable_store_lets_the_answer_through(
    caplog: pytest.LogCaptureFixture,
) -> None:
    q, store, _ = quota(limit=1)
    store.failing = True

    assert q.take(IP) is None
    assert q.take(IP) is None  # never a 429 for a database problem
    assert "answering uncounted: OperationalError" in caplog.text
    assert "unreachable" not in caplog.text  # no driver message


def test_a_failed_refund_keeps_the_ticket() -> None:
    q, store, _ = quota()
    ticket = q.take(IP)
    store.failing = True
    assert q.refund(ticket) == ticket


def test_the_status() -> None:
    q, _, _ = quota()
    q.take(IP)
    status = q.status(IP)
    assert (status.limit, status.used, status.remaining) == (3, 1, 2)
    assert iso_utc(status.resets_at) == "2026-12-04T00:00:00Z"
    assert q.status("203.0.113.8").remaining == 3


def test_the_status_never_shows_more_than_the_limit_used() -> None:
    """After ANSWER_LIMIT_PER_DAY is lowered, the counts can be above it."""
    store = MemoryQuotaStore()
    q, _, _ = quota(limit=5, store=store)
    for _ in range(5):
        q.take(IP)
    lowered, _, _ = quota(limit=3, store=store)
    assert lowered.status(IP).remaining == 0
    with pytest.raises(DailyLimitExceeded):
        lowered.take(IP)


@pytest.mark.parametrize(
    ("sent", "bypassed"),
    [
        (TOKEN, True),
        ("b" * 39, False),
        (TOKEN + "x", False),
        ("", False),
        (None, False),
    ],
)
def test_the_bypass_token(sent: str | None, bypassed: bool) -> None:
    q, _, _ = quota(token=TOKEN)
    assert q.bypassed(sent) is bypassed


def test_no_bypass_without_a_configured_token() -> None:
    q, _, _ = quota(token=None)
    assert not q.bypassed(TOKEN)


def test_a_ticket_counts_down() -> None:
    assert Ticket("h" * 64, date(2026, 12, 3), 4, 3).remaining == 0
