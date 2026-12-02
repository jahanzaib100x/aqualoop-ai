#pragma once

#include <stdint.h>
#include <string>
#include "protocol_types.h"

namespace aqualoop {

struct NetConfig {
  const char* wifi_ssid = nullptr;
  const char* wifi_password = nullptr;
  const char* api_base_url = nullptr;
  const char* device_id = nullptr;
  const char* device_secret = nullptr;
  const char* tls_root_ca_pem = nullptr;
  uint32_t http_timeout_ms = 4500;
};

struct PollHttpResult {
  bool transport_ok = false;
  int http_code = 0;
  uint32_t rtt_ms = 0;
  bool has_command = false;
  IncomingCommand command;
  int64_t server_utc_epoch = 0;
};

struct AckHttpResult {
  bool transport_ok = false;
  int http_code = 0;
  bool terminal_drop = false;  // true on 2xx or 409 INVALID_COMMAND_TRANSITION
};

class Esp32NetClient {
 public:
  Esp32NetClient() = default;

  bool begin(const NetConfig& cfg);
  bool isConfigValid() const { return config_valid_; }

  // Maintains Wi-Fi & SNTP connection without blocking the Local Safety Task.
  void maintainConnection(uint32_t now_ms);
  bool isWifiConnected() const;
  bool isSntpSynced() const;
  int64_t currentUtcEpoch() const;

  bool postTelemetry(const std::string& payload_json, int* out_http_code);
  PollHttpResult pollNextCommand();
  AckHttpResult postCommandAck(const PendingAck& ack, const std::string& payload_json);

 private:
  bool validateConfig(const NetConfig& cfg);
  void startSntpIfNeeded();

  NetConfig cfg_;
  bool config_valid_ = false;
  bool sntp_started_ = false;
  uint32_t last_wifi_attempt_ms_ = 0;
};

}  // namespace aqualoop
