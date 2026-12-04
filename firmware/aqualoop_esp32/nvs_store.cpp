#include "nvs_store.h"

#ifdef ARDUINO
#include <Arduino.h>
#include <Preferences.h>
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

uint32_t computeFnv1a(const uint8_t* data, size_t len) {
  uint32_t hash = 2166136261UL;
  for (size_t i = 0; i < len; ++i) {
    hash ^= static_cast<uint32_t>(data[i]);
    hash *= 16777619UL;
  }
  return hash;
}

}  // namespace

bool Esp32NvsPersistence::load(PersistedState* out_state) {
  if (out_state == nullptr) {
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
  PersistedBlob blob;
  const size_t read_len = prefs.getBytes(kNvsBlobKey, &blob, sizeof(blob));
  prefs.end();

  if (read_len != sizeof(blob) || blob.magic != kBlobMagic || blob.version != kBlobVersion) {
    return false;
  }
  const uint32_t expected_crc =
      computeFnv1a(reinterpret_cast<const uint8_t*>(&blob.state), sizeof(blob.state));
  if (blob.checksum != expected_crc) {
    return false;
  }

  *out_state = blob.state;
  return true;
}

bool Esp32NvsPersistence::save(const PersistedState& state) {
  Preferences prefs;
  if (!prefs.begin(kNvsNamespace, false)) {
    return false;
  }
  PersistedBlob blob;
  std::memset(&blob, 0, sizeof(blob));
  blob.magic = kBlobMagic;
  blob.version = kBlobVersion;
  blob.state = state;
  blob.checksum =
      computeFnv1a(reinterpret_cast<const uint8_t*>(&blob.state), sizeof(blob.state));

  const size_t written = prefs.putBytes(kNvsBlobKey, &blob, sizeof(blob));
  prefs.end();
  return written == sizeof(blob);
}

}  // namespace aqualoop
#endif
