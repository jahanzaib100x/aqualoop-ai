#include "nvs_store.h"

#ifdef ARDUINO
#include <Arduino.h>
#include <Preferences.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <cstring>

namespace aqualoop {

namespace {

constexpr const char* kNvsNamespace = "aqualoop_v1";
constexpr const char* kNvsBlobKey = "state_v1";
constexpr uint32_t kBlobMagic = 0x41514C50UL;  // "AQLP"
constexpr uint16_t kBlobVersion = 1;

struct PersistedBlob {
  uint32_t magic;
  uint16_t version;
  uint16_t reserved;
  uint32_t checksum;
  PersistedState state;
};

// Static BSS scratch buffer (~3.5 KB) keeps PersistedBlob off FreeRTOS task stacks
// (loopTask, safetyTask, networkTask). Serialized by g_nvs_mutex.
// Lock hierarchy: g_stateMutex -> g_nvs_mutex (never inverted).
PersistedBlob g_nvs_blob;
StaticSemaphore_t g_nvs_mutex_storage;
SemaphoreHandle_t g_nvs_mutex = nullptr;
portMUX_TYPE g_nvs_init_mux = portMUX_INITIALIZER_UNLOCKED;

SemaphoreHandle_t ensureNvsMutex() {
  if (g_nvs_mutex == nullptr) {
    portENTER_CRITICAL(&g_nvs_init_mux);
    if (g_nvs_mutex == nullptr) {
      g_nvs_mutex = xSemaphoreCreateMutexStatic(&g_nvs_mutex_storage);
    }
    portEXIT_CRITICAL(&g_nvs_init_mux);
  }
  return g_nvs_mutex;
}

class NvsMutexGuard {
 public:
  NvsMutexGuard() : mutex_(ensureNvsMutex()), locked_(false) {
    if (mutex_ != nullptr) {
      locked_ = (xSemaphoreTake(mutex_, portMAX_DELAY) == pdTRUE);
    }
  }
  ~NvsMutexGuard() {
    if (locked_ && mutex_ != nullptr) {
      xSemaphoreGive(mutex_);
    }
  }
  bool ok() const { return locked_; }

 private:
  SemaphoreHandle_t mutex_;
  bool locked_;
};

uint32_t computeFnv1a(const uint8_t* data, size_t len) {
  uint32_t hash = 2166136261UL;
  for (size_t i = 0; i < len; ++i) {
    hash ^= static_cast<uint32_t>(data[i]);
    hash *= 16777619UL;
  }
  return hash;
}

}  // namespace

void Esp32NvsPersistence::begin() {
  (void)ensureNvsMutex();
}

bool Esp32NvsPersistence::load(PersistedState* out_state) {
  if (out_state == nullptr) {
    return false;
  }
  NvsMutexGuard lock;
  if (!lock.ok()) {
    return false;
  }

  Preferences prefs;
  if (!prefs.begin(kNvsNamespace, true)) {
    return false;
  }
  const size_t stored_len = prefs.getBytesLength(kNvsBlobKey);
  if (stored_len != sizeof(PersistedBlob)) {
    prefs.end();
    return false;
  }
  std::memset(&g_nvs_blob, 0, sizeof(g_nvs_blob));
  const size_t read_len = prefs.getBytes(kNvsBlobKey, &g_nvs_blob, sizeof(g_nvs_blob));
  prefs.end();

  if (read_len != sizeof(g_nvs_blob) || g_nvs_blob.magic != kBlobMagic ||
      g_nvs_blob.version != kBlobVersion) {
    return false;
  }
  const uint32_t expected_crc =
      computeFnv1a(reinterpret_cast<const uint8_t*>(&g_nvs_blob.state), sizeof(g_nvs_blob.state));
  if (g_nvs_blob.checksum != expected_crc) {
    return false;
  }

  *out_state = g_nvs_blob.state;
  return true;
}

bool Esp32NvsPersistence::save(const PersistedState& state) {
  NvsMutexGuard lock;
  if (!lock.ok()) {
    return false;
  }

  Preferences prefs;
  if (!prefs.begin(kNvsNamespace, false)) {
    return false;
  }
  std::memset(&g_nvs_blob, 0, sizeof(g_nvs_blob));
  g_nvs_blob.magic = kBlobMagic;
  g_nvs_blob.version = kBlobVersion;
  g_nvs_blob.state = state;
  g_nvs_blob.checksum =
      computeFnv1a(reinterpret_cast<const uint8_t*>(&g_nvs_blob.state), sizeof(g_nvs_blob.state));

  const size_t written = prefs.putBytes(kNvsBlobKey, &g_nvs_blob, sizeof(g_nvs_blob));
  prefs.end();
  return written == sizeof(g_nvs_blob);
}

}  // namespace aqualoop
#endif
