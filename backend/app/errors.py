"""Contract error envelope and safe FastAPI exception handlers."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)

NO_STORE_HEADERS = {
    "Cache-Control": "no-store, max-age=0",
    "Pragma": "no-cache",
}

_STATUS_CODE_MAP: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
    500: "INTERNAL_SERVER_ERROR",
    501: "NOT_IMPLEMENTED",
    503: "SERVICE_UNAVAILABLE",
}


class AppError(Exception):
    """Base structured application error serialized into the API contract envelope."""

    def __init__(
        self,
        *,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


class ConfigurationError(AppError):
    """Raised when a dependent subsystem is invoked without required configuration."""

    def __init__(
        self,
        message: str,
        *,
        service: str,
        missing: list[str] | None = None,
    ) -> None:
        details: dict[str, Any] = {"service": service}
        if missing:
            details["missing"] = missing
        super().__init__(
            status_code=503,
            code="SERVICE_UNAVAILABLE",
            message=message,
            details=details,
        )


class ServiceUnavailableError(AppError):
    """Raised when an external dependency (database or AI upstream) is unreachable."""

    def __init__(
        self,
        message: str,
        *,
        service: str,
        extra_details: dict[str, Any] | None = None,
    ) -> None:
        details: dict[str, Any] = {"service": service}
        if extra_details:
            details.update(extra_details)
        super().__init__(
            status_code=503,
            code="SERVICE_UNAVAILABLE",
            message=message,
            details=details,
        )


class UnauthenticatedError(AppError):
    """Raised when caller credentials (JWT or X-Device-Secret) are missing or invalid."""

    def __init__(
        self,
        message: str = "Authentication is required.",
        *,
        code: str = "UNAUTHENTICATED",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=401, code=code, message=message, details=details)


class ForbiddenError(AppError):
    """Raised when an authenticated principal lacks authorization for a site or action."""

    def __init__(
        self,
        message: str = "You do not have permission to perform this action.",
        *,
        code: str = "FORBIDDEN",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=403, code=code, message=message, details=details)


class NotFoundError(AppError):
    """Raised when a requested resource does not exist in the authorized site."""

    def __init__(
        self,
        message: str = "Requested resource was not found.",
        *,
        code: str = "NOT_FOUND",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=404, code=code, message=message, details=details)


class ConflictError(AppError):
    """Raised on idempotency mismatch, state transition conflict, or invariant lock."""

    def __init__(
        self,
        message: str = "The operation conflicts with current resource state.",
        *,
        code: str = "CONFLICT",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=409, code=code, message=message, details=details)


class DomainValidationError(AppError):
    """Raised when domain/business rules reject an otherwise well-formed request."""

    def __init__(
        self,
        message: str = "Request violates domain validation rules.",
        *,
        code: str = "VALIDATION_ERROR",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=422, code=code, message=message, details=details)


def build_error_payload(
    *,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the canonical error envelope defined in docs/API_CONTRACT.md."""
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or {},
        }
    }


def _sanitize_validation_errors(raw_errors: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return field locations and messages without echoing potentially sensitive input values."""
    sanitized: list[dict[str, Any]] = []
    for err in raw_errors:
        loc = [str(part) for part in err.get("loc", ())]
        sanitized.append(
            {
                "loc": loc,
                "message": str(err.get("msg", "Invalid value")),
                "type": str(err.get("type", "validation_error")),
            }
        )
    return sanitized


def register_exception_handlers(app: FastAPI) -> None:
    """Attach contract-compliant, non-leaking exception handlers to the FastAPI app."""

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(
                code=exc.code,
                message=exc.message,
                details=exc.details,
            ),
            headers=NO_STORE_HEADERS,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = _STATUS_CODE_MAP.get(exc.status_code, "HTTP_ERROR")
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(code=code, message=message, details={}),
            headers=NO_STORE_HEADERS,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=build_error_payload(
                code="VALIDATION_ERROR",
                message="Request validation failed.",
                details={"errors": _sanitize_validation_errors(list(exc.errors()))},
            ),
            headers=NO_STORE_HEADERS,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.error(
            "Unhandled server error on %s %s (%s)",
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return JSONResponse(
            status_code=500,
            content=build_error_payload(
                code="INTERNAL_SERVER_ERROR",
                message="An unexpected internal error occurred.",
                details={},
            ),
            headers=NO_STORE_HEADERS,
        )
