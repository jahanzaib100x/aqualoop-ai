#pragma once

#include "safety_core.h"

namespace aqualoop {

// ESP32 NVS persistence adapter storing PersistedState atomically with CRC check.
class Esp32NvsPersistence : public IPersistence {
 public:
  Esp32NvsPersistence() = default;
  // Initializes internal mutex once during setup() before tasks start.
  void begin();
  bool load(PersistedState* out_state) override;
  bool save(const PersistedState& state) override;
};

}  // namespace aqualoop
