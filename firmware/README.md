# AquaLoop AI — ESP32 Firmware & Beginner Hardware Handover Guide

This directory contains the ESP32 Arduino C++ firmware (`aqualoop_esp32`), the Git-tracked credentials template (`secrets.h.example`), and the host C++17 safety/protocol verification suite (`tests/`).

> **CRITICAL SAFETY RULES — READ FIRST**
> 1. **DO NOT wire or power the full hardware assembly at once.** Follow the step-by-step sequence below starting with **ESP32 + ONE capacitive moisture sensor ONLY**.
> 2. **DO NOT energize any pump or relay** until you verify your adapter voltage, pump voltage/current rating, and relay trigger polarity (`active-LOW` vs `active-HIGH`) with **no pump connected**.
> 3. **NEVER route pump motor current through a solderless breadboard or thin Dupont jumper wires.** Pump power must use appropriately rated wire/terminal blocks isolated from the ESP32 breadboard.
> 4. **HC-SR04 `ECHO` pins output 5V.** Never connect an HC-SR04 `ECHO` pin directly to an ESP32 3.3V GPIO — always install a verified 5V → 3.3V voltage divider (e.g., `1 kΩ` series + `2 kΩ` to GND) first.
> 5. **Relay output (`AQUALOOP_ENABLE_RELAY_OUTPUT`) and all Stage B Circular V2 features are DISABLED (`0`) by default** in [`aqualoop_esp32/config.h`](./aqualoop_esp32/config.h).

---

## 1. Firmware Architecture Overview

| File | Responsibility |
|---|---|
| `aqualoop_esp32/aqualoop_esp32.ino` | Main sketch launching two isolated FreeRTOS tasks: **Local Safety Task** (Core 1, Priority 3, 25 ms period, zero network I/O) and **Network Task** (Core 0, Priority 1, Wi-Fi/SNTP/HTTPS). |
| `aqualoop_esp32/config.h` | Stage A/B feature gates (safe defaults = OFF), proposed GPIO pin map, moisture calibration thresholds, and safety timing constants. |
| `aqualoop_esp32/safety_core.h/.cpp` | Pure deterministic safety state machine (`BOOT_SAFE` → `IDLE` → `RUNNING` → `FAULT_LOCKED`), 32-entry NVS command replay ring, per-pump `STOP` barrier, freshness/expiry validation, and sensor math. |
| `aqualoop_esp32/protocol_json.h/.cpp` | Exact JSON serialization/parsing matching FastAPI `StrictRequestModel` (`/telemetry`, `/commands/next`, `/commands/{id}/ack`). |
| `aqualoop_esp32/nvs_store.h/.cpp` | ESP32 NVS (`Preferences`) atomic blob persistence with FNV-1a integrity check across reboots. |
| `aqualoop_esp32/sensors.h/.cpp` | Stage A capacitive leak probe + physical reset button + optional DHT diagnostics; modular Stage B HC-SR04 ultrasonic + float switch drivers (disabled by default). |
| `aqualoop_esp32/net_client.h/.cpp` | Non-blocking Wi-Fi reconnect, SNTP UTC clock sync, and **verified TLS HTTPS** (`useBuiltinCACertBundle()` or pinned PEM CA; `setInsecure()` is never used). |
| `secrets.h.example` | Tracked template. Copy to `aqualoop_esp32/secrets.h` (gitignored) before flashing. |

---

## 2. Exact Arduino IDE Setup Instructions

### 2.1 Board Package & Settings
1. Open **Arduino IDE 2.x**.
2. Confirm the Espressif ESP32 board package is installed (`Tools → Board → Boards Manager → esp32 by Espressif Systems` — verified locally with **v3.3.12**).
3. Select the exact board and port:
   - **Board**: `ESP32 Dev Module` (`esp32:esp32:esp32`)
   - **Port**: `COM5` (confirm in Windows Device Manager if USB port changes)
   - **Upload Speed**: `115200` (or `921600` if previously stable on your USB cable)
   - **CPU Frequency**: `240MHz (WiFi/BT)`
   - **Flash Mode**: `QIO`
   - **Partition Scheme**: `Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)`
   - **Core Debug Level**: `None`
4. Open **Serial Monitor** at **`115200 baud`** (`Newline`).

### 2.2 Required Libraries (`Sketch → Include Library → Manage Libraries`)
| Library | Required For | Status |
|---|---|---|
| **ArduinoJson** by Benoit Blanchon (`7.x`, verified `7.4.3`) | **Required** (Stage A & B JSON serialization/parsing) | Installed |
| **DHT sensor library** (`1.4.x`) + **Adafruit Unified Sensor** (`1.1.x`) | **Optional** (only if you set `AQUALOOP_ENABLE_DHT_SENSOR 1`) | Installed |
| Built-in ESP32 Core libraries (`WiFi`, `WiFiClientSecure`, `HTTPClient`, `Preferences`) | Included with `esp32:esp32` core | Built-in |

### 2.3 Creating Your Local Git-Ignored `secrets.h`
1. Copy `firmware/secrets.h.example` to **`firmware/aqualoop_esp32/secrets.h`** (both `firmware/secrets.h` and `firmware/aqualoop_esp32/secrets.h` are in `.gitignore`).
2. For **Step 1 (offline ESP32 + 1 moisture sensor calibration)**, you can leave the placeholder credentials as-is — the firmware automatically starts in safe **offline local-only mode** while still running the full local safety loop and printing raw ADC values on Serial Monitor!
3. **Never** commit `secrets.h` or paste real secrets into `secrets.h.example`.

---

## 3. Proposed GPIO Allocation Table (ESP32 DevKit / ESP-WROOM-32)

> **Status: PROPOSED — Review against your board silkscreen labels before wiring.**
> Avoids SPI flash pins (`GPIO 6–11`), boot-strapping pins (`GPIO 0, 2, 5, 12, 15`), ADC2 Wi-Fi conflicts (`GPIO 0, 2, 4, 12–15, 25–27` are never used for `analogRead`), and input-only misuse (`GPIO 34–39` have no internal pull-ups and are used strictly for analog sensor inputs).

| Signal / Component | Stage | Proposed GPIO | Mode / Peripheral | Safety & Electrical Notes |
|---|---|---:|---|---|
| **Capacitive Moisture / Leak Probe #1** | Stage A | **GPIO 34** | Analog Input (`ADC1_CH6`) | Input-only ADC1 pin (safe alongside Wi-Fi). Power probe from **3.3V** (not 5V) so analog output stays ≤ 3.3V. |
| **Capacitive Moisture Probe #2 (Optional)** | Stage A | **GPIO 35** | Analog Input (`ADC1_CH7`) | Disabled by default (`AQUALOOP_ENABLE_SECONDARY_LEAK_PROBE 0`). |
| **DHT11 / DHT22 Data (Optional)** | Stage A | **GPIO 4** | Bidirectional Digital | Local diagnostics only; disabled by default (`AQUALOOP_ENABLE_DHT_SENSOR 0`). |
| **Bench Pump Relay Control (CH1)** | Stage A | **GPIO 26** | Digital Output | Non-strapping GPIO. Relay active polarity (`HIGH` vs `LOW`) is **TBD** — keep `AQUALOOP_ENABLE_RELAY_OUTPUT 0` until verified! |
| **Physical Safety Reset Pushbutton** | Stage A/B | **GPIO 27** | Digital Input (`INPUT_PULLUP`) | Wire momentary switch between **GPIO 27** and **GND**. Hold ≥ 1.0 s while sensors are dry/healthy to clear `FAULT_LOCKED`. |
| **Recovery Pump Relay Control (CH2)** | Stage B | **GPIO 25** | Digital Output | Disabled by default (`AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP 0`). Requires Circular V2 commissioning. |
| **Float Switch: Grey `source_low`** | Stage B | **GPIO 32** | Digital Input (`INPUT_PULLUP`) | Disabled by default (`AQUALOOP_ENABLE_STAGE_B_FLOATS 0`). Verify NO/NC polarity with multimeter before wiring. |
| **Float Switch: Recovered `destination_full`** | Stage B | **GPIO 33** | Digital Input (`INPUT_PULLUP`) | Disabled by default. Verify NO/NC polarity with multimeter before wiring. |
| **HC-SR04 #1 (Fresh Tank) TRIG / ECHO** | Stage B | **GPIO 16 / GPIO 17** | Output / Divided 3.3V Input | Disabled by default (`AQUALOOP_ENABLE_STAGE_B_ULTRASONIC 0`). **5V→3.3V resistor divider mandatory on ECHO (GPIO 17)!** |
| **HC-SR04 #2 (Grey Tank) TRIG / ECHO** | Stage B | **GPIO 18 / GPIO 19** | Output / Divided 3.3V Input | **5V→3.3V resistor divider mandatory on ECHO (GPIO 19)!** |
| **HC-SR04 #3 (Recovered) TRIG / ECHO** | Stage B | **GPIO 21 / GPIO 22** | Output / Divided 3.3V Input | **5V→3.3V resistor divider mandatory on ECHO (GPIO 22)!** |

---

## 4. Power & Electrical Compatibility Checklist (Verify Before Wiring Relay or Pump)

Record each physical label / multimeter reading before connecting power:

- [ ] **External DC Adapter**: Confirm printed output voltage (`___ V DC`, e.g., 5V / 9V / 12V) and max current (`___ A`). Confirm it is DC (not AC).
- [ ] **Mini DC Water Pump**: Confirm rated operating voltage (`___ V DC`, commonly 3–6V or 12V), stall/running current (`___ A`), and whether it is **submersible-only** (do not run dry!) or **self-priming**.
- [ ] **Adapter ↔ Pump Match**: Confirm adapter voltage matches the pump's rated voltage and adapter current ≥ 1.5× pump stall current.
- [ ] **Relay Module Coil & Trigger**: Confirm relay module VCC requirement (`3.3V` vs `5V`), optocoupler/transistor trigger compatibility with ESP32 **3.3V GPIO**, and whether coil energizes on **LOW** (`AQUALOOP_RELAY_ACTIVE_LOW 1`) or **HIGH** (`0`).
- [ ] **Inductive Protection**: Confirm whether a flyback diode (e.g., `1N4007` or `1N5819`, cathode to pump `+`, anode to pump `-`) is installed across the DC pump terminals to suppress back-EMF spikes.
- [ ] **Power Path Isolation**: Confirm pump power wires run directly from DC adapter → relay `COM`/`NO` screw terminals → pump (NEVER through the breadboard rails or thin Dupont wires). Keep all electronics elevated and dry away from water trays.
- [ ] **Ultrasonic Level Shifting (Stage B)**: Confirm `1 kΩ` (from HC-SR04 `ECHO` to ESP32 GPIO) and `2 kΩ` (from ESP32 GPIO to `GND`) — or `10 kΩ / 20 kΩ` — so 5V echo is scaled to `~3.33V`.

---

## 5. Step-by-Step Component Verification Sequence

> **Stop and verify each step completely before wiring the next component.**

### Step 1 — ESP32 + ONE Capacitive Moisture Sensor ONLY (Start Here!)
**Wiring (USB-powered ESP32 only; NO relay, NO pump, NO external power adapter):**
- Capacitive Sensor `VCC` → ESP32 **`3V3`** (NEVER `5V`/`VIN` — prevents > 3.3V on GPIO 34!)
- Capacitive Sensor `GND` → ESP32 **`GND`**
- Capacitive Sensor `AOUT` (or `AUOT`/`SIG`) → ESP32 **`GPIO 34`**

**Test Procedure:**
1. Copy `firmware/secrets.h.example` to `firmware/aqualoop_esp32/secrets.h` (leave placeholders for offline test, or leave relay output at `0`).
2. Open `firmware/aqualoop_esp32/aqualoop_esp32.ino` in Arduino IDE, verify compilation (`Sketch → Verify/Compile`), and once approved upload to `COM5`.
3. Open Serial Monitor (`115200 baud`).
4. Hold the capacitive probe in **dry air** for 10 seconds and note `moisture_adc`.
5. Touch the sensing end (NOT the top electronics/components!) to a **damp paper towel or shallow cup of clean water** (keep the top PCB/connector completely dry!) and note `moisture_adc`.
6. Confirm state transitions `IDLE → FAULT_LOCKED (reason=leak_detected)` immediately when wet!
7. Unplug `AOUT` from GPIO 34 briefly or touch `AOUT` to `GND` (never 5V) to observe `sensor_disconnected` protection.
8. Press the ESP32 `EN` (reset) button while dry and verify `FAULT_LOCKED` **persists across reboot** (`boot_id` increments, `initial_state=FAULT_LOCKED`).

**Expected Serial Monitor Output (Step 1):**
```text
============================================================
 AquaLoop AI — ESP32 Edge Controller (Smart V1 / Modular V2)
 Firmware: 0.1.0-smart-v1 | Relay Output: DRY-RUN (SAFE OFF) | Stage B: DISABLED (DEFAULT)
============================================================
[BOOT] boot_id=1 boot_session_id=7a3f91c0 initial_state=BOOT_SAFE fault_locked=false (none)
[NET] Offline local-only mode: secrets.h has placeholder credentials or non-HTTPS URL.
[SAFETY] State transition: BOOT_SAFE -> IDLE (locked=false, reason=none, relay_mode=DRY_RUN)
[DIAG] state=IDLE | moisture_adc=2890 (health=0, leak=DRY) | reset_btn=open | pump_bench=OFF | wifi=DOWN | sntp=UNSYNCED
... (touch probe to damp cloth) ...
[SAFETY] State transition: IDLE -> FAULT_LOCKED (locked=true, reason=leak_detected, relay_mode=DRY_RUN)
[DIAG] state=FAULT_LOCKED | moisture_adc=1480 (health=0, leak=WET) | reset_btn=open | pump_bench=OFF | wifi=DOWN | sntp=UNSYNCED
... (press ESP32 EN reset button — fault persists across reboot!) ...
[BOOT] boot_id=2 boot_session_id=c419ab02 initial_state=FAULT_LOCKED fault_locked=true (leak_detected)
```
Update `AQUALOOP_MOISTURE_LEAK_TRIP_ADC` and `AQUALOOP_MOISTURE_LEAK_CLEAR_ADC` in `config.h` using your observed dry/wet midpoint (e.g., if dry = `2900` and wet = `1500`, set trip = `2100`, clear = `2350`).

---

### Step 2 — Physical Safety Reset Pushbutton (Still NO Relay / NO Pump)
**Wiring:**
- Momentary pushbutton pin 1 → ESP32 **`GPIO 27`**
- Momentary pushbutton pin 2 → ESP32 **`GND`**
*(If your physical pushbutton has not arrived yet, you can momentarily bridge GPIO 27 to GND with a jumper wire for 1.5 seconds while the probe is dry.)*

**Test Procedure:**
1. While `state=FAULT_LOCKED` and probe is **WET**, hold the reset button for 2 seconds → confirm it **refuses to unlock**.
2. Wipe the probe dry (`leak=DRY`), then hold the reset button for ≥ 1.0 second → confirm transition `FAULT_LOCKED -> IDLE` and `physical_reset_cleared` flag queued!

**Expected Serial Monitor Output (Step 2):**
```text
[DIAG] state=FAULT_LOCKED | moisture_adc=2880 (health=0, leak=DRY) | reset_btn=HELD | pump_bench=OFF | wifi=DOWN | sntp=UNSYNCED
[SAFETY] State transition: FAULT_LOCKED -> IDLE (locked=false, reason=none, relay_mode=DRY_RUN)
```

---

### Step 3 — Authenticated Cloud Telemetry & Dry-Run Command Testing (Still NO Pump!)
1. Register the real ESP32 device on your `real` site (see Section 6 below) and fill `firmware/aqualoop_esp32/secrets.h` with:
   - Your 2.4 GHz Wi-Fi SSID & password
   - HTTPS Backend API URL (Cloudflare Tunnel `https://<host>/api/v1` or Cloud Run `https://<host>/api/v1`)
   - `AQUALOOP_DEVICE_ID`, `AQUALOOP_DEVICE_SECRET`, and (once created) `AQUALOOP_BENCH_PUMP_ID`
2. Keep `AQUALOOP_ENABLE_RELAY_OUTPUT 0` (dry-run mode).
3. Flash and observe verified TLS HTTPS telemetry + SNTP UTC sync + command poll/ACK lifecycle!

**Expected Serial Monitor Output (Step 3):**
```text
[NET] Connecting to Wi-Fi SSID: YourNetwork2G
[NET] SNTP UTC clock sync initiated.
[NET] Telemetry OK (HTTP 200) seq=1 boot=3 state=IDLE
... (manager sends supervised bench START for 10s from API/UI) ...
[NET] Command cmd=<uuid> action=1 -> ACK accepted (pump_started) HTTP 200 (rtt=185ms)
[SAFETY] State transition: IDLE -> RUNNING (locked=false, reason=none, relay_mode=DRY_RUN)
... (wet probe touched mid-run OR 10s finishes) ...
[SAFETY] State transition: RUNNING -> IDLE (locked=false, reason=none, relay_mode=DRY_RUN)
[NET] ACK sent cmd=<uuid> status=completed reason=runtime_completed -> HTTP 200
```
Also verify **offline leak cutoff**: disconnect Wi-Fi hotspot while `RUNNING` (dry-run), touch wet probe, confirm `RUNNING -> FAULT_LOCKED` within ≤ 100 ms (`[SAFETY]` logs immediately without waiting on HTTP!).

---

### Step 4 — Relay Module Polarity Test (NO Pump, NO External DC Supply Yet!)
**Wiring (low-voltage logic side ONLY; relay screw terminals `COM`/`NO`/`NC` completely disconnected):**
- Relay `VCC` → `3V3` or `VIN` (5V USB) **per your relay datasheet**
- Relay `GND` → ESP32 **`GND`**
- Relay `IN` → ESP32 **`GPIO 26`**

**Test Procedure:**
1. Set `AQUALOOP_ENABLE_RELAY_OUTPUT 1` in `config.h` and flash.
2. Confirm on boot (`BOOT_SAFE` / `IDLE`) that the relay coil is **OFF** (LED off, multimeter shows `COM–NO` open circuit). If the relay clicks **ON** at boot instead of OFF, immediately unplug USB and flip `AQUALOOP_RELAY_ACTIVE_LOW` (`1` ↔ `0`)!
3. Issue a supervised 5-second manager bench `START` and confirm the relay clicks **ON** for 5 seconds, clicks **OFF**, and immediately clicks **OFF** if the wet probe is touched.

---

### Step 5 — Supervised Mini DC Pump Bench Test (Only After Steps 1–4 Pass & Checklist Complete!)
- Wire external DC adapter `+` → relay `COM`, relay `NO` → pump `+`, pump `-` → DC adapter `-` (with flyback diode across pump terminals; pump submerged if submersible; zero pump current on breadboard).
- Keep `AQUALOOP_BENCH_HARD_MAX_RUNTIME_S <= 30` and run supervised manager bench tests only.

---

### Stage B — Circular V2 Expansion (Future, After Additional Parts Arrive)
1. Install 3× HC-SR04 sensors with **5V→3.3V echo voltage dividers** on GPIOs `16/17`, `18/19`, `21/22` and physically measure `empty_distance_cm` & `full_distance_cm` for each tank.
2. Install `source_low` (GPIO 32) and `destination_full` (GPIO 33) float switches and verify NO/NC polarity with a multimeter.
3. Enable `AQUALOOP_ENABLE_STAGE_B_ULTRASONIC`, `AQUALOOP_ENABLE_STAGE_B_FLOATS`, and `AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP` only after calibration and running `python -m app.cli commission-pump` with witness evidence.

---

## 6. Creating & Authenticating the Real ESP32 Device Later (Do Not Run Until Approved)

Once you are ready to connect the physical ESP32 to a `real` site (`mode = "real"`):

1. **Create the ESP32 device** (as an authenticated `manager` using your Supabase JWT):
   ```http
   POST /api/v1/sites/{site_id}/devices
   Authorization: Bearer <MANAGER_JWT>
   Content-Type: application/json

   {
     "name": "ESP32 Bench Node 1",
     "device_kind": "esp32",
     "firmware_version": "0.1.0-smart-v1"
   }
   ```
   Copy the returned **`device.id`** and one-time **`device_secret`** (`aql_dev_...`) directly into your gitignored `firmware/aqualoop_esp32/secrets.h`.
2. *(Optional for Stage A bench pump test)* **Register the bench pump** owned by this device:
   ```http
   POST /api/v1/sites/{site_id}/pumps
   Authorization: Bearer <MANAGER_JWT>
   Content-Type: application/json

   {
     "name": "Smart V1 Bench Pump",
     "device_id": "<DEVICE_UUID>",
     "pump_role": "bench_test",
     "max_runtime_seconds": 30,
     "required_safety_sensors": ["leak_probe"]
   }
   ```
   Copy the returned **`id`** into `AQUALOOP_BENCH_PUMP_ID` in `secrets.h`.
3. *(Stage B only, once ultrasonic sensors are wired & calibrated)* Bind tank assignments via `POST /api/v1/sites/{site_id}/devices/{device_id}/tanks/{tank_id}`.

---

## 7. Running Automated Firmware Verification Locally

- **Host C++17 safety/protocol unit & scenario tests** (compiles exact `safety_core.cpp` + `protocol_json.cpp`):
  ```powershell
  powershell -ExecutionPolicy Bypass -File firmware/tests/run_tests.ps1
  ```
- **ESP32 Sketch Compilation Check** (without real secrets):
  ```powershell
  & "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe" `
    compile --fqbn esp32:esp32:esp32 `
    --build-path "firmware/build/stage_a" `
    --build-property "compiler.cpp.extra_flags=-DAQUALOOP_COMPILE_CHECK_ONLY" `
    "firmware/aqualoop_esp32"
  ```
