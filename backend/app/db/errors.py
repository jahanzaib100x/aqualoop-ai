"""Sanitized PostgreSQL and pool error translation into AquaLoop API contract errors.

Never leaks SQL text, parameter values, DSNs, passwords, table internals, or raw
PostgreSQL diagnostic messages to API callers. Only explicitly allowlisted domain
constraint names and AquaLoop trigger prefixes are translated into specific
contract error codes.
"""

from __future__ import annotations

import logging

import psycopg
from psycopg import errors as pg_errors
import psycopg_pool

from app.errors import (
    AppError,
    ConflictError,
    DomainValidationError,
    ForbiddenError,
    ServiceUnavailableError,
)

logger = logging.getLogger(__name__)

# Explicit allowlist mapping known UNIQUE constraint / index names to safe API errors.
_UNIQUE_CONSTRAINT_MAP: dict[str, tuple[str, str]] = {
    "uq_memberships_site_user": (
        "CONFLICT",
        "A membership already exists for this user and site.",
    ),
    "uq_device_tanks_site_tank": (
        "CONFLICT",
        "This tank is already assigned to a device.",
    ),
    "uq_device_events_device_event": (
        "CONFLICT",
        "This device event has already been recorded.",
    ),
    "uq_readings_device_event_tank": (
        "CONFLICT",
        "A reading for this device event and tank already exists.",
    ),
    "uq_agent_runs_site_idempotency": (
        "IDEMPOTENCY_KEY_CONFLICT",
        "Idempotency key has already been used for another agent run.",
    ),
    "uq_agent_actions_run_seq": (
        "CONFLICT",
        "An agent action for this sequence number already exists.",
    ),
    "uq_procurements_one_active_draft": (
        "CONFLICT",
        "An active procurement draft already exists for this site.",
    ),
    "uq_procurements_supersedes": (
        "CONFLICT",
        "This procurement draft has already been superseded.",
    ),
    "uq_procurements_idempotency": (
        "IDEMPOTENCY_KEY_CONFLICT",
        "Idempotency key has already been used for another procurement request.",
    ),
    "uq_commands_site_idempotency": (
        "IDEMPOTENCY_KEY_CONFLICT",
        "Idempotency key has already been used for another pump command.",
    ),
    "uq_recovery_runs_site_command": (
        "CONFLICT",
        "A recovery run already exists for this command.",
    ),
}

# Explicit allowlist mapping AquaLoop trigger error prefixes (from 0004_triggers_and_invariants.sql)
# to (error_cls, code, safe_message).
_TRIGGER_PREFIX_MAP: dict[str, tuple[type[AppError], str, str]] = {
    "LAST_MANAGER_PROTECTED": (
        ConflictError,
        "LAST_MANAGER_PROTECTED",
        "A site must retain at least one manager.",
    ),
    "CAPACITY_BELOW_HISTORICAL_MAX": (
        ConflictError,
        "CAPACITY_BELOW_HISTORICAL_MAX",
        "Tank capacity cannot be lowered below its historical maximum reading.",
    ),
    "SITE_MODE_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Site mode cannot be changed after creation.",
    ),
    "TANK_SITE_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Tank site assignment cannot be changed.",
    ),
    "TANK_KIND_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Tank kind cannot be changed after creation.",
    ),
    "DEVICE_SITE_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Device site assignment cannot be changed.",
    ),
    "DEVICE_KIND_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Device kind cannot be changed after creation.",
    ),
    "PUMP_SITE_IMMUTABLE": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Pump site assignment cannot be changed.",
    ),
    "MODE_ISOLATION_VIOLATION": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Resource or reading type is incompatible with the site environment mode.",
    ),
    "POTABLE_CROSS_CONNECTION_FORBIDDEN": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Connecting a grey or recovered source tank to a fresh destination tank is forbidden.",
    ),
    "INVALID_RECOVERY_TOPOLOGY": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Recovery operations require a grey source tank and a recovered destination tank.",
    ),
    "COMMISSIONING_CLI_REQUIRED": (
        ForbiddenError,
        "FORBIDDEN",
        "Autonomous pump commissioning requires the restricted administrative CLI.",
    ),
    "READING_EXCEEDS_TANK_CAPACITY": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Water reading exceeds configured tank capacity.",
    ),
    "DEVICE_TANK_UNASSIGNED": (
        ForbiddenError,
        "FORBIDDEN",
        "Device is not assigned to the target tank.",
    ),
    "APPEND_ONLY_VIOLATION": (
        ForbiddenError,
        "FORBIDDEN",
        "Modification or deletion of append-only audit data is not permitted.",
    ),
    "AGENT_RUN_IMMUTABLE_FIELD": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Immutable agent run metadata cannot be modified.",
    ),
    "INVALID_AGENT_RUN_TRANSITION": (
        ConflictError,
        "CONFLICT",
        "Agent run cannot transition from its current status.",
    ),
    "INVALID_PROCUREMENT_SUPERSESSION": (
        ConflictError,
        "CONFLICT",
        "Prior procurement must be superseded before inserting a replacement draft.",
    ),
    "PROCUREMENT_IMMUTABLE_FIELD": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Procurement terms cannot be altered after creation.",
    ),
    "PROCUREMENT_ALREADY_DECIDED": (
        ConflictError,
        "CONFLICT",
        "Procurement request has already been decided.",
    ),
    "INVALID_PROCUREMENT_TRANSITION": (
        ConflictError,
        "CONFLICT",
        "Procurement cannot transition from its current status.",
    ),
    "INCIDENT_IMMUTABLE_FIELD": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Immutable incident fields cannot be modified.",
    ),
    "INCIDENT_ALREADY_RESOLVED": (
        ConflictError,
        "CONFLICT",
        "Incident has already been resolved.",
    ),
    "COMMAND_DURATION_EXCEEDS_PUMP_LIMIT": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Requested duration exceeds the pump's configured maximum runtime.",
    ),
    "STOP_BARRIER_SEQ_MISMATCH": (
        ConflictError,
        "CONFLICT",
        "Pump stop barrier sequence is out of date; retry the operation.",
    ),
    "STOP_BARRIER_REGRESSION": (
        ConflictError,
        "CONFLICT",
        "Pump stop barrier sequence cannot decrease.",
    ),
    "COMMAND_IMMUTABLE_FIELD": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Immutable command fields cannot be modified.",
    ),
    "COMMAND_DISPATCH_REGRESSION": (
        ConflictError,
        "CONFLICT",
        "Command dispatch attempts cannot decrease.",
    ),
    "INVALID_COMMAND_TRANSITION": (
        ConflictError,
        "INVALID_COMMAND_TRANSITION",
        "Command cannot transition from its current status.",
    ),
    "INVALID_RECOVERY_COMMAND": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Recovery runs require a start command on a recovery pump.",
    ),
    "RECOVERY_TANK_MISMATCH": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Recovery run tanks must match the recovery pump topology.",
    ),
    "RECOVERY_RUN_IMMUTABLE_FIELD": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Immutable recovery run fields cannot be modified.",
    ),
    "INVALID_RECOVERY_TRANSITION": (
        ConflictError,
        "CONFLICT",
        "Recovery run cannot transition from its current status.",
    ),
    "RECOVERY_VOLUME_EXCEEDS_CAPACITY": (
        DomainValidationError,
        "VALIDATION_ERROR",
        "Measured recovery volume exceeds tank capacity.",
    ),
}


def _extract_diag_fields(exc: BaseException) -> tuple[str | None, str | None, str | None]:
    """Safely extract (sqlstate, constraint_name, message_primary) from a psycopg error."""
    sqlstate = getattr(exc, "sqlstate", None)
    diag = getattr(exc, "diag", None)
    constraint_name = getattr(diag, "constraint_name", None) if diag is not None else None
    message_primary = getattr(diag, "message_primary", None) if diag is not None else None
    if message_primary is None and isinstance(exc, psycopg.Error):
        raw_args = exc.args
        if raw_args and isinstance(raw_args[0], str):
            message_primary = raw_args[0]
    return sqlstate, constraint_name, message_primary


def _match_trigger_prefix(message_primary: str | None) -> AppError | None:
    if not message_primary:
        return None
    head = message_primary.split(":", 1)[0].strip()
    mapped = _TRIGGER_PREFIX_MAP.get(head)
    if mapped is None:
        return None
    err_cls, code, safe_message = mapped
    return err_cls(safe_message, code=code)


POOL_EXCEPTIONS: tuple[type[Exception], ...] = (
    psycopg_pool.PoolTimeout,
    psycopg_pool.PoolClosed,
    psycopg_pool.TooManyRequests,
)


def translate_db_error(exc: Exception) -> AppError:
    """Translate a psycopg or psycopg_pool exception into a sanitized AppError."""
    if isinstance(exc, AppError):
        return exc

    if isinstance(exc, POOL_EXCEPTIONS):
        logger.warning("Database pool unavailable (%s)", type(exc).__name__)
        return ServiceUnavailableError(
            "Database service is currently unavailable.",
            service="database",
            extra_details={"reason": "pool_unavailable"},
        )

    if isinstance(exc, (pg_errors.QueryCanceled, pg_errors.LockNotAvailable)):
        logger.warning("Database statement or lock timed out (%s)", type(exc).__name__)
        return ServiceUnavailableError(
            "Database operation timed out.",
            service="database",
            extra_details={"reason": "timeout"},
        )

    # Check specific OperationalError subclasses before the broad OperationalError catch-all.
    if isinstance(exc, (pg_errors.SerializationFailure, pg_errors.DeadlockDetected)):
        logger.warning("Database concurrency conflict (%s)", type(exc).__name__)
        return ConflictError(
            "A concurrent update conflicted with this request; please retry.",
            code="CONFLICT",
            details={"retryable": True},
        )

    if isinstance(exc, (psycopg.OperationalError, psycopg.InterfaceError)):
        logger.warning("Database connectivity failure (%s)", type(exc).__name__)
        return ServiceUnavailableError(
            "Database service is currently unavailable.",
            service="database",
        )

    sqlstate, constraint_name, message_primary = _extract_diag_fields(exc)

    if isinstance(exc, pg_errors.UniqueViolation):
        if constraint_name and constraint_name in _UNIQUE_CONSTRAINT_MAP:
            code, msg = _UNIQUE_CONSTRAINT_MAP[constraint_name]
            return ConflictError(msg, code=code)
        return ConflictError("A conflicting record already exists.")

    if isinstance(exc, (pg_errors.RestrictViolation, pg_errors.CheckViolation)):
        trigger_err = _match_trigger_prefix(message_primary)
        if trigger_err is not None:
            return trigger_err
        if isinstance(exc, pg_errors.RestrictViolation):
            return ConflictError("Operation violates a data integrity constraint.")
        return DomainValidationError("Database validation constraint failed.")

    if isinstance(exc, pg_errors.ForeignKeyViolation):
        return DomainValidationError(
            "Referenced resource does not exist in the authorized site."
        )

    if isinstance(exc, pg_errors.NotNullViolation):
        return DomainValidationError("A required database field was missing.")

    if isinstance(exc, pg_errors.InsufficientPrivilege):
        trigger_err = _match_trigger_prefix(message_primary)
        if trigger_err is not None:
            return trigger_err
        return ForbiddenError("Operation is not permitted by database security policy.")

    if isinstance(exc, pg_errors.InvalidTextRepresentation):
        return DomainValidationError("Invalid identifier or value format.")

    logger.error(
        "Unhandled database error (%s, sqlstate=%s)",
        type(exc).__name__,
        sqlstate or "unknown",
    )
    return AppError(
        status_code=500,
        code="INTERNAL_SERVER_ERROR",
        message="A database error occurred.",
    )
