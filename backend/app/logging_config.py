"""Safe structured logging configuration with credential redaction."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Iterable

REPO_ROOT = Path(__file__).resolve().parents[2]
SYSTEM_EXECUTION_LOGGER_NAME = "system_execution"
SYSTEM_EXECUTION_LOG_PATH = REPO_ROOT / "system_execution.log"

_SENSITIVE_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(r"(postgres(?:ql)?://[^:\s/@]+:)([^@\s]+)(@)", re.IGNORECASE),
        r"\1[REDACTED]\3",
    ),
    (
        re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
        r"\1[REDACTED]",
    ),
    (
        re.compile(r"\baql_dev_[A-Za-z0-9_\-]+\b"),
        "aql_dev_[REDACTED]",
    ),
    (
        re.compile(r"\bsb_secret_[A-Za-z0-9_\-]+\b"),
        "sb_secret_[REDACTED]",
    ),
    (
        re.compile(r"\bAIza[0-9A-Za-z\-_]{20,}\b"),
        "[REDACTED_GOOGLE_API_KEY]",
    ),
    (
        re.compile(r"\bAQ\.[0-9A-Za-z\-_.]{12,}\b"),
        "[REDACTED_VERTEX_API_KEY]",
    ),
    (
        re.compile(r"(api[_-]?key\s*[:=]\s*['\"]?)([^\s'\",}]+)", re.IGNORECASE),
        r"\1[REDACTED]",
    ),
)


def redact_sensitive_text(text: str, secrets: Iterable[str] = ()) -> str:
    """Scrub exact secret values and credential patterns from log or diagnostic text."""
    sanitized = text
    for secret in secrets:
        if secret and len(secret) >= 6 and secret in sanitized:
            sanitized = sanitized.replace(secret, "[REDACTED]")
    for pattern, replacement in _SENSITIVE_PATTERNS:
        sanitized = pattern.sub(replacement, sanitized)
    return sanitized


def sanitize_log_line(value: str, *, max_length: int = 400) -> str:
    """Collapse newlines/control characters so untrusted strings cannot forge log lines."""
    collapsed = re.sub(r"[\r\n\t]+", " ", value).strip()
    if len(collapsed) > max_length:
        return collapsed[: max_length - 3] + "..."
    return collapsed


class CredentialRedactingFilter(logging.Filter):
    """Logging filter that redacts configured secrets and credential patterns."""

    def __init__(self, secrets: Iterable[str] = ()) -> None:
        super().__init__()
        self._secrets: tuple[str, ...] = tuple(
            s for s in secrets if s and len(s) >= 6
        )

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)
        record.msg = redact_sensitive_text(rendered, self._secrets)
        record.args = None
        if record.exc_text:
            record.exc_text = redact_sensitive_text(record.exc_text, self._secrets)
        return True


def _apply_redaction_filter(
    handlers: Iterable[logging.Handler],
    redacting_filter: CredentialRedactingFilter,
) -> None:
    for handler in handlers:
        handler.filters = [
            existing
            for existing in handler.filters
            if not isinstance(existing, CredentialRedactingFilter)
        ]
        handler.addFilter(redacting_filter)


def configure_system_execution_logger(
    *,
    log_path: Path | None = None,
    secrets: Iterable[str] = (),
    level: int = logging.INFO,
) -> logging.Logger:
    """Configure the dedicated `system_execution` logger writing to `system_execution.log`.

    Uses millisecond timestamps (`%(asctime)s.%(msecs)03d`), level, and message, and always
    attaches `CredentialRedactingFilter` so API keys or credentials are never written to disk.
    """
    target_path = (log_path or SYSTEM_EXECUTION_LOG_PATH).resolve()
    target_path.parent.mkdir(parents=True, exist_ok=True)

    sys_logger = logging.getLogger(SYSTEM_EXECUTION_LOGGER_NAME)
    sys_logger.setLevel(level)
    sys_logger.propagate = False

    formatter = logging.Formatter(
        fmt="%(asctime)s.%(msecs)03d [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    existing_handler: logging.FileHandler | None = None
    for handler in list(sys_logger.handlers):
        if isinstance(handler, logging.FileHandler):
            current = Path(handler.baseFilename).resolve()
            if current == target_path and existing_handler is None:
                existing_handler = handler
                existing_handler.setFormatter(formatter)
            else:
                sys_logger.removeHandler(handler)
                handler.close()

    if existing_handler is None:
        file_handler = logging.FileHandler(target_path, mode="a", encoding="utf-8")
        file_handler.setFormatter(formatter)
        sys_logger.addHandler(file_handler)

    _apply_redaction_filter(sys_logger.handlers, CredentialRedactingFilter(secrets))
    return sys_logger


def get_system_execution_logger() -> logging.Logger:
    """Return the dedicated `system_execution` logger, initializing its file handler if needed."""
    sys_logger = logging.getLogger(SYSTEM_EXECUTION_LOGGER_NAME)
    if not any(isinstance(h, logging.FileHandler) for h in sys_logger.handlers):
        return configure_system_execution_logger()
    return sys_logger


def configure_logging(level_name: str, secrets: Iterable[str] = ()) -> None:
    """Configure backend logging safely without leaking credentials."""
    level = getattr(logging, level_name.upper(), logging.INFO)
    root_logger = logging.getLogger()
    root_logger.setLevel(level)

    if not root_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter(
                fmt="%(asctime)s %(levelname)s %(name)s %(message)s",
                datefmt="%Y-%m-%dT%H:%M:%SZ",
            )
        )
        root_logger.addHandler(handler)

    redacting_filter = CredentialRedactingFilter(secrets)
    _apply_redaction_filter(root_logger.handlers, redacting_filter)
    configure_system_execution_logger(secrets=secrets, level=min(level, logging.INFO))
