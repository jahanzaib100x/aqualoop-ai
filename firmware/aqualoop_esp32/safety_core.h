#pragma once

#include <stdint.h>
#include "protocol_types.h"

namespace aqualoop {

struct SafetyConfig {
  uint32_t local_net_loss_stop_ms = 15000;
  uint32_t max_cmd_rtt_ms = 5000;
  int64_t cmd_expiry_margin_s = 2;
  uint32_t reset_hold_ms = 1000;
  uint8_t leak_debounce_ticks = 2;
  uint8_t sensor_fault_debounce_ticks = 10;
};

struct MoistureThresholds {
  bool wet_is_lower_adc = true;
  int min_valid_adc = 100;
  int max_valid_adc = 4050;
  int leak_trip_adc = 2100;
  int leak_clear_adc = 2350;
};

struct MoistureEvalResult {
  SensorHealth health = SensorHealth::kOk;
  bool is_wet = false;
};

// Pure deterministic sensor conversion helpers (shared between ESP32 & host tests)
MoistureEvalResult evaluateMoistureAdc(int raw_adc, bool currently_wet,
                                       const MoistureThresholds& cfg);

// Converts ultrasonic distance (cm) to calibrated tank liters.
// Returns false (invalid) if distance is NaN/inf, out of sensor bounds, or
// calibration table is unconfigured/degenerate. Never fabricates 0 on failure.
bool distanceCmToLiters(float distance_cm, float min_valid_cm, float max_valid_cm,
                        const TankCalibration& cal, float* out_liters);

// Abstract NVS persistence interface (ESP32 Preferences in production, in-memory in tests)
class IPersistence {
 public:
  virtual ~IPersistence() = default;
  virtual bool load(PersistedState* out_state) = 0;
  virtual bool save(const PersistedState& state) = 0;
};

// Abstract hardware relay driver (ESP32 GPIO in production, mock spy in tests)
class IRelayDriver {
 public:
  virtual ~IRelayDriver() = default;
  virtual void setAllOff() = 0;
  virtual void setPump(PumpSlot slot, bool on) = 0;
  virtual bool isPumpOn(PumpSlot slot) const = 0;
};

class SafetyCore {
 public:
  SafetyCore(IPersistence* persistence, IRelayDriver* relay, const SafetyConfig& cfg);

  void configurePump(PumpSlot slot, const PumpConfig& pump_cfg);

  // Must be called once at boot. Drives all relays OFF FIRST, loads NVS,
  // increments boot_id, and enters FAULT_LOCKED if prior fault was latched.
  void begin(const char* boot_session_id, uint32_t now_ms);

  // Called every <= 50 ms (default 25 ms) from the dedicated Local Safety Task.
  // Never performs network I/O or waits on Wi-Fi/TLS.
  void tick(const SensorSample& sample, uint32_t now_ms);

  // Called when the Network Task successfully receives a response from FastAPI.
  void recordBackendContact(uint32_t now_ms);

  // Evaluates an incoming polled command according to STOP priority, NVS replay
  // ring buffer, STOP barrier sequence, FAULT_LOCKED latch, freshness/expiry,
  // and local sensor safety rules. Returns the immediate ACK to send (if valid).
  PendingAck handleCommand(const IncomingCommand& cmd, const CommandReceiptContext& receipt);

  // Pending ACK queue (produced asynchronously on timeout/fault/STOP completion)
  bool popPendingAck(PendingAck* out_ack);
  size_t pendingAckCount() const;

  // Telemetry snapshot & immediate-send trigger
  bool consumeImmediateTelemetryFlag();
  void markPhysicalResetTelemetryAccepted();
  void fillTelemetrySnapshot(int64_t observed_at_epoch, TelemetrySnapshot* out_snap);
  TelemetrySnapshot buildTelemetrySnapshot(int64_t observed_at_epoch);

  // Inspection getters
  SafetyState state() const { return state_; }
  bool isFaultLocked() const { return persisted_.fault_locked; }
  const char* faultLockReason() const { return persisted_.fault_lock_reason; }
  uint32_t bootId() const { return persisted_.boot_id; }
  uint32_t sequence() const { return sequence_; }
  bool isAnyPumpRunning() const { return state_ == SafetyState::kRunning; }
  int64_t lastStopBarrierSeq(PumpSlot slot) const;

 private:
  void latchFault(const char* reason, bool during_run);
  void stopActivePump(AckStatus terminal_status, const char* reason);
  bool findPumpSlotById(const char* pump_id, PumpSlot* out_slot) const;
  int findReplayEntry(const char* command_id) const;
  void upsertReplayEntry(const char* command_id, AckStatus status, const char* reason);
  void enqueuePendingAck(const char* command_id, AckStatus status, const char* reason);
  bool areRequiredSensorsClearForReset(const SensorSample& sample) const;
  const char* checkStartSensorPreconditions(PumpSlot slot, const SensorSample& sample) const;

  IPersistence* persistence_;
  IRelayDriver* relay_;
  SafetyConfig cfg_;
  PumpConfig pumps_[kMaxPumps];
  PersistedState persisted_;

  SafetyState state_ = SafetyState::kBootSafe;
  char boot_session_id_[kMaxSessionIdLen] = {0};
  uint32_t sequence_ = 0;

  // Active pump run tracking
  PumpSlot active_pump_slot_ = PumpSlot::kBench;
  char active_command_id_[kMaxUuidLen] = {0};
  uint32_t run_started_ms_ = 0;
  uint32_t run_duration_ms_ = 0;
  uint32_t last_backend_contact_ms_ = 0;

  // Debounce & reset tracking
  uint8_t leak_wet_ticks_ = 0;
  uint8_t sensor_disconnected_ticks_ = 0;
  uint8_t sensor_invalid_ticks_ = 0;
  bool reset_hold_active_ = false;
  uint32_t reset_hold_started_ms_ = 0;
  bool physical_reset_cleared_pending_ = false;
  bool immediate_telemetry_needed_ = false;

  // Latest observed sensor snapshot for telemetry & start validation
  SensorSample latest_sample_;
  bool has_sample_ = false;

  // Small FIFO queue for async ACKs (runtime completion, local fault cutoff)
  PendingAck pending_acks_[kPendingAckQueueSize];
  size_t pending_ack_head_ = 0;
  size_t pending_ack_count_ = 0;
};

}  // namespace aqualoop
