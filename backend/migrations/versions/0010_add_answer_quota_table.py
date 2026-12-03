"""Add the daily answer limit's table (F10.1).

One row per visitor per UTC day: a keyed hash of the IP address (never the
address), the day and how many new answers were given. Rows older than 2 days
are deleted (app/quota). Not granted to the LLM's read-only role.

Mirrors app/db/models/answer_quota.py; test_migration_matches_models fails if
the two drift apart.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | Sequence[str] | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "answer_quota",
        sa.Column("client_hash", sa.Text(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("used", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "length(client_hash) = 64",
            name=op.f("ck_answer_quota_client_hash_length"),
        ),
        sa.CheckConstraint("used >= 0", name=op.f("ck_answer_quota_used_not_negative")),
        sa.PrimaryKeyConstraint("client_hash", "day", name=op.f("pk_answer_quota")),
    )
    op.create_index("ix_answer_quota_day", "answer_quota", ["day"])


def downgrade() -> None:
    op.drop_index("ix_answer_quota_day", table_name="answer_quota")
    op.drop_table("answer_quota")
