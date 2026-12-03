"""The daily answer limit's counts (F10.1): how many new answers one visitor
has had on one UTC day.

The visitor is stored only as a keyed hash of their IP address (HMAC-SHA256
with ANSWER_LIMIT_SECRET; IPv6 grouped by /64, see app/quota), never the
address itself. Rows older than RETENTION_DAYS are deleted (app/quota).
"""

from datetime import date

from sqlalchemy import CheckConstraint, Date, Index, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

CLIENT_HASH_CHARS = 64  # a SHA-256 digest in hex


class AnswerQuota(Base):
    __tablename__ = "answer_quota"
    __table_args__ = (
        CheckConstraint(
            f"length(client_hash) = {CLIENT_HASH_CHARS}", name="client_hash_length"
        ),
        CheckConstraint("used >= 0", name="used_not_negative"),
        # The retention purge deletes by day (the primary key starts with the hash).
        Index("ix_answer_quota_day", "day"),
    )

    client_hash: Mapped[str] = mapped_column(Text, primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    used: Mapped[int] = mapped_column(Integer)
