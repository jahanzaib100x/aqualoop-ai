#include "protocol_json.h"

#include <ArduinoJson.h>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace aqualoop {

namespace {

// Howard Hinnant's proleptic Gregorian calendar algorithms (exact, portable).
int64_t daysFromCivil(int64_t y, unsigned m, unsigned d) {
  y -= (m <= 2) ? 1 : 0;
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<int64_t>(doe) - 719468;
}

void civilFromDays(int64_t z, int64_t* out_y, unsigned* out_m, unsigned* out_d) {
  z += 719468;
  const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const unsigned doe = static_cast<unsigned>(z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int64_t y = static_cast<int64_t>(yoe) + era * 400;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  const unsigned d = doy - (153 * mp + 2) / 5 + 1;
  const unsigned m = mp + (mp < 10 ? 3 : -9);
  *out_y = y + (m <= 2 ? 1 : 0);
  *out_m = m;
  *out_d = d;
}

bool parseTwoDigits(const char* p, int* out_val) {
  if (p[0] < '0' || p[0] > '9' || p[1] < '0' || p[1] > '9') return false;
  *out_val = (p[0] - '0') * 10 + (p[1] - '0');
  return true;
}

bool parseFourDigits(const char* p, int* out_val) {
  int hi = 0, lo = 0;
  if (!parseTwoDigits(p, &hi) || !parseTwoDigits(p + 2, &lo)) return false;
  *out_val = hi * 100 + lo;
  return true;
}

void copyStr(char* dst, size_t dst_size, const char* src) {
  if (dst == nullptr || dst_size == 0) return;
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  std::strncpy(dst, src, dst_size - 1);
  dst[dst_size - 1] = '\0';
}

void addUniqueFault(JsonArray& faults, const char* code) {
  if (code == nullptr || code[0] == '\0') return;
  for (JsonVariant v : faults) {
    const char* existing = v.as<const char*>();
    if (existing != nullptr && std::strcmp(existing, code) == 0) {
      return;
    }
  }
  faults.add(code);
}

}  // namespace

bool formatIso8601Utc(int64_t epoch_seconds, char* out_buf, size_t out_size) {
  if (out_buf == nullptr || out_size < 21 || epoch_seconds < 0) {
    return false;
  }
  const int64_t days = epoch_seconds / 86400;
  const int64_t rem = epoch_seconds % 86400;
  const unsigned hour = static_cast<unsigned>(rem / 3600);
  const unsigned minute = static_cast<unsigned>((rem % 3600) / 60);
  const unsigned second = static_cast<unsigned>(rem % 60);

  int64_t year = 0;
  unsigned month = 0;
  unsigned day = 0;
  civilFromDays(days, &year, &month, &day);

  if (year < 1970 || year > 9999) {
    return false;
  }
  const int written = std::snprintf(out_buf, out_size, "%04d-%02u-%02uT%02u:%02u:%02uZ",
                                    static_cast<int>(year), month, day, hour, minute, second);
  return written == 20;
}

bool parseIso8601Utc(const char* iso_str, int64_t* out_epoch_seconds) {
  if (iso_str == nullptr || out_epoch_seconds == nullptr) {
    return false;
  }
  // Minimum length: "YYYY-MM-DDTHH:MM:SSZ" (20 chars)
  const size_t len = std::strlen(iso_str);
  if (len < 20) {
    return false;
  }
  if (iso_str[4] != '-' || iso_str[7] != '-' ||
      (iso_str[10] != 'T' && iso_str[10] != 't' && iso_str[10] != ' ') ||
      iso_str[13] != ':' || iso_str[16] != ':') {
    return false;
  }
  int year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  if (!parseFourDigits(iso_str, &year) || !parseTwoDigits(iso_str + 5, &month) ||
      !parseTwoDigits(iso_str + 8, &day) || !parseTwoDigits(iso_str + 11, &hour) ||
      !parseTwoDigits(iso_str + 14, &minute) || !parseTwoDigits(iso_str + 17, &second)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }

  // Advance past optional fractional seconds (.123456)
  size_t pos = 19;
  if (pos < len && iso_str[pos] == '.') {
    pos++;
    while (pos < len && iso_str[pos] >= '0' && iso_str[pos] <= '9') {
      pos++;
    }
  }

  // Require explicit UTC designator ('Z' or '+00:00' / '-00:00')
  int64_t tz_offset_s = 0;
  if (pos < len && (iso_str[pos] == 'Z' || iso_str[pos] == 'z')) {
    pos++;
  } else if (pos + 6 <= len && (iso_str[pos] == '+' || iso_str[pos] == '-') &&
             iso_str[pos + 3] == ':') {
    const int sign = (iso_str[pos] == '+') ? 1 : -1;
    int tzh = 0, tzm = 0;
    if (!parseTwoDigits(iso_str + pos + 1, &tzh) || !parseTwoDigits(iso_str + pos + 4, &tzm)) {
      return false;
    }
    tz_offset_s = sign * (static_cast<int64_t>(tzh) * 3600 + static_cast<int64_t>(tzm) * 60);
    pos += 6;
  } else {
    return false;
  }
  if (pos != len) {
    return false;
  }

  const int64_t days = daysFromCivil(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
  const int64_t epoch =
      days * 86400 + static_cast<int64_t>(hour) * 3600 + static_cast<int64_t>(minute) * 60 +
      static_cast<int64_t>(second) - tz_offset_s;
  *out_epoch_seconds = epoch;
  return true;
}

bool serializeTelemetryJson(const TelemetrySnapshot& snap, const char* device_short_name,
                            const char* firmware_version, std::string* out_json) {
  if (out_json == nullptr || device_short_name == nullptr || device_short_name[0] == '\0') {
    return false;
  }
  char obs_buf[24];
  if (!formatIso8601Utc(snap.observed_at_epoch, obs_buf, sizeof(obs_buf))) {
    return false;
  }
  char event_id[kMaxEventIdLen];
  std::snprintf(event_id, sizeof(event_id), "%s-b%lu-s%lu", device_short_name,
                static_cast<unsigned long>(snap.boot_id),
                static_cast<unsigned long>(snap.sequence));

  JsonDocument doc;
  doc["event_id"] = event_id;
  doc["boot_id"] = snap.boot_id;
  doc["boot_session_id"] = snap.boot_session_id;
  doc["sequence"] = snap.sequence;
  doc["observed_at"] = obs_buf;
  if (firmware_version != nullptr && firmware_version[0] != '\0') {
    doc["firmware_version"] = firmware_version;
  } else {
    doc["firmware_version"] = nullptr;
  }
  doc["physical_reset_cleared"] = snap.physical_reset_cleared;

  JsonArray tanks = doc["tanks"].to<JsonArray>();
  for (size_t i = 0; i < kMaxTanks; ++i) {
    const TankReadingSnapshot& t = snap.tanks[i];
    if (!t.configured || t.tank_id[0] == '\0') {
      continue;
    }
    JsonObject t_obj = tanks.add<JsonObject>();
    t_obj["id"] = t.tank_id;
    // Contract invariant: invalid/disconnected sensor sends null, NEVER 0.
    if (t.health == SensorHealth::kOk && t.has_valid_liters && std::isfinite(t.current_liters)) {
      const double rounded = std::round(static_cast<double>(t.current_liters) * 100.0) / 100.0;
      t_obj["current_liters"] = rounded;
    } else {
      t_obj["current_liters"] = nullptr;
    }
  }

  doc["leak_detected"] = snap.leak_detected;
  doc["source_low"] = snap.source_low;
  doc["destination_full"] = snap.destination_full;

  JsonArray pumps = doc["pumps"].to<JsonArray>();
  for (size_t i = 0; i < kMaxPumps; ++i) {
    const PumpTelemetrySnapshot& p = snap.pumps[i];
    if (!p.configured || p.pump_id[0] == '\0') {
      continue;
    }
    JsonObject p_obj = pumps.add<JsonObject>();
    p_obj["id"] = p.pump_id;
    p_obj["status"] = p.running ? "on" : "off";
    p_obj["locked"] = p.locked;
    if (p.locked && p.lock_reason[0] != '\0') {
      p_obj["lock_reason"] = p.lock_reason;
    } else {
      p_obj["lock_reason"] = nullptr;
    }
    JsonArray p_flags = p_obj["fault_flags"].to<JsonArray>();
    if (p.fault_flag[0] != '\0') {
      p_flags.add(p.fault_flag);
    }
  }

  JsonArray faults = doc["faults"].to<JsonArray>();
  if (snap.leak_detected) {
    addUniqueFault(faults, "leak_detected");
  }
  if (snap.source_low) {
    addUniqueFault(faults, "source_low");
  }
  if (snap.destination_full) {
    addUniqueFault(faults, "destination_full");
  }
  if (snap.has_sensor_disconnected) {
    addUniqueFault(faults, "sensor_disconnected");
  }
  if (snap.has_sensor_invalid) {
    addUniqueFault(faults, "sensor_invalid");
  }
  if (snap.active_fault_reason[0] != '\0') {
    addUniqueFault(faults, snap.active_fault_reason);
  }

  out_json->clear();
  serializeJson(doc, *out_json);
  return !out_json->empty();
}

bool serializeAckJson(const PendingAck& ack, std::string* out_json) {
  if (out_json == nullptr || !ack.valid || ack.status == AckStatus::kNone) {
    return false;
  }
  JsonDocument doc;
  doc["status"] = ackStatusToStr(ack.status);
  if (ack.reason[0] != '\0') {
    doc["reason"] = ack.reason;
  } else {
    doc["reason"] = nullptr;
  }
  out_json->clear();
  serializeJson(doc, *out_json);
  return !out_json->empty();
}

bool parseCommandPollJson(const char* json_str, bool* out_has_command,
                          IncomingCommand* out_cmd, int64_t* out_server_utc_epoch) {
  if (json_str == nullptr || out_has_command == nullptr || out_cmd == nullptr) {
    return false;
  }
  *out_has_command = false;
  *out_cmd = IncomingCommand{};

  JsonDocument doc;
  const DeserializationError err = deserializeJson(doc, json_str);
  if (err) {
    return false;
  }

  if (out_server_utc_epoch != nullptr) {
    *out_server_utc_epoch = 0;
    const char* srv_utc = doc["server_utc"].as<const char*>();
    if (srv_utc != nullptr) {
      int64_t parsed = 0;
      if (parseIso8601Utc(srv_utc, &parsed)) {
        *out_server_utc_epoch = parsed;
      }
    }
  }

  JsonVariant cmd_var = doc["command"];
  if (cmd_var.isNull()) {
    return true;
  }
  if (!cmd_var.is<JsonObject>()) {
    return false;
  }
  JsonObject c = cmd_var.as<JsonObject>();

  const char* id = c["id"].as<const char*>();
  const char* pump_id = c["pump_id"].as<const char*>();
  const char* action = c["action"].as<const char*>();
  const char* expires_at = c["expires_at"].as<const char*>();
  const char* created_at = c["created_at"].as<const char*>();

  if (id == nullptr || pump_id == nullptr || action == nullptr) {
    return false;
  }
  copyStr(out_cmd->id, sizeof(out_cmd->id), id);
  copyStr(out_cmd->pump_id, sizeof(out_cmd->pump_id), pump_id);

  if (std::strcmp(action, "start") == 0) {
    out_cmd->action = CommandAction::kStart;
  } else if (std::strcmp(action, "stop") == 0) {
    out_cmd->action = CommandAction::kStop;
  } else {
    out_cmd->action = CommandAction::kUnknown;
  }

  if (!c["duration_seconds"].isNull()) {
    out_cmd->has_duration = true;
    out_cmd->duration_seconds = c["duration_seconds"].as<int32_t>();
  } else {
    out_cmd->has_duration = false;
    out_cmd->duration_seconds = 0;
  }

  if (expires_at != nullptr) {
    parseIso8601Utc(expires_at, &out_cmd->expires_at_epoch);
  }
  if (created_at != nullptr) {
    parseIso8601Utc(created_at, &out_cmd->created_at_epoch);
  }

  out_cmd->ttl_seconds = c["ttl_seconds"] | 0;
  out_cmd->stop_barrier_seq = c["stop_barrier_seq"] | static_cast<int64_t>(0);
  out_cmd->dispatch_attempt = c["dispatch_attempt"] | 0;

  *out_has_command = true;
  return true;
}

}  // namespace aqualoop
