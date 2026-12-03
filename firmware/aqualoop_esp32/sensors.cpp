#include "sensors.h"

#ifdef ARDUINO
#include <Arduino.h>
#include <cstring>
#include "config.h"

#if AQUALOOP_ENABLE_DHT_SENSOR
#include <DHT.h>
#endif

namespace aqualoop {

namespace {

#if AQUALOOP_ENABLE_DHT_SENSOR
DHT g_dht(PIN_DHT_DATA, (AQUALOOP_DHT_TYPE == 22) ? DHT22 : DHT11);
#endif

constexpr uint32_t kUltrasonicStepIntervalMs = 350;
constexpr uint32_t kUltrasonicPulseTimeoutUs = 20000;  // ~3.4 m max, <= 20 ms bounded
constexpr uint32_t kDhtReadIntervalMs = 3000;

int relayOffLevel() {
  return AQUALOOP_RELAY_ACTIVE_LOW ? HIGH : LOW;
}

int relayOnLevel() {
  return AQUALOOP_RELAY_ACTIVE_LOW ? LOW : HIGH;
}

}  // namespace

void Esp32RelayDriver::writePinSafe(int pin, bool on) {
#if AQUALOOP_ENABLE_RELAY_OUTPUT
  digitalWrite(pin, on ? relayOnLevel() : relayOffLevel());
#else
  (void)pin;
  (void)on;
#endif
}

void Esp32RelayDriver::initSafeOff() {
  pump_on_[0] = false;
  pump_on_[1] = false;
#if AQUALOOP_ENABLE_RELAY_OUTPUT
  // Pre-load OFF level before setting OUTPUT direction to prevent boot glitch.
  digitalWrite(PIN_BENCH_PUMP_RELAY, relayOffLevel());
  pinMode(PIN_BENCH_PUMP_RELAY, OUTPUT);
  digitalWrite(PIN_BENCH_PUMP_RELAY, relayOffLevel());

#if AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP
  digitalWrite(PIN_RECOVERY_PUMP_RELAY, relayOffLevel());
  pinMode(PIN_RECOVERY_PUMP_RELAY, OUTPUT);
  digitalWrite(PIN_RECOVERY_PUMP_RELAY, relayOffLevel());
#endif
#endif
}

void Esp32RelayDriver::setAllOff() {
  pump_on_[0] = false;
  pump_on_[1] = false;
  writePinSafe(PIN_BENCH_PUMP_RELAY, false);
#if AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP
  writePinSafe(PIN_RECOVERY_PUMP_RELAY, false);
#endif
}

void Esp32RelayDriver::setPump(PumpSlot slot, bool on) {
  if (slot == PumpSlot::kRecovery) {
#if !AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP
    // Stage B recovery pump is physically locked out unless explicitly enabled
    pump_on_[static_cast<size_t>(PumpSlot::kRecovery)] = false;
    return;
#endif
  }

  const size_t idx = static_cast<size_t>(slot);
  if (idx >= kMaxPumps) {
    return;
  }

#if AQUALOOP_ENABLE_RELAY_OUTPUT
  pump_on_[idx] = on;
  const int pin =
      (slot == PumpSlot::kBench) ? PIN_BENCH_PUMP_RELAY : PIN_RECOVERY_PUMP_RELAY;
  writePinSafe(pin, on);
#else
  // Dry-run mode: track logical state while keeping physical relay unenergized.
  pump_on_[idx] = on;
#endif
}

bool Esp32RelayDriver::isPumpOn(PumpSlot slot) const {
  const size_t idx = static_cast<size_t>(slot);
  return (idx < kMaxPumps) ? pump_on_[idx] : false;
}

void Esp32SensorSuite::begin(const TankCalibration tank_cals[kMaxTanks]) {
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_LEAK_PROBE_1_ADC, ADC_11db);

#if AQUALOOP_ENABLE_SECONDARY_LEAK_PROBE
  analogSetPinAttenuation(PIN_LEAK_PROBE_2_ADC, ADC_11db);
#endif

#if AQUALOOP_ENABLE_PHYSICAL_RESET_BUTTON
  pinMode(PIN_RESET_BUTTON, INPUT_PULLUP);
#endif

#if AQUALOOP_ENABLE_DHT_SENSOR
  g_dht.begin();
#endif

#if AQUALOOP_ENABLE_STAGE_B_FLOATS
  pinMode(PIN_FLOAT_SOURCE_LOW, INPUT_PULLUP);
  pinMode(PIN_FLOAT_DEST_FULL, INPUT_PULLUP);
#endif

  for (size_t i = 0; i < kMaxTanks; ++i) {
    tank_cals_[i] = tank_cals[i];
    cached_tanks_[i] = TankReadingSnapshot{};
    cached_tanks_[i].configured = tank_cals[i].enabled && tank_cals[i].tank_id[0] != '\0';
    if (cached_tanks_[i].configured) {
      std::strncpy(cached_tanks_[i].tank_id, tank_cals[i].tank_id, kMaxUuidLen - 1);
      cached_tanks_[i].health = SensorHealth::kInvalid;
      cached_tanks_[i].has_valid_liters = false;
    } else {
      cached_tanks_[i].health = SensorHealth::kDisabled;
    }
  }

#if AQUALOOP_ENABLE_STAGE_B_ULTRASONIC
  const int trig_pins[kMaxTanks] = {PIN_US_FRESH_TRIG, PIN_US_GREY_TRIG, PIN_US_RECOVERED_TRIG};
  const int echo_pins[kMaxTanks] = {PIN_US_FRESH_ECHO, PIN_US_GREY_ECHO, PIN_US_RECOVERED_ECHO};
  for (size_t i = 0; i < kMaxTanks; ++i) {
    if (tank_cals_[i].enabled) {
      pinMode(trig_pins[i], OUTPUT);
      digitalWrite(trig_pins[i], LOW);
      pinMode(echo_pins[i], INPUT);
    }
  }
#endif
}

int Esp32SensorSuite::readAveragedAdc(int pin) {
  int32_t sum = 0;
  for (int i = 0; i < 4; ++i) {
    sum += analogRead(pin);
  }
  return static_cast<int>(sum / 4);
}

bool Esp32SensorSuite::readUltrasonicCm(int trig_pin, int echo_pin, float* out_cm) {
#if AQUALOOP_ENABLE_STAGE_B_ULTRASONIC
  digitalWrite(trig_pin, LOW);
  delayMicroseconds(2);
  digitalWrite(trig_pin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trig_pin, LOW);
  const unsigned long dur_us = pulseIn(echo_pin, HIGH, kUltrasonicPulseTimeoutUs);
  if (dur_us == 0) {
    return false;
  }
  // Speed of sound ~0.0343 cm/us (round-trip / 2)
  *out_cm = (static_cast<float>(dur_us) * 0.0343f) * 0.5f;
  return true;
#else
  (void)trig_pin;
  (void)echo_pin;
  (void)out_cm;
  return false;
#endif
}

SensorSample Esp32SensorSuite::readAll(uint32_t now_ms) {
  SensorSample sample;

  MoistureThresholds mcfg;
  mcfg.wet_is_lower_adc = (AQUALOOP_MOISTURE_WET_IS_LOWER_ADC != 0);
  mcfg.min_valid_adc = AQUALOOP_MOISTURE_MIN_VALID_ADC;
  mcfg.max_valid_adc = AQUALOOP_MOISTURE_MAX_VALID_ADC;
  mcfg.leak_trip_adc = AQUALOOP_MOISTURE_LEAK_TRIP_ADC;
  mcfg.leak_clear_adc = AQUALOOP_MOISTURE_LEAK_CLEAR_ADC;

  // 1. Primary capacitive moisture / leak probe (Stage A)
  const int raw1 = readAveragedAdc(PIN_LEAK_PROBE_1_ADC);
  const MoistureEvalResult res1 = evaluateMoistureAdc(raw1, primary_wet_, mcfg);
  primary_wet_ = (res1.health == SensorHealth::kOk) ? res1.is_wet : false;
  sample.leak_probe_raw_adc = raw1;
  sample.leak_probe_health = res1.health;
  sample.leak_detected = primary_wet_;

  // 2. Optional secondary moisture probe (Stage A)
#if AQUALOOP_ENABLE_SECONDARY_LEAK_PROBE
  sample.secondary_probe_enabled = true;
  const int raw2 = readAveragedAdc(PIN_LEAK_PROBE_2_ADC);
  const MoistureEvalResult res2 = evaluateMoistureAdc(raw2, secondary_wet_, mcfg);
  secondary_wet_ = (res2.health == SensorHealth::kOk) ? res2.is_wet : false;
  sample.secondary_probe_raw_adc = raw2;
  sample.secondary_probe_health = res2.health;
  sample.secondary_leak_detected = secondary_wet_;
#else
  sample.secondary_probe_enabled = false;
  sample.secondary_probe_health = SensorHealth::kDisabled;
#endif

  // 3. Physical manual reset pushbutton (active-LOW to GND)
#if AQUALOOP_ENABLE_PHYSICAL_RESET_BUTTON
  sample.physical_reset_pressed = (digitalRead(PIN_RESET_BUTTON) == LOW);
#else
  sample.physical_reset_pressed = false;
#endif

  // 4. Optional local DHT temperature/humidity diagnostics (never sent as invalid schema fields)
#if AQUALOOP_ENABLE_DHT_SENSOR
  if (static_cast<uint32_t>(now_ms - last_dht_ms_) >= kDhtReadIntervalMs) {
    last_dht_ms_ = now_ms;
    const float h = g_dht.readHumidity();
    const float t = g_dht.readTemperature();
    if (!isnan(h) && !isnan(t)) {
      dht_valid_ = true;
      last_temp_c_ = t;
      last_hum_pct_ = h;
    } else {
      dht_valid_ = false;
    }
  }
  sample.dht_valid = dht_valid_;
  sample.temperature_c = last_temp_c_;
  sample.humidity_pct = last_hum_pct_;
#endif

  // 5. Stage B float switches (disabled by default)
#if AQUALOOP_ENABLE_STAGE_B_FLOATS
  sample.floats_enabled = true;
  sample.floats_health = SensorHealth::kOk;
  const int src_level = digitalRead(PIN_FLOAT_SOURCE_LOW);
  const int dst_level = digitalRead(PIN_FLOAT_DEST_FULL);
  sample.source_low =
      AQUALOOP_FLOAT_SOURCE_LOW_ACTIVE_LOW ? (src_level == LOW) : (src_level == HIGH);
  sample.destination_full =
      AQUALOOP_FLOAT_DEST_FULL_ACTIVE_LOW ? (dst_level == LOW) : (dst_level == HIGH);
#else
  sample.floats_enabled = false;
  sample.floats_health = SensorHealth::kDisabled;
  sample.source_low = false;
  sample.destination_full = false;
#endif

  // 6. Stage B ultrasonic tank level sensors (disabled by default; staggered polling)
#if AQUALOOP_ENABLE_STAGE_B_ULTRASONIC
  if (static_cast<uint32_t>(now_ms - last_ultrasonic_ms_) >= kUltrasonicStepIntervalMs) {
    last_ultrasonic_ms_ = now_ms;
    const int trig_pins[kMaxTanks] = {PIN_US_FRESH_TRIG, PIN_US_GREY_TRIG, PIN_US_RECOVERED_TRIG};
    const int echo_pins[kMaxTanks] = {PIN_US_FRESH_ECHO, PIN_US_GREY_ECHO, PIN_US_RECOVERED_ECHO};
    const size_t slot = next_ultrasonic_slot_ % kMaxTanks;
    next_ultrasonic_slot_ = static_cast<uint8_t>((slot + 1) % kMaxTanks);

    if (tank_cals_[slot].enabled) {
      float cm = 0.0f;
      if (!readUltrasonicCm(trig_pins[slot], echo_pins[slot], &cm)) {
        cached_tanks_[slot].health = SensorHealth::kDisconnected;
        cached_tanks_[slot].has_valid_liters = false;
        cached_tanks_[slot].current_liters = 0.0f;
      } else {
        float liters = 0.0f;
        if (distanceCmToLiters(cm, AQUALOOP_US_MIN_VALID_CM, AQUALOOP_US_MAX_VALID_CM,
                               tank_cals_[slot], &liters)) {
          cached_tanks_[slot].health = SensorHealth::kOk;
          cached_tanks_[slot].has_valid_liters = true;
          cached_tanks_[slot].current_liters = liters;
        } else {
          cached_tanks_[slot].health = SensorHealth::kInvalid;
          cached_tanks_[slot].has_valid_liters = false;
          cached_tanks_[slot].current_liters = 0.0f;
        }
      }
    }
  }
#endif

  for (size_t i = 0; i < kMaxTanks; ++i) {
    sample.tanks[i] = cached_tanks_[i];
  }
  return sample;
}

}  // namespace aqualoop
#endif
