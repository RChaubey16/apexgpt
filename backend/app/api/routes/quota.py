"""`GET /api/quota`: the visitor's daily answer allowance (F10.1).

Response 200:

    {"limit": 3, "used": 1, "remaining": 2, "resets_at": "2026-12-04T00:00:00Z"}

With no limit (ANSWER_LIMIT_PER_DAY=0): `{"limit": 0, "used": 0,
"remaining": null, "resets_at": null}`. 429 with Retry-After over the per-IP
limit (RATE_LIMIT_QUOTA); 503 when the count can't be read (the chat still
answers then: the limit fails open). Never cached by the browser.
"""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from app.api.routes.chat import get_answer_quota
from app.core.rate_limit import client_key, rate_limit
from app.quota import AnswerQuota, iso_utc

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["quota"])

UNAVAILABLE = "The daily answer count can't be read right now"


class QuotaResponse(BaseModel):
    limit: int
    used: int
    remaining: int | None
    resets_at: str | None


class ErrorResponse(BaseModel):
    detail: str


@router.get(
    "/quota",
    response_model=QuotaResponse,
    responses={429: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
    dependencies=[Depends(rate_limit("quota"))],
)
def read_quota(
    request: Request,
    response: Response,
    quota: Annotated[AnswerQuota, Depends(get_answer_quota)],
) -> QuotaResponse | JSONResponse:
    try:
        current = quota.status(client_key(request))
    except SQLAlchemyError as exc:
        logger.warning("Answer quota unavailable: %s", type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": UNAVAILABLE},
            headers={"Cache-Control": "no-store"},
        )
    response.headers["Cache-Control"] = "no-store"
    return QuotaResponse(
        limit=current.limit,
        used=current.used,
        remaining=current.remaining,
        resets_at=iso_utc(current.resets_at) if current.resets_at else None,
    )
