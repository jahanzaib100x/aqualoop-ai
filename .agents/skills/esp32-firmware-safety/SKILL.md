---
name: esp32-firmware-safety
description: >-
  Guides ESP32 Arduino C++ firmware, HTTPS telemetry/polling protocol, NVS persistence, and
  independent local pump safety implementation for AquaLoop AI. Use when working on firmware/,
  device protocol behavior, or bench hardware safety testing.
---

# AquaLoop ESP32 Firmware & Independent Local Safety Skill

## Contracts to Read First
- `docs/HARDWARE_SPEC.md` (electrical safety, protocol, NVS latches, dual-task safety FSM, TBD wiring table)
- `docs/API_CONTRACT.md` (§4.7 device telemetry, command poll, ACK endpoints)
- `docs/ACCEPTANCE_TESTS.md` (§1.4 firmware/bench safety tests & Gate A/B hardware checks)

## Implementation Procedure
1. **No Invented Hardware Values**: Never invent GPIO pin numbers, relay active polarity, ultrasonic 5V->3.3V divider resistors, electrical ratings, or tank cm-to-liter calibration tables. Keep placeholders/constants explicitly tied to the verified TBD table in `docs/HARDWARE_SPEC.md` until photos and datasheets are provided.
2. **Credentials**: Keep Wi-Fi and `X-Device-Secret` strictly in gitignored `firmware/secrets.h`; commit only `firmware/secrets.h.example` with placeholders. Use outbound HTTPS/TLS with verified root CA and zero inbound ports.
3. **Non-Blocking Independent Local Safety**:
   - Drive all pump relays `OFF` immediately on boot (`BOOT_SAFE`) before Wi-Fi initialization.
   - Run local safety checks and relay cutoff in a dedicated high-priority FreeRTOS task (`<= 50 ms` tick) isolated from blocking Wi-Fi/TLS/HTTP I/O.
   - Enforce local cutoff and NVS `FAULT_LOCKED` latch on: wet/leak probe, `source_low`, `destination_full`, invalid/disconnected sensor, network loss during active run, and hard max runtime.
4. **Durable NVS State Across Reboots**:
   - Persist `boot_id` (incremented every boot), `fault_locked` + `fault_lock_reason`, command replay ring buffer (`>= 32` entries), and per-pump `last_stop_barrier_seq` + `last_stop_created_at_utc` in NVS flash.
   - Reboot and `STOP` commands **must never** clear `FAULT_LOCKED`; only explicit physical manual reset when sensors read healthy/clear unlocks it (emitting `physical_reset_cleared: true`).
5. **Command Freshness & `STOP` Barrier**:
   - Reject `START` (fail closed) whenever `ttl_seconds <= 0`, HTTP RTT `> 5s`, SNTP clock unsynced, `esp32_utc >= expires_at - 2s`, `command_id` already in NVS replay ring, or `cmd.stop_barrier_seq < nvs.last_stop_barrier_seq[pump_id]`.
   - Always execute `STOP` immediately regardless of clock/expiry/lock state.
   - Send `current_liters: null` + `"sensor_invalid"`/`"sensor_disconnected"` on failed sensors — never `0`.

## Verification
- Test on real ESP32 hardware: boot `OFF`, wet-probe cutoff with Wi-Fi disconnected (`<= 100 ms`), `FAULT_LOCKED` persistence across reboot, `STOP` not clearing lock, NVS replay and `STOP` barrier blocking delayed `START` across reboot, and expired `START` rejection.
- Report actual observed serial/backend evidence and hardware limitations.
