#pragma once

#include <stddef.h>
#include <stdint.h>

namespace aqualoop {

static constexpr size_t kMaxUuidLen = 40;
static constexpr size_t kMaxReasonLen = 64;
static constexpr size_t kMaxEventIdLen = 64;
static constexpr size_t kMaxSessionIdLen = 16;
static constexpr size_t kMaxPumps = 2;
static constexpr size_t kMaxTanks = 3;
static constexpr size_t kReplayRingSize = 32;  // Minimum 32 entries per HARDWARE_SPEC.md §2.3
static constexpr size_t kPendingAckQueueSize = 8;

enum class SafetyState : uint8_t {
  kBootSafe = 0,
  kIdle = 1,
  kRunning = 2,
  kFaultLocked = 3,
};

enum class SensorHealth : uint8_t {
  kOk = 0,
  kInvalid = 1,
  kDisconnected = 2,
  kDisabled = 3,
};

enum class CommandAction : uint8_t {
  kUnknown = 0,
  kStart = 1,
  kStop = 2,
};

enum class AckStatus : uint8_t {
  kNone = 0,
  kAccepted = 1,
  kRejected = 2,
  kCompleted = 3,
  kFailed = 4,
};

enum class PumpSlot : uint8_t {
  kBench = 0,     // Stage A: Smart V1 supervised bench_test pump
  kRecovery = 1,  // Stage B: Circular V2 recovery pump (disabled until commissioned)
};

enum class TankSlot : uint8_t {
  kFresh = 0,
  kGrey = 1,
  kRecovered = 2,
};

struct TankCalibration {
  bool enabled = false;
  char tank_id[kMaxUuidLen] = {0};
  float capacity_liters = 0.0f;
  float empty_distance_cm = 0.0f;
  float full_distance_cm = 0.0f;
};

struct TankReadingSnapshot {
  bool configured = false;
  char tank_id[kMaxUuidLen] = {0};
  bool has_valid_liters = false;
  float current_liters = 0.0f;
  SensorHealth health = SensorHealth::kDisabled;
};

struct PumpConfig {
  bool configured = false;
  bool commissioned_enabled = false;  // Stage A bench=true when configured; Stage B recovery=false by default
  char pump_id[kMaxUuidLen] = {0};
  uint32_t hard_max_runtime_s = 30;
  bool require_source_low = false;
  bool require_destination_full = false;
  bool require_level_sensors = false;
};

struct SensorSample {
  // Stage A primary leak probe (always required when safety loop runs)
  SensorHealth leak_probe_health = SensorHealth::kOk;
  bool leak_detected = false;
  int leak_probe_raw_adc = 0;

  // Stage A optional secondary leak probe & DHT diagnostics
  bool secondary_probe_enabled = false;
  SensorHealth secondary_probe_health = SensorHealth::kDisabled;
  bool secondary_leak_detected = false;
  int secondary_probe_raw_adc = 0;

  bool dht_valid = false;
  float temperature_c = 0.0f;
  float humidity_pct = 0.0f;

  // Stage B float switches (disabled by default in Smart V1)
  bool floats_enabled = false;
  SensorHealth floats_health = SensorHealth::kDisabled;
  bool source_low = false;
  bool destination_full = false;

  // Stage B ultrasonic tanks (disabled by default in Smart V1)
  TankReadingSnapshot tanks[kMaxTanks];

  // Physical manual reset button (debounced active state)
  bool physical_reset_pressed = false;
};

struct IncomingCommand {
  char id[kMaxUuidLen] = {0};
  char pump_id[kMaxUuidLen] = {0};
  CommandAction action = CommandAction::kUnknown;
  bool has_duration = false;
  int32_t duration_seconds = 0;
  int64_t expires_at_epoch = 0;
  int32_t ttl_seconds = 0;
  int64_t stop_barrier_seq = 0;
  int64_t created_at_epoch = 0;
  int32_t dispatch_attempt = 0;
};

struct CommandReceiptContext {
  uint32_t now_ms = 0;
  uint32_t http_rtt_ms = 0;
  bool sntp_synced = false;
  int64_t esp32_utc_epoch = 0;
};

struct ReplayEntry {
  bool occupied = false;
  char command_id[kMaxUuidLen] = {0};
  AckStatus status = AckStatus::kNone;
  char reason[kMaxReasonLen] = {0};
};

struct StopBarrierState {
  int64_t last_stop_barrier_seq = 0;
  int64_t last_stop_created_at_epoch = 0;
};

struct PersistedState {
  uint32_t boot_id = 0;
  bool fault_locked = false;
  char fault_lock_reason[kMaxReasonLen] = {0};
  uint8_t replay_head = 0;
  ReplayEntry replay_ring[kReplayRingSize];
  StopBarrierState stop_barriers[kMaxPumps];
};

struct PendingAck {
  bool valid = false;
  char command_id[kMaxUuidLen] = {0};
  AckStatus status = AckStatus::kNone;
  char reason[kMaxReasonLen] = {0};
};

struct PumpTelemetrySnapshot {
  bool configured = false;
  char pump_id[kMaxUuidLen] = {0};
  bool running = false;
  bool locked = false;
  char lock_reason[kMaxReasonLen] = {0};
  char fault_flag[kMaxReasonLen] = {0};
};

struct TelemetrySnapshot {
  SafetyState state = SafetyState::kBootSafe;
  uint32_t boot_id = 0;
  char boot_session_id[kMaxSessionIdLen] = {0};
  uint32_t sequence = 0;
  int64_t observed_at_epoch = 0;
  bool physical_reset_cleared = false;
  bool leak_detected = false;
  bool source_low = false;
  bool destination_full = false;
  SensorHealth leak_probe_health = SensorHealth::kOk;
  bool has_sensor_disconnected = false;
  bool has_sensor_invalid = false;
  char active_fault_reason[kMaxReasonLen] = {0};
  TankReadingSnapshot tanks[kMaxTanks];
  PumpTelemetrySnapshot pumps[kMaxPumps];
};

inline const char* safetyStateToStr(SafetyState st) {
  switch (st) {
    case SafetyState::kBootSafe:
      return "BOOT_SAFE";
    case SafetyState::kIdle:
      return "IDLE";
    case SafetyState::kRunning:
      return "RUNNING";
    case SafetyState::kFaultLocked:
      return "FAULT_LOCKED";
  }
  return "UNKNOWN";
}

inline const char* ackStatusToStr(AckStatus st) {
  switch (st) {
    case AckStatus::kAccepted:
      return "accepted";
    case AckStatus::kRejected:
      return "rejected";
    case AckStatus::kCompleted:
      return "completed";
    case AckStatus::kFailed:
      return "failed";
    default:
      return "none";
  }
}

}  // namespace aqualoop
