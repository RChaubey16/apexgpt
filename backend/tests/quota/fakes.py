"""An in-memory QuotaStore with the Postgres store's semantics (F10.1)."""

import threading
from datetime import date

from sqlalchemy.exc import OperationalError


class MemoryQuotaStore:
    def __init__(self) -> None:
        self.counts: dict[tuple[str, date], int] = {}
        self.failing = False
        self._lock = threading.Lock()

    def _check(self) -> None:
        if self.failing:
            raise OperationalError("SELECT 1", {}, Exception("unreachable"))

    def take(self, client: str, day: date, limit: int) -> int | None:
        self._check()
        with self._lock:
            used = self.counts.get((client, day), 0)
            if used >= limit:
                return None
            self.counts[(client, day)] = used + 1
            return used + 1

    def refund(self, client: str, day: date) -> int:
        self._check()
        with self._lock:
            used = max(0, self.counts.get((client, day), 0) - 1)
            if (client, day) in self.counts:
                self.counts[(client, day)] = used
            return used

    def used(self, client: str, day: date) -> int:
        self._check()
        return self.counts.get((client, day), 0)
