"""Shared deterministic Decimal, timezone, reading hygiene, and exclusion helpers.

All mathematical operations in `app.domain` use exact `decimal.Decimal` (`ROUND_HALF_UP`)
and timezone-aware UTC datetimes. Binary floats, `NaN`, and `Infinity` are rejected.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone, tzinfo
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Sequence
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.db.context import SiteMode
from app.db.models import (
    EPSILON_QUANT,
    HOURS_QUANT,
    LITERS_QUANT,
    PKR_QUANT,
    RATE_QUANT,
    SHARE_QUANT,
    CommandRecord,
    PumpRecord,
    ReadingRecord,
    ReadingSource,
    RecoveryRunRecord,
    SupplyEventRecord,
    TankRecord,
    ensure_decimal,
    ensure_utc,
)
from app.errors import DomainValidationError

ZERO = Decimal("0")
ZERO_LITERS = Decimal("0.00")
ZERO_PKR = Decimal("0.00")
ZERO_RATE = Decimal("0.0000")
ZERO_HOURS = Decimal("0.00")
ONE = Decimal("1")
SIXTY = Decimal("60")
HOURS_PER_DAY = Decimal("24")
SECONDS_PER_HOUR = Decimal("3600")
MICROSECONDS_PER_HOUR = Decimal("3600000000")
MICROSECONDS_PER_MINUTE = Decimal("60000000")

MAX_FUTURE_CLOCK_SKEW_SECONDS = 60
DEFAULT_MIN_VALID_INTERVALS = 2
DEFAULT_MAX_INTERVAL_GAP_HOURS = Decimal("6.00")

_PKT_FALLBACK_TZ = timezone(timedelta(hours=5), name="Asia/Karachi")


def quantize_liters(value: Decimal) -> Decimal:
    return value.quantize(LITERS_QUANT, rounding=ROUND_HALF_UP)


def quantize_pkr(value: Decimal) -> Decimal:
    return value.quantize(PKR_QUANT, rounding=ROUND_HALF_UP)


def quantize_rate(value: Decimal) -> Decimal:
    return value.quantize(RATE_QUANT, rounding=ROUND_HALF_UP)


def quantize_hours(value: Decimal) -> Decimal:
    return value.quantize(HOURS_QUANT, rounding=ROUND_HALF_UP)


def quantize_epsilon(value: Decimal) -> Decimal:
    return value.quantize(EPSILON_QUANT, rounding=ROUND_HALF_UP)


def quantize_share(value: Decimal) -> Decimal:
    return value.quantize(SHARE_QUANT, rounding=ROUND_HALF_UP)


def timedelta_to_decimal_hours(delta: timedelta) -> Decimal:
    """Convert a timedelta to exact Decimal hours using integer microseconds (no float)."""
    total_us = (delta.days * 86400 + delta.seconds) * 1_000_000 + delta.microseconds
    return Decimal(total_us) / MICROSECONDS_PER_HOUR


def timedelta_to_decimal_minutes(delta: timedelta) -> Decimal:
    """Convert a timedelta to exact Decimal minutes using integer microseconds (no float)."""
    total_us = (delta.days * 86400 + delta.seconds) * 1_000_000 + delta.microseconds
    return Decimal(total_us) / MICROSECONDS_PER_MINUTE


def hours_to_timedelta(hours: Decimal) -> timedelta:
    """Convert exact Decimal hours to a timedelta rounded to the nearest microsecond."""
    total_us = int((hours * MICROSECONDS_PER_HOUR).quantize(ONE, rounding=ROUND_HALF_UP))
    return timedelta(microseconds=total_us)


def resolve_site_timezone(tz_name: str) -> tzinfo:
    """Resolve an IANA timezone name with an offline PKT fallback for Windows environments."""
    cleaned = (tz_name or "Asia/Karachi").strip()
    if cleaned.upper() in ("UTC", "ETC/UTC", "Z"):
        return timezone.utc
    try:
        return ZoneInfo(cleaned)
    except ZoneInfoNotFoundError:
        if cleaned == "Asia/Karachi":
            return _PKT_FALLBACK_TZ
        raise DomainValidationError(f"Unsupported site timezone: {cleaned!r}.")


def site_calendar_day_utc_bounds(
    now_utc: datetime,
    tz_name: str = "Asia/Karachi",
) -> tuple[datetime, datetime]:
    """Return `[start_utc, end_utc)` for the site's current calendar day (e.g., PKT)."""
    ref_utc = ensure_utc(now_utc, field_name="now_utc")
    tz = resolve_site_timezone(tz_name)
    local_now = ref_utc.astimezone(tz)
    local_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    local_end = local_start + timedelta(days=1)
    return local_start.astimezone(timezone.utc), local_end.astimezone(timezone.utc)


def is_reading_source_compatible(site_mode: SiteMode, source: ReadingSource) -> bool:
    """Enforce strict real vs simulation reading provenance isolation."""
    if site_mode == "real":
        return source in ("sensor", "manual")
    if site_mode == "simulation":
        return source in ("simulated", "manual")
    return False


def sensor_fault_supersedes(
    tank: TankRecord,
    latest_reading: ReadingRecord | None,
) -> bool:
    """Return True when an invalid/disconnected sensor fault supersedes the latest reading."""
    return tank.sensor_health in ("invalid", "disconnected") and (
        latest_reading is None
        or (
            tank.sensor_health_observed_at is not None
            and tank.sensor_health_observed_at >= latest_reading.observed_at
        )
    )


def is_reading_valid_for_tank(
    reading: ReadingRecord,
    tank: TankRecord,
    *,
    site_id: UUID,
    site_mode: SiteMode,
    now_utc: datetime,
) -> tuple[bool, str | None]:
    """Validate a single reading against tenant, mode, timestamp, and physical bounds."""
    if reading.site_id != site_id or tank.site_id != site_id:
        return False, "cross_tenant"
    if reading.tank_id != tank.id:
        return False, "tank_mismatch"
    if not is_reading_source_compatible(site_mode, reading.source):
        return False, "mode_mismatch"
    if reading.observed_at.tzinfo is None or reading.observed_at.utcoffset() is None:
        return False, "naive_timestamp"
    obs_utc = reading.observed_at.astimezone(timezone.utc)
    if obs_utc > now_utc + timedelta(seconds=MAX_FUTURE_CLOCK_SKEW_SECONDS):
        return False, "future_timestamp"
    if not isinstance(reading.liters, Decimal) or not reading.liters.is_finite():
        return False, "non_finite"
    if reading.liters < ZERO or reading.liters > tank.capacity_liters:
        return False, "out_of_range"
    return True, None


def is_tank_reading_stale(
    tank: TankRecord,
    latest_reading: ReadingRecord | None,
    *,
    now_utc: datetime,
    stale_threshold_seconds: int,
) -> bool:
    """Contract staleness rule (AGENT_POLICY.md §1.1 & API_CONTRACT.md §4.3)."""
    if latest_reading is None:
        return True
    if sensor_fault_supersedes(tank, latest_reading):
        return True
    ref_utc = ensure_utc(now_utc, field_name="now_utc")
    obs_utc = ensure_utc(latest_reading.observed_at, field_name="observed_at")
    age_seconds = (ref_utc - obs_utc).total_seconds()
    return age_seconds > stale_threshold_seconds


@dataclass(frozen=True, slots=True)
class TimeExclusionWindow:
    """A UTC interval during which consumption must be excluded (refill or active pump)."""

    start_utc: datetime
    end_utc: datetime
    reason: str
    tank_id: UUID | None = None  # None applies to all tanks of the target kind (e.g., supply arrival)

    def __post_init__(self) -> None:
        start = ensure_utc(self.start_utc, field_name="start_utc")
        end = ensure_utc(self.end_utc, field_name="end_utc")
        if end < start:
            raise DomainValidationError("Exclusion window end_utc must not precede start_utc.")
        object.__setattr__(self, "start_utc", start)
        object.__setattr__(self, "end_utc", end)


def interval_overlaps_window(
    interval_start: datetime,
    interval_end: datetime,
    window: TimeExclusionWindow,
    *,
    tank_id: UUID,
) -> bool:
    """Check whether reading interval `(interval_start, interval_end]` overlaps `window`."""
    if window.tank_id is not None and window.tank_id != tank_id:
        return False
    if window.start_utc == window.end_utc:
        # Point event (e.g., arrived supply timestamp): affects interval if strictly after r_i
        # and at or before r_{i+1}.
        return interval_start < window.start_utc <= interval_end
    return interval_start < window.end_utc and interval_end > window.start_utc


@dataclass(frozen=True, slots=True)
class PumpStartWindow:
    """Minimal sanitized start-command window for server-side consumption/forecast exclusions.

    Intentionally excludes privileged command metadata (command_id, issued_by, ack_reason,
    idempotency_key) so resident and manager forecasts remain identical without exposing
    privileged command audit logs.
    """

    pump_id: UUID
    start_utc: datetime
    end_utc: datetime

    def __post_init__(self) -> None:
        start = ensure_utc(self.start_utc, field_name="start_utc")
        end = ensure_utc(self.end_utc, field_name="end_utc")
        if end < start:
            end = start
        object.__setattr__(self, "start_utc", start)
        object.__setattr__(self, "end_utc", end)


def build_exclusion_windows(
    *,
    site_id: UUID,
    supply_events: Sequence[SupplyEventRecord] = (),
    commands: Sequence[CommandRecord] = (),
    command_windows: Sequence[PumpStartWindow] = (),
    pumps: Sequence[PumpRecord] = (),
    recovery_runs: Sequence[RecoveryRunRecord] = (),
    include_arrived_supplies: bool = True,
) -> tuple[TimeExclusionWindow, ...]:
    """Build deterministic exclusion windows from arrived supply events, commands, and recovery runs."""
    windows: list[TimeExclusionWindow] = []

    if include_arrived_supplies:
        for ev in supply_events:
            if ev.site_id != site_id:
                continue
            if ev.status == "arrived":
                ts = ensure_utc(ev.expected_at, field_name="expected_at")
                windows.append(
                    TimeExclusionWindow(
                        start_utc=ts,
                        end_utc=ts,
                        reason="supply_arrived",
                        tank_id=None,
                    )
                )

    pumps_by_id: dict[UUID, PumpRecord] = {
        p.id: p for p in pumps if p.site_id == site_id
    }
    for cmd in commands:
        if cmd.site_id != site_id or cmd.action != "start":
            continue
        if cmd.status not in ("dispatched", "accepted", "completed", "failed"):
            continue
        pump = pumps_by_id.get(cmd.pump_id)
        if pump is None:
            continue
        start_ts = ensure_utc(
            cmd.last_dispatched_at or cmd.created_at,
            field_name="command_start",
        )
        duration = cmd.duration_seconds or pump.max_runtime_seconds
        end_ts = ensure_utc(
            cmd.acked_at or (start_ts + timedelta(seconds=duration)),
            field_name="command_end",
        )
        if end_ts < start_ts:
            end_ts = start_ts
        for linked_tank in (pump.source_tank_id, pump.destination_tank_id):
            if linked_tank is not None:
                windows.append(
                    TimeExclusionWindow(
                        start_utc=start_ts,
                        end_utc=end_ts,
                        reason="active_pump_command",
                        tank_id=linked_tank,
                    )
                )

    for win in command_windows:
        pump = pumps_by_id.get(win.pump_id)
        if pump is None:
            continue
        for linked_tank in (pump.source_tank_id, pump.destination_tank_id):
            if linked_tank is not None:
                windows.append(
                    TimeExclusionWindow(
                        start_utc=win.start_utc,
                        end_utc=win.end_utc,
                        reason="active_pump_command",
                        tank_id=linked_tank,
                    )
                )

    for run in recovery_runs:
        if run.site_id != site_id:
            continue
        if run.status == "failed":
            continue
        start_ts = ensure_utc(run.created_at, field_name="recovery_start")
        end_ts = ensure_utc(
            run.physical_completed_at or run.verified_at or start_ts,
            field_name="recovery_end",
        )
        if end_ts < start_ts:
            end_ts = start_ts
        for linked_tank in (run.source_tank_id, run.destination_tank_id):
            windows.append(
                TimeExclusionWindow(
                    start_utc=start_ts,
                    end_utc=end_ts,
                    reason="recovery_run",
                    tank_id=linked_tank,
                )
            )

    return tuple(windows)


def ensure_positive_decimal(
    value: Decimal | int | str,
    *,
    field_name: str,
    quant: Decimal | None = None,
) -> Decimal:
    return ensure_decimal(value, field_name=field_name, quant=quant, allow_zero=False)


def unique_sorted_timestamps(timestamps: Iterable[datetime]) -> list[datetime]:
    return sorted({ensure_utc(ts) for ts in timestamps})
