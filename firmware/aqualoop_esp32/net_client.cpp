#include "net_client.h"

#ifdef ARDUINO
#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <cstring>
#include <ctime>
#include "protocol_json.h"

namespace aqualoop {

namespace {

constexpr int64_t kMinValidUtcEpoch = 1704067200LL;  // 2024-01-01T00:00:00Z
constexpr uint32_t kWifiReconnectIntervalMs = 10000;

bool containsPlaceholder(const char* s) {
  if (s == nullptr || s[0] == '\0') return true;
  return (std::strstr(s, "REPLACE_WITH") != nullptr) ||
         (std::strstr(s, "YOUR_") != nullptr) ||
         (std::strcmp(s, "00000000-0000-0000-0000-000000000000") == 0);
}

void configureVerifiedTls(WiFiClientSecure* client, const char* custom_root_ca_pem) {
  // SECURITY INVARIANT: Verified TLS ONLY. setInsecure() is strictly forbidden.
  if (custom_root_ca_pem != nullptr && custom_root_ca_pem[0] != '\0') {
    client->setCACert(custom_root_ca_pem);
  } else {
    // Uses ESP32 Arduino Core 3.x verified mbedTLS root CA bundle.
    client->useBuiltinCACertBundle();
  }
}

}  // namespace

bool Esp32NetClient::validateConfig(const NetConfig& cfg) {
  if (containsPlaceholder(cfg.wifi_ssid) || containsPlaceholder(cfg.api_base_url) ||
      containsPlaceholder(cfg.device_id) || containsPlaceholder(cfg.device_secret)) {
    return false;
  }
  // Enforce HTTPS-only transport to protect X-Device-Secret in transit.
  if (std::strncmp(cfg.api_base_url, "https://", 8) != 0) {
    return false;
  }
  return true;
}

bool Esp32NetClient::begin(const NetConfig& cfg) {
  cfg_ = cfg;
  config_valid_ = validateConfig(cfg);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);

  if (!config_valid_) {
    Serial.println(
        "[NET] Offline local-only mode: secrets.h has placeholder credentials or non-HTTPS URL.");
    Serial.println(
        "[NET] Local safety monitoring still runs independently; fill secrets.h for cloud sync.");
    return false;
  }

  Serial.print("[NET] Connecting to Wi-Fi SSID: ");
  Serial.println(cfg_.wifi_ssid);
  WiFi.begin(cfg_.wifi_ssid, cfg_.wifi_password);
  last_wifi_attempt_ms_ = millis();
  return true;
}

void Esp32NetClient::startSntpIfNeeded() {
  if (!sntp_started_ && WiFi.status() == WL_CONNECTED) {
    configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
    sntp_started_ = true;
    Serial.println("[NET] SNTP UTC clock sync initiated.");
  }
}

void Esp32NetClient::maintainConnection(uint32_t now_ms) {
  if (!config_valid_) {
    return;
  }
  if (WiFi.status() == WL_CONNECTED) {
    startSntpIfNeeded();
    return;
  }
  if (static_cast<uint32_t>(now_ms - last_wifi_attempt_ms_) >= kWifiReconnectIntervalMs) {
    last_wifi_attempt_ms_ = now_ms;
    Serial.println("[NET] Wi-Fi disconnected; attempting reconnect...");
    WiFi.disconnect(false, false);
    WiFi.begin(cfg_.wifi_ssid, cfg_.wifi_password);
  }
}

bool Esp32NetClient::isWifiConnected() const {
  return config_valid_ && (WiFi.status() == WL_CONNECTED);
}

bool Esp32NetClient::isSntpSynced() const {
  return currentUtcEpoch() >= kMinValidUtcEpoch;
}

int64_t Esp32NetClient::currentUtcEpoch() const {
  const time_t now = time(nullptr);
  return static_cast<int64_t>(now);
}

bool Esp32NetClient::postTelemetry(const std::string& payload_json, int* out_http_code) {
  if (out_http_code != nullptr) *out_http_code = 0;
  if (!isWifiConnected()) {
    return false;
  }

  WiFiClientSecure tls_client;
  configureVerifiedTls(&tls_client, cfg_.tls_root_ca_pem);

  HTTPClient http;
  http.setTimeout(cfg_.http_timeout_ms);
  http.setReuse(false);

  String url = String(cfg_.api_base_url) + "/devices/" + String(cfg_.device_id) + "/telemetry";
  if (!http.begin(tls_client, url)) {
    Serial.println("[NET] Failed to initialize HTTPS telemetry request.");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Secret", cfg_.device_secret);

  const int code = http.POST(String(payload_json.c_str()));
  if (out_http_code != nullptr) {
    *out_http_code = code;
  }
  if (code <= 0) {
    char tls_err[96] = {0};
    tls_client.lastError(tls_err, sizeof(tls_err));
    Serial.printf("[NET] Telemetry transport error: code=%d (%s) tls='%s'\n", code,
                  HTTPClient::errorToString(code).c_str(), tls_err[0] ? tls_err : "none");
  }
  http.end();
  return (code >= 200 && code < 300);
}

PollHttpResult Esp32NetClient::pollNextCommand() {
  PollHttpResult result;
  if (!isWifiConnected()) {
    return result;
  }

  WiFiClientSecure tls_client;
  configureVerifiedTls(&tls_client, cfg_.tls_root_ca_pem);

  HTTPClient http;
  http.setTimeout(cfg_.http_timeout_ms);
  http.setReuse(false);

  String url = String(cfg_.api_base_url) + "/devices/" + String(cfg_.device_id) + "/commands/next";
  if (!http.begin(tls_client, url)) {
    return result;
  }
  http.addHeader("X-Device-Secret", cfg_.device_secret);
  http.addHeader("Cache-Control", "no-store");

  const uint32_t t0 = millis();
  const int code = http.GET();
  const uint32_t rtt = static_cast<uint32_t>(millis() - t0);

  result.http_code = code;
  result.rtt_ms = rtt;
  if (code == 200) {
    result.transport_ok = true;
    const String body = http.getString();
    parseCommandPollJson(body.c_str(), &result.has_command, &result.command,
                         &result.server_utc_epoch);
  } else if (code <= 0) {
    char tls_err[96] = {0};
    tls_client.lastError(tls_err, sizeof(tls_err));
    Serial.printf("[NET] Poll transport error: code=%d (%s) rtt=%lums tls='%s'\n", code,
                  HTTPClient::errorToString(code).c_str(), static_cast<unsigned long>(rtt),
                  tls_err[0] ? tls_err : "none");
  }
  http.end();
  return result;
}

AckHttpResult Esp32NetClient::postCommandAck(const PendingAck& ack,
                                             const std::string& payload_json) {
  AckHttpResult result;
  if (!isWifiConnected() || !ack.valid) {
    return result;
  }

  WiFiClientSecure tls_client;
  configureVerifiedTls(&tls_client, cfg_.tls_root_ca_pem);

  HTTPClient http;
  http.setTimeout(cfg_.http_timeout_ms);
  http.setReuse(false);

  String url = String(cfg_.api_base_url) + "/devices/" + String(cfg_.device_id) + "/commands/" +
               String(ack.command_id) + "/ack";
  if (!http.begin(tls_client, url)) {
    return result;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Secret", cfg_.device_secret);

  const int code = http.POST(String(payload_json.c_str()));
  result.http_code = code;
  result.transport_ok = (code > 0);
  // Stop retrying on 2xx success or 409 INVALID_COMMAND_TRANSITION (command already cancelled/closed)
  result.terminal_drop = (code >= 200 && code < 300) || (code == 409) || (code == 404);
  http.end();
  return result;
}

}  // namespace aqualoop
#endif
