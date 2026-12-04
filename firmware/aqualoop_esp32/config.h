#pragma once

// ============================================================================
// AquaLoop AI — ESP32 Firmware Configuration & Proposed GPIO Allocation
// ============================================================================
// IMPORTANT SAFETY NOTICE (docs/HARDWARE_SPEC.md):
//   - All GPIO assignments below are PROPOSED for ESP32 DevKit (ESP-WROOM-32)
//     and avoid flash pins (6-11), boot-strapping pins (0, 2, 5, 12, 15),
//     ADC2 Wi-Fi conflicts, and input-only pin misuse (34-39).
//   - DO NOT energize any pump or relay until voltage/current ratings, relay
//     active polarity (HIGH vs LOW), and wiring are physically verified.
//   - Relay output actuation and all Stage B Circular V2 features are DISABLED
//     BY DEFAULT in firmware until explicitly enabled after bench verification.
// ============================================================================

#define AQUALOOP_FIRMWARE_VERSION "0.1.0-smart-v1"

// ----------------------------------------------------------------------------
// Stage Feature Gates (Fail-Safe Defaults)
// ----------------------------------------------------------------------------

// Set to 1 ONLY AFTER verifying relay trigger polarity (HIGH vs LOW),
// isolating pump power from the breadboard, and passing Stage A sensor tests.
// When 0, the safety FSM still executes completely and logs [RELAY-DRY-RUN],
// while keeping the relay output unenergized.
#ifndef AQUALOOP_ENABLE_RELAY_OUTPUT
#define AQUALOOP_ENABLE_RELAY_OUTPUT 0
#endif

// Stage A Optional Hardware Flags (enable only when physically wired & tested)
#ifndef AQUALOOP_ENABLE_SECONDARY_LEAK_PROBE
#define AQUALOOP_ENABLE_SECONDARY_LEAK_PROBE 0
#endif

#ifndef AQUALOOP_ENABLE_DHT_SENSOR
#define AQUALOOP_ENABLE_DHT_SENSOR 0
#endif

// Stage A Physical Reset Pushbutton (wire between PIN_RESET_BUTTON and GND).
// Set to 1 once the momentary pushbutton is wired; hold >= 1000 ms while
// sensors read healthy & clear to unlock a persisted NVS FAULT_LOCKED state.
#ifndef AQUALOOP_ENABLE_PHYSICAL_RESET_BUTTON
#define AQUALOOP_ENABLE_PHYSICAL_RESET_BUTTON 1
#endif

// Stage B Circular V2 Hardware Modules (DISABLED BY DEFAULT — uncommissioned)
// Do NOT enable until HC-SR04 5V->3.3V echo voltage dividers, float switches,
// tank cm-to-liter calibration tables, and physical commissioning are complete.
#ifndef AQUALOOP_ENABLE_STAGE_B_ULTRASONIC
#define AQUALOOP_ENABLE_STAGE_B_ULTRASONIC 0
#endif

#ifndef AQUALOOP_ENABLE_STAGE_B_FLOATS
#define AQUALOOP_ENABLE_STAGE_B_FLOATS 0
#endif

#ifndef AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP
#define AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP 0
#endif

// ----------------------------------------------------------------------------
// Proposed GPIO Allocation — ESP32 DevKit (ESP-WROOM-32)
// ----------------------------------------------------------------------------
// Stage A (Smart V1):
//   GPIO 34: Primary capacitive moisture / leak probe (ADC1_CH6, input-only)
//   GPIO 35: Secondary capacitive moisture probe (ADC1_CH7, input-only, optional)
//   GPIO 4:  DHT11/DHT22 temperature & humidity sensor (optional diagnostics)
//   GPIO 26: Bench pump relay control output (TBD polarity; disabled by default)
//   GPIO 27: Physical safety reset pushbutton (INPUT_PULLUP, active-LOW to GND)
//
// Stage B (Circular V2 — disabled by default):
//   GPIO 25: Recovery pump relay control output (TBD polarity)
//   GPIO 32: Grey tank source_low float switch (INPUT_PULLUP; NO/NC TBD)
//   GPIO 33: Recovered tank destination_full float switch (INPUT_PULLUP; NO/NC TBD)
//   GPIO 16/17: HC-SR04 #1 Fresh tank TRIG / ECHO (ECHO requires 5V->3.3V divider!)
//   GPIO 18/19: HC-SR04 #2 Grey tank TRIG / ECHO (ECHO requires 5V->3.3V divider!)
//   GPIO 21/22: HC-SR04 #3 Recovered tank TRIG / ECHO (ECHO requires 5V->3.3V divider!)

#define PIN_LEAK_PROBE_1_ADC 34
#define PIN_LEAK_PROBE_2_ADC 35
#define PIN_DHT_DATA 4
#define PIN_BENCH_PUMP_RELAY 26
#define PIN_RESET_BUTTON 27

#define PIN_RECOVERY_PUMP_RELAY 25
#define PIN_FLOAT_SOURCE_LOW 32
#define PIN_FLOAT_DEST_FULL 33

#define PIN_US_FRESH_TRIG 16
#define PIN_US_FRESH_ECHO 17
#define PIN_US_GREY_TRIG 18
#define PIN_US_GREY_ECHO 19
#define PIN_US_RECOVERED_TRIG 21
#define PIN_US_RECOVERED_ECHO 22

// ----------------------------------------------------------------------------
// Relay & Switch Polarity (UNVERIFIED TBD — Confirm on Bench Before Enabling!)
// ----------------------------------------------------------------------------
// Many single/dual relay modules are active-LOW (LOW energizes coil, HIGH = OFF),
// while some solid-state or transistor boards are active-HIGH.
// VERIFY YOUR RELAY MODULE WITH NO PUMP CONNECTED BEFORE SETTING
// AQUALOOP_ENABLE_RELAY_OUTPUT = 1!
#ifndef AQUALOOP_RELAY_ACTIVE_LOW
#define AQUALOOP_RELAY_ACTIVE_LOW 1
#endif

// Float switch trigger logic (TBD — verify with multimeter in Stage B):
// 1 => tripped when GPIO reads LOW (closed to GND with INPUT_PULLUP)
// 0 => tripped when GPIO reads HIGH (opened from GND with INPUT_PULLUP — fail-safe wire-break)
#ifndef AQUALOOP_FLOAT_SOURCE_LOW_ACTIVE_LOW
#define AQUALOOP_FLOAT_SOURCE_LOW_ACTIVE_LOW 1
#endif

#ifndef AQUALOOP_FLOAT_DEST_FULL_ACTIVE_LOW
#define AQUALOOP_FLOAT_DEST_FULL_ACTIVE_LOW 1
#endif

// DHT sensor type (11 for DHT11, 22 for DHT22 — confirm your sensor package)
#ifndef AQUALOOP_DHT_TYPE
#define AQUALOOP_DHT_TYPE 11
#endif

// ----------------------------------------------------------------------------
// Capacitive Moisture / Leak Probe Calibration (PROPOSED INITIAL DEFAULTS)
// ----------------------------------------------------------------------------
// Standard 3.3V capacitive moisture sensors output a HIGHER ADC value in dry
// air (~2600-3200) and a LOWER ADC value in water (~1100-1700).
// Record your exact dry/wet ADC values during Stage A Step 1 and update these!
#ifndef AQUALOOP_MOISTURE_WET_IS_LOWER_ADC
#define AQUALOOP_MOISTURE_WET_IS_LOWER_ADC 1
#endif

// ADC readings outside [MIN_VALID, MAX_VALID] for consecutive ticks indicate
// a shorted or disconnected sensor wire -> fail-safe sensor_disconnected fault.
#ifndef AQUALOOP_MOISTURE_MIN_VALID_ADC
#define AQUALOOP_MOISTURE_MIN_VALID_ADC 100
#endif

#ifndef AQUALOOP_MOISTURE_MAX_VALID_ADC
#define AQUALOOP_MOISTURE_MAX_VALID_ADC 4050
#endif

// Hysteresis thresholds (for WET_IS_LOWER_ADC == 1):
//   adc <= LEAK_TRIP_ADC  -> wet / leak detected
//   adc >= LEAK_CLEAR_ADC -> dry / clear (eligible for manual physical reset)
#ifndef AQUALOOP_MOISTURE_LEAK_TRIP_ADC
#define AQUALOOP_MOISTURE_LEAK_TRIP_ADC 2100
#endif

#ifndef AQUALOOP_MOISTURE_LEAK_CLEAR_ADC
#define AQUALOOP_MOISTURE_LEAK_CLEAR_ADC 2350
#endif

// Consecutive 25 ms ticks required to confirm leak or sensor disconnect:
// 2 ticks * 25 ms = 50 ms (strictly <= 100 ms local cutoff budget!)
#define AQUALOOP_LEAK_DEBOUNCE_TICKS 2
#define AQUALOOP_SENSOR_FAULT_DEBOUNCE_TICKS 10  // 250 ms for stuck rail fault
#define AQUALOOP_RESET_HOLD_MS 1000              // 1.0 s deliberate physical button hold

// ----------------------------------------------------------------------------
// Local Safety Timing & Protocol Constants (docs/HARDWARE_SPEC.md)
// ----------------------------------------------------------------------------
#define AQUALOOP_SAFETY_TICK_MS 25               // <= 50 ms local safety task cadence
#define AQUALOOP_BENCH_HARD_MAX_RUNTIME_S 30     // Smart V1 bench_test max runtime (<= 30s)
#define AQUALOOP_RECOVERY_HARD_MAX_RUNTIME_S 60  // Circular V2 recovery max runtime (TBD)
#define AQUALOOP_LOCAL_NET_LOSS_STOP_S 15        // Cut pump if backend contact lost > 15s
#define AQUALOOP_MAX_CMD_RTT_MS 5000             // Reject START if HTTP RTT > 5s
#define AQUALOOP_CMD_EXPIRY_MARGIN_S 2           // Reject START if utc >= expires_at - 2s

#define AQUALOOP_TELEMETRY_IDLE_MS 12000         // 10-15s in IDLE
#define AQUALOOP_TELEMETRY_RUNNING_MS 2500       // 2-3s in RUNNING
#define AQUALOOP_COMMAND_POLL_MS 3500            // 3-5s command poll cadence
#define AQUALOOP_HTTP_TIMEOUT_MS 4500            // Keep HTTP timeout bounded

// ----------------------------------------------------------------------------
// Stage B Tank Calibration Stubs (UNVERIFIED TBD — Disabled by Default)
// ----------------------------------------------------------------------------
// Distance from HC-SR04 sensor face to water surface (cm) mapped linearly
// between empty_distance_cm (0 L) and full_distance_cm (capacity_liters).
// Replace ONLY after physically measuring your 3 containers in Stage B!
#define AQUALOOP_US_MIN_VALID_CM 2.0f
#define AQUALOOP_US_MAX_VALID_CM 200.0f

#define AQUALOOP_FRESH_TANK_CAPACITY_L 20.0f
#define AQUALOOP_FRESH_TANK_EMPTY_CM 35.0f
#define AQUALOOP_FRESH_TANK_FULL_CM 5.0f

#define AQUALOOP_GREY_TANK_CAPACITY_L 20.0f
#define AQUALOOP_GREY_TANK_EMPTY_CM 35.0f
#define AQUALOOP_GREY_TANK_FULL_CM 5.0f

#define AQUALOOP_RECOVERED_TANK_CAPACITY_L 20.0f
#define AQUALOOP_RECOVERED_TANK_EMPTY_CM 35.0f
#define AQUALOOP_RECOVERED_TANK_FULL_CM 5.0f
