# AquaLoop AI — Hardware, Device Protocol & Local Safety Contract (v1.0)

> **Status**: Contract finalized (J13.2D).
> **Verified Environment**: ESP32 board has been successfully programmed and serial tested.
> **Strictly Unresolved (Do Not Invent)**: Exact GPIO pin assignments, relay active polarity, voltage divider resistor values, DC supply/pump electrical ratings, and tank distance-to-liter calibration tables remain **TBD** until component photos and datasheets are verified.

---

## 1. Physical Architecture & Scope Boundaries

### 1.1 Existing & Planned Hardware Baseline
- **Existing components**: ESP32 dev board, moisture/leak probes, pump/relay module, breadboard, DC adapter.
- **Estimated additional components (PKR 3,760 — verify prices and ratings before purchase)**: 3 ultrasonic level sensors (900), 2 float switches (560), 2nd pump (350), relay module (400), tubing (450), inverted-bottle filter media/parts (350), electrical/connectors (400), mounting base (250), contingency (500). Reused demo tanks.
- **Smart V1 (Bench Safety & Telemetry)**: Fresh tank monitoring + leak/wet probe local pump cutoff + supervised manager-controlled bench pump test (`pump_role = 'bench_test'`, `autonomous_allowed = false`).
- **Circular V2 (Three-Tank Recovery)**:
  - `fresh` tank completely isolated physically (no pipe or valve connecting `grey` or `recovered` to `fresh`).
  - Recovery path: `grey tank -> recovery pump -> elevated inverted bottle filter -> recovered tank -> non-potable demo outlet`.
  - Clean demo water only; **zero potable treatment claims**.

### 1.2 Electrical & Mechanical Safety Rules
- ESP32 GPIOs are **3.3V logic only**: any 5V ultrasonic `ECHO` output MUST use a verified voltage divider or logic level shifter before connection.
- Use a rated low-voltage DC power supply, properly rated relay/transistor driver, and flyback diode protection across inductive pump loads as appropriate.
- **Never** route mains AC or pump motor current through a solderless breadboard.
- Keep ESP32, relays, and power electronics dry and physically elevated/isolated from water trays; confirm submersible vs. dry-run pump requirements before energizing.
- Float switches must be positioned and tested for active `source_low` (grey tank) and `destination_full` (recovered tank). A second pump may never run autonomously unless its own dedicated source/destination protections are installed and commissioned.

---

## 2. Device Communication, Identity & Replay Protocol

### 2.1 Transport & Authentication
- Outbound HTTPS/TLS only (verified root CA certificate); **no inbound ports** opened on ESP32.
- Device sends `X-Device-Secret: <device_secret>` on `/api/v1/devices/{device_id}/...`.
- Secrets are stored in `firmware/secrets.h` (gitignored); only `firmware/secrets.h.example` with placeholders may be committed.
- All command poll and ACK responses carry `Cache-Control: no-store, max-age=0`.

### 2.2 Boot Session Identity & Telemetry Ordering
- On every power-on / reset, ESP32 increments a persistent 32-bit `boot_id` stored in **NVS (Non-Volatile Storage)** flash, generates a random `boot_session_id` (8-char hex), and starts a monotonic `sequence` counter at `1`.
- Every telemetry payload carries:
  - `event_id = "<device_short>-b<boot_id>-s<sequence>"` (globally unique per device across reboots)
  - `boot_id`, `boot_session_id`, `sequence`, `observed_at` (UTC ISO8601 from SNTP), `firmware_version`
  - `physical_reset_cleared: bool` (true only on the first telemetry packet emitted after an explicit physical fault reset cleared an NVS latch)
  - `tanks: [{id, current_liters: number | null}]` (strictly limited to tanks assigned to this device in `device_tanks`; invalid/disconnected sensor sends `null` + `"sensor_invalid"` or `"sensor_disconnected"` in `faults`, never `0`, so the backend updates `tanks.sensor_health` and clears displayed `current_liters` instead of keeping an older valid value as current or safe)
  - `leak_detected`, `source_low`, `destination_full`, `faults: [...]`
  - `pumps: [{id, status: "off"|"on"|"unknown", locked: bool, lock_reason: string|null, fault_flags: [...]}]`
- **Out-of-Order Protection**: Backend deduplicates on `(device_id, event_id)` and projects `devices` / `pumps` current safety state **only** when `(observed_at, boot_id, sequence)` is strictly newer than stored state. Delayed or replayed packets can never clear or overwrite a newer fault/lock state.
- **Reporting Cadence**: Every `10–15s` in `IDLE`, every `2–3s` in `RUNNING`, and **immediately** upon any safety fault, state transition, or command completion.

### 2.3 Command Polling, Redispatch, Expiry & Durable Replay Protection
- **Polling**: `GET /api/v1/devices/{device_id}/commands/next` every `3–5s` (prioritizing `stop` over `start`).
- **Lease-Based Redispatch**: If a dispatched command is not ACKed before `dispatch_lease_expires_at` (10s) and `expires_at > now_utc`, the backend redispatches the **same `command.id`** (`dispatch_attempt` incremented).
- **Durable Replay Protection & `STOP` Invalidation Across Reboots**:
  - ESP32 maintains a persistent fixed-size ring buffer (minimum 32 entries) of `(command_id, terminal_status)` AND a per-pump **`last_stop_barrier_seq` + `last_stop_created_at_utc`** in **NVS flash**.
  - Whenever a `STOP` command is received, ESP32 immediately updates `last_stop_barrier_seq[pump_id] = max(current, cmd.stop_barrier_seq)` and `last_stop_created_at_utc[pump_id]` in NVS before ACKing, and halts the pump immediately.
  - Before energizing any pump relay on `START`, ESP32 checks BOTH the NVS replay ring buffer AND `cmd.stop_barrier_seq < nvs.last_stop_barrier_seq[pump_id]` (or `cmd.created_at <= nvs.last_stop_created_at_utc[pump_id]`). If superseded by a newer `STOP` (even if the `START` was previously dispatched before a delay or reboot), ESP32 **MUST NOT** energize the pump and MUST ACK `status: "rejected", reason: "superseded_by_newer_stop"`.
  - Before energizing any valid `START`, ESP32 writes `(command_id, "accepted")` to NVS; any redispatched/replayed `command_id` already present in NVS (even after power-cycle) is never re-executed and returns its stored ACK status.
- **Strict Command Freshness & Expiry (`START` Fail-Closed)**:
  - Response provides `expires_at`, `server_utc`, and `ttl_seconds`.
  - ESP32 **NEVER executes an expired `START`** and **MUST reject `START`** (`status: "rejected", reason: "command_expired_or_freshness_unverified"`) if ANY of the following hold:
    1. `ttl_seconds <= 0`, OR
    2. HTTP round-trip elapsed time exceeded `5s` (freshness window unreliable), OR
    3. SNTP UTC clock is unsynced (cannot verify wall-clock freshness reliably), OR
    4. SNTP UTC clock is synced and `esp32_utc >= expires_at - 2s` (skew safety margin).
  - **`STOP` is always executed immediately** regardless of clock sync, expiry, or fault state.

### 2.4 Separation of Acceptance, Physical Completion & Verification
1. **Command Acceptance**: ESP32 validates freshness, replay ring buffer, unlock state, and sensors -> persists to NVS -> energizes relay -> sends `POST .../ack {status: "accepted"}`.
2. **Physical Completion**: Pump stops at `min(duration_seconds, LOCAL_HARD_MAX_RUNTIME_S)`, on `stop`, or on local safety fault -> persists terminal status to NVS -> sends `POST .../ack {status: "completed" | "failed" | "rejected", reason}`.
3. **Measured Verification**: Upon terminal `completed` ACK, backend sets `recovery_runs.physical_completed_at` and `verify_after_utc = physical_completed_at + settlement_interval` (never solely from command enqueue). Backend verifies calibrated tank level deltas asynchronously via `recovery_runs` + `verify_operation` using readings with `observed_at >= verify_after_utc` and `sensor_health == 'ok'`. **`ACK` alone is never proof of water transfer.**

---

## 3. Independent Local Safety State Machine (Non-Blocking)

### 3.1 Dual-Task Isolation Requirement
- On ESP32 (FreeRTOS), local safety monitoring and relay actuation **MUST** execute in a dedicated high-priority **Local Safety Task** running every `<= 50 ms`, completely decoupled from Wi-Fi reconnects, DNS, TLS handshakes, and blocking HTTP calls running in a separate lower-priority **Network Task**.
- Shared command/state handoff uses lock-free flags or short non-blocking mutexes (`<= 5 ms` timeout); the Safety Task never waits on network I/O.

### 3.2 Latched Safety States (Persisted Across Reboot in NVS)
1. **`BOOT_SAFE`**:
   - Drive all pump relay outputs `OFF` as the very first GPIO action before Wi-Fi or sensor init.
   - Load `fault_locked` and `fault_lock_reason` from NVS.
   - If `fault_locked == true` -> transition immediately to `FAULT_LOCKED` (**reboot NEVER bypasses a latched fault**).
   - Verify all configured sensors return valid finite readings -> transition to `IDLE` (or `FAULT_LOCKED` if sensor invalid/missing).
2. **`IDLE`**:
   - Pump strictly `OFF`.
   - Continuously monitor leak probe and sensor health; any leak trip immediately latches `FAULT_LOCKED`.
   - Accept `start` only if `!fault_locked`, command valid/fresh/unseen, `duration_seconds <= LOCAL_HARD_MAX_RUNTIME_S`, and all per-pump `required_safety_sensors` report valid and clear (`!leak_detected`, `!source_low`, `!destination_full`).
3. **`RUNNING`**:
   - Every `<= 50 ms` tick evaluates local hardware conditions:
     - `leak_detected == true` -> immediate `OFF` -> persist NVS `FAULT_LOCKED("leak_detected")` -> ACK `failed`
     - `source_low == true` (when required for pump) -> immediate `OFF` -> persist NVS `FAULT_LOCKED("source_low")` -> ACK `failed`
     - `destination_full == true` (when required for pump) -> immediate `OFF` -> persist NVS `FAULT_LOCKED("destination_full")` -> ACK `failed`
     - Sensor invalid / timeout / out-of-range / disconnected -> immediate `OFF` -> persist NVS `FAULT_LOCKED("sensor_invalid")` -> ACK `failed`
     - Network/backend heartbeat lost during active run for `> LOCAL_NET_LOSS_STOP_S` (default `15s`) -> immediate `OFF` -> persist NVS `FAULT_LOCKED("network_loss_during_run")` -> buffer ACK `failed`
     - Monotonic elapsed runtime `>= min(command.duration_seconds, LOCAL_HARD_MAX_RUNTIME_S)` -> `OFF` -> `IDLE` -> ACK `completed`
     - `stop` command received -> immediate `OFF` -> `IDLE` -> ACK `completed`
4. **`FAULT_LOCKED`**:
   - Pump forced `OFF` continuously.
   - All `start` commands rejected with `status: "rejected", reason: "physical_interlock_locked"`.
   - **`STOP` command keeps pump `OFF`, ACKs `completed`, and NEVER clears `FAULT_LOCKED`.**
   - **No automatic restart** after fault clearance or reboot.
   - **Physical Reset Only**: Clearing `FAULT_LOCKED` requires an explicit physical manual reset action on the hardware (after physical inspection confirms sensors are dry/clear/valid), which clears the NVS latch and emits telemetry with `physical_reset_cleared: true`. Resolving an incident in the web UI or API never clears `FAULT_LOCKED`.

### 3.3 Per-Pump Safety Requirements & Commissioning Gate
- **Smart V1 (`pump_role = 'bench_test'`)**: Minimum required local protection: `["leak_probe"]` + hard max runtime (`<= 30s`). `autonomous_allowed` is permanently `false` (supervised manager-initiated bench `START` only; autonomous `STOP` allowed).
- **Circular V2 (`pump_role = 'recovery'`)**: Required local protections: `["leak_probe", "source_low_float", "destination_full_float", "calibrated_level_sensors"]` + hard max runtime. Autonomous `START` cannot be enabled by a manager toggling an API boolean; it requires verified physical commissioning via `python -m app.cli commission-pump` recording witness evidence for every safety stop and calibration test. Any subsequent change to pump topology, `required_safety_sensors`, `max_runtime_seconds`, linked tank calibration/capacity, `device_tanks` assignment, or device revocation automatically invalidates commissioning and disarms `autonomous_allowed = false`.

---

## 4. TBD Hardware Commissioning Table (Populated Only After Photos & Datasheets)

| Parameter | Status | Blocking Dependency |
|---|---|---|
| Exact ESP32 module & board revision | **TBD** | Board photo / label verification |
| Ultrasonic sensor model & 5V->3.3V echo divider values | **TBD** | Component purchase & datasheet |
| Moisture/leak probe interface (analog/digital threshold) | **TBD** | Existing probe test & photo |
| Float switch wiring (NO/NC, pull-up/pull-down) | **TBD** | Component purchase & multimeter check |
| Relay module active polarity (HIGH/LOW) & flyback diode | **TBD** | Relay module photo & bench test |
| Pump voltage/current rating & DC PSU rating | **TBD** | Pump label & PSU rating check |
| GPIO pin map (sensors, relays, physical reset button) | **TBD** | Above component ratings finalized |
| Tank dimensions & cm-to-liters calibration curves (`fresh`, `grey`, `recovered`) | **TBD** | Measured water fill test on actual demo tanks |
