#pragma once

#include <stdint.h>
#include "protocol_types.h"
#include "safety_core.h"

namespace aqualoop {

class Esp32RelayDriver : public IRelayDriver {
 public:
  Esp32RelayDriver() = default;

  // Must be called as the VERY FIRST GPIO operation in setup() before Wi-Fi init.
  void initSafeOff();

  void setAllOff() override;
  void setPump(PumpSlot slot, bool on) override;
  bool isPumpOn(PumpSlot slot) const override;

 private:
  void writePinSafe(int pin, bool on);
  bool pump_on_[kMaxPumps] = {false, false};
};

class Esp32SensorSuite {
 public:
  Esp32SensorSuite() = default;

  void begin(const TankCalibration tank_cals[kMaxTanks]);

  // Non-blocking sensor sampling called from the 25 ms Local Safety Task.
  SensorSample readAll(uint32_t now_ms);

 private:
  int readAveragedAdc(int pin);
  bool readUltrasonicCm(int trig_pin, int echo_pin, float* out_cm);

  bool primary_wet_ = false;
  bool secondary_wet_ = false;
  TankCalibration tank_cals_[kMaxTanks];
  TankReadingSnapshot cached_tanks_[kMaxTanks];
  uint32_t last_ultrasonic_ms_ = 0;
  uint8_t next_ultrasonic_slot_ = 0;
  uint32_t last_dht_ms_ = 0;
  bool dht_valid_ = false;
  float last_temp_c_ = 0.0f;
  float last_hum_pct_ = 0.0f;
};

}  // namespace aqualoop
