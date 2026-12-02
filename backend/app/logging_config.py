"""Safe structured logging configuration with credential redaction."""

from __future__ import annotations

import logging
import re
from typing import Iterable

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
    for handler in root_logger.handlers:
        handler.filters = [
            existing
            for existing in handler.filters
            if not isinstance(existing, CredentialRedactingFilter)
        ]
        handler.addFilter(redacting_filter)
