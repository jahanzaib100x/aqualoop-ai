#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string>
#include "protocol_types.h"

namespace aqualoop {

// Pure UTC ISO8601 helpers (YYYY-MM-DDTHH:MM:SSZ) — zero locale/TZ dependency.
bool formatIso8601Utc(int64_t epoch_seconds, char* out_buf, size_t out_size);
bool parseIso8601Utc(const char* iso_str, int64_t* out_epoch_seconds);

// Serializes TelemetrySnapshot strictly matching FastAPI DeviceTelemetryRequest
// (StrictRequestModel with extra="forbid").
bool serializeTelemetryJson(const TelemetrySnapshot& snap, const char* device_short_name,
                            const char* firmware_version, std::string* out_json);

// Serializes PendingAck strictly matching FastAPI DeviceCommandAckRequest.
bool serializeAckJson(const PendingAck& ack, std::string* out_json);

// Parses FastAPI DeviceCommandPollResponse:
//   {"command": null | {...}, "server_utc": "..."}
// Sets *out_has_command = true if a command was present and valid.
bool parseCommandPollJson(const char* json_str, bool* out_has_command,
                          IncomingCommand* out_cmd, int64_t* out_server_utc_epoch);

}  // namespace aqualoop
