#include "safety_core.h"

#include <cmath>
#include <cstring>
#include <type_traits>

namespace aqualoop {

static_assert(std::is_trivially_copyable<PersistedState>::value,
              "PersistedState must remain trivially copyable for NVS serialization");

namespace {

void copyStr(char* dst, size_t dst_size, const char* src) {
  if (dst == nullptr || dst_size == 0) {
    return;
  }
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  std::strncpy(dst, src, dst_size - 1);
  dst[dst_size - 1] = '\0';
}

bool strNonEmpty(const char* s) {
  return s != nullptr && s[0] != '\0';
}

}  // namespace

MoistureEvalResult evaluateMoistureAdc(int raw_adc, bool currently_wet,
                                       const MoistureThresholds& cfg) {
  MoistureEvalResult res;
  if (raw_adc < 0 || raw_adc > 4095) {
    res.health = SensorHealth::kInvalid;
    res.is_wet = false;
    return res;
  }
  if (raw_adc < cfg.min_valid_adc || raw_adc > cfg.max_valid_adc) {
    res.health = SensorHealth::kDisconnected;
    res.is_wet = false;
    return res;
  }

  res.health = SensorHealth::kOk;
  if (cfg.wet_is_lower_adc) {
    if (currently_wet) {
      res.is_wet = (raw_adc < cfg.leak_clear_adc);
    } else {
      res.is_wet = (raw_adc <= cfg.leak_trip_adc);
    }
  } else {
    if (currently_wet) {
      res.is_wet = (raw_adc > cfg.leak_clear_adc);
    } else {
      res.is_wet = (raw_adc >= cfg.leak_trip_adc);
    }
  }
  return res;
}

bool distanceCmToLiters(float distance_cm, float min_valid_cm, float max_valid_cm,
                        const TankCalibration& cal, float* out_liters) {
  if (out_liters == nullptr || !cal.enabled) {
    return false;
  }
  if (!std::isfinite(distance_cm) || distance_cm < min_valid_cm || distance_cm > max_valid_cm) {
    return false;
  }
  const float span_cm = cal.empty_distance_cm - cal.full_distance_cm;
  if (!std::isfinite(span_cm) || span_cm <= 0.5f || cal.capacity_liters <= 0.0f) {
    return false;
  }
  // Allow slight 1 cm measurement tolerance past empty/full before clamping,
  // but reject grossly out-of-tank readings as invalid.
  if (distance_cm > cal.empty_distance_cm + 5.0f || distance_cm < cal.full_distance_cm - 2.0f) {
    return false;
  }
  float fraction = (cal.empty_distance_cm - distance_cm) / span_cm;
  if (fraction < 0.0f) fraction = 0.0f;
  if (fraction > 1.0f) fraction = 1.0f;
  *out_liters = fraction * cal.capacity_liters;
  return std::isfinite(*out_liters);
}

SafetyCore::SafetyCore(IPersistence* persistence, IRelayDriver* relay, const SafetyConfig& cfg)
    : persistence_(persistence), relay_(relay), cfg_(cfg) {}

void SafetyCore::configurePump(PumpSlot slot, const PumpConfig& pump_cfg) {
  const size_t idx = static_cast<size_t>(slot);
  if (idx < kMaxPumps) {
    pumps_[idx] = pump_cfg;
  }
}

void SafetyCore::begin(const char* boot_session_id, uint32_t now_ms) {
  // 1. Hardware safety rule: force all relays OFF as the very first action!
  if (relay_ != nullptr) {
    relay_->setAllOff();
  }

  copyStr(boot_session_id_, sizeof(boot_session_id_), boot_session_id);
  sequence_ = 0;
  last_backend_contact_ms_ = now_ms;
  active_command_id_[0] = '\0';
  run_started_ms_ = 0;
  run_duration_ms_ = 0;
  leak_wet_ticks_ = 0;
  sensor_disconnected_ticks_ = 0;
  sensor_invalid_ticks_ = 0;
  reset_hold_active_ = false;
  reset_hold_started_ms_ = 0;
  physical_reset_cleared_pending_ = false;

  // 2. Load persisted NVS state directly into member storage (avoids putting
  //    ~3.5 KB PersistedState on the caller's task stack).
  std::memset(&persisted_, 0, sizeof(persisted_));
  if (persistence_ == nullptr || !persistence_->load(&persisted_)) {
    std::memset(&persisted_, 0, sizeof(persisted_));
  }

  // 3. Increment persistent boot_id and immediately commit to NVS
  persisted_.boot_id += 1;
  if (persistence_ != nullptr) {
    persistence_->save(persisted_);
  }

  // 4. Reboot NEVER clears a persisted FAULT_LOCKED state
  if (persisted_.fault_locked) {
    state_ = SafetyState::kFaultLocked;
    if (!strNonEmpty(persisted_.fault_lock_reason)) {
      copyStr(persisted_.fault_lock_reason, sizeof(persisted_.fault_lock_reason),
              "persisted_fault_lock");
    }
    immediate_telemetry_needed_ = true;
  } else {
    state_ = SafetyState::kBootSafe;
    immediate_telemetry_needed_ = true;
  }
}

void SafetyCore::recordBackendContact(uint32_t now_ms) {
  last_backend_contact_ms_ = now_ms;
}

int64_t SafetyCore::lastStopBarrierSeq(PumpSlot slot) const {
  const size_t idx = static_cast<size_t>(slot);
  return (idx < kMaxPumps) ? persisted_.stop_barriers[idx].last_stop_barrier_seq : 0;
}

bool SafetyCore::findPumpSlotById(const char* pump_id, PumpSlot* out_slot) const {
  if (!strNonEmpty(pump_id)) {
    return false;
  }
  for (size_t i = 0; i < kMaxPumps; ++i) {
    if (pumps_[i].configured && std::strcmp(pumps_[i].pump_id, pump_id) == 0) {
      if (out_slot != nullptr) {
        *out_slot = static_cast<PumpSlot>(i);
      }
      return true;
    }
  }
  return false;
}

int SafetyCore::findReplayEntry(const char* command_id) const {
  if (!strNonEmpty(command_id)) {
    return -1;
  }
  for (size_t i = 0; i < kReplayRingSize; ++i) {
    if (persisted_.replay_ring[i].occupied &&
        std::strcmp(persisted_.replay_ring[i].command_id, command_id) == 0) {
      return static_cast<int>(i);
    }
  }
  return -1;
}

void SafetyCore::upsertReplayEntry(const char* command_id, AckStatus status, const char* reason) {
  if (!strNonEmpty(command_id)) {
    return;
  }
  int idx = findReplayEntry(command_id);
  if (idx < 0) {
    idx = static_cast<int>(persisted_.replay_head % kReplayRingSize);
    persisted_.replay_head = static_cast<uint8_t>((persisted_.replay_head + 1) % kReplayRingSize);
  }
  ReplayEntry& entry = persisted_.replay_ring[idx];
  entry.occupied = true;
  copyStr(entry.command_id, sizeof(entry.command_id), command_id);
  entry.status = status;
  copyStr(entry.reason, sizeof(entry.reason), reason);

  if (persistence_ != nullptr) {
    persistence_->save(persisted_);
  }
}

void SafetyCore::enqueuePendingAck(const char* command_id, AckStatus status, const char* reason) {
  if (!strNonEmpty(command_id)) {
    return;
  }
  // If queue is full, drop oldest to make room for newest safety-critical ACK
  if (pending_ack_count_ >= kPendingAckQueueSize) {
    pending_ack_head_ = (pending_ack_head_ + 1) % kPendingAckQueueSize;
    pending_ack_count_--;
  }
  const size_t tail = (pending_ack_head_ + pending_ack_count_) % kPendingAckQueueSize;
  PendingAck& slot = pending_acks_[tail];
  slot.valid = true;
  copyStr(slot.command_id, sizeof(slot.command_id), command_id);
  slot.status = status;
  copyStr(slot.reason, sizeof(slot.reason), reason);
  pending_ack_count_++;
}

bool SafetyCore::popPendingAck(PendingAck* out_ack) {
  if (pending_ack_count_ == 0 || out_ack == nullptr) {
    return false;
  }
  *out_ack = pending_acks_[pending_ack_head_];
  pending_acks_[pending_ack_head_].valid = false;
  pending_ack_head_ = (pending_ack_head_ + 1) % kPendingAckQueueSize;
  pending_ack_count_--;
  return true;
}

size_t SafetyCore::pendingAckCount() const {
  return pending_ack_count_;
}

void SafetyCore::latchFault(const char* reason, bool during_run) {
  // 1. Cut hardware relay power IMMEDIATELY before NVS I/O
  if (relay_ != nullptr) {
    relay_->setAllOff();
  }

  const bool was_running = (state_ == SafetyState::kRunning) || during_run;
  const bool newly_locked = !persisted_.fault_locked ||
                            std::strcmp(persisted_.fault_lock_reason, reason) != 0;

  state_ = SafetyState::kFaultLocked;
  persisted_.fault_locked = true;
  copyStr(persisted_.fault_lock_reason, sizeof(persisted_.fault_lock_reason), reason);

  if (was_running && strNonEmpty(active_command_id_)) {
    char failed_cmd[kMaxUuidLen];
    copyStr(failed_cmd, sizeof(failed_cmd), active_command_id_);
    active_command_id_[0] = '\0';
    run_started_ms_ = 0;
    run_duration_ms_ = 0;
    upsertReplayEntry(failed_cmd, AckStatus::kFailed, reason);
    enqueuePendingAck(failed_cmd, AckStatus::kFailed, reason);
  } else if (newly_locked && persistence_ != nullptr) {
    persistence_->save(persisted_);
  }

  if (newly_locked || was_running) {
    immediate_telemetry_needed_ = true;
  }
}

void SafetyCore::stopActivePump(AckStatus terminal_status, const char* reason) {
  if (relay_ != nullptr) {
    relay_->setAllOff();
  }
  if (state_ == SafetyState::kRunning) {
    char cmd_copy[kMaxUuidLen];
    copyStr(cmd_copy, sizeof(cmd_copy), active_command_id_);
    active_command_id_[0] = '\0';
    run_started_ms_ = 0;
    run_duration_ms_ = 0;
    state_ = persisted_.fault_locked ? SafetyState::kFaultLocked : SafetyState::kIdle;
    if (strNonEmpty(cmd_copy)) {
      upsertReplayEntry(cmd_copy, terminal_status, reason);
      enqueuePendingAck(cmd_copy, terminal_status, reason);
    }
    immediate_telemetry_needed_ = true;
  }
}

bool SafetyCore::areRequiredSensorsClearForReset(const SensorSample& sample) const {
  if (sample.leak_probe_health != SensorHealth::kOk || sample.leak_detected) {
    return false;
  }
  if (sample.secondary_probe_enabled &&
      (sample.secondary_probe_health != SensorHealth::kOk || sample.secondary_leak_detected)) {
    return false;
  }
  if (sample.floats_enabled &&
      (sample.floats_health != SensorHealth::kOk || sample.source_low || sample.destination_full)) {
    return false;
  }
  for (size_t i = 0; i < kMaxTanks; ++i) {
    if (sample.tanks[i].configured &&
        (sample.tanks[i].health != SensorHealth::kOk || !sample.tanks[i].has_valid_liters)) {
      return false;
    }
  }
  return true;
}

const char* SafetyCore::checkStartSensorPreconditions(PumpSlot slot,
                                                      const SensorSample& sample) const {
  if (!has_sample_) {
    return "sensor_invalid";
  }
  if (sample.leak_probe_health == SensorHealth::kDisconnected) {
    return "sensor_disconnected";
  }
  if (sample.leak_probe_health != SensorHealth::kOk) {
    return "sensor_invalid";
  }
  if (sample.leak_detected) {
    return "leak_detected";
  }
  if (sample.secondary_probe_enabled) {
    if (sample.secondary_probe_health == SensorHealth::kDisconnected) {
      return "sensor_disconnected";
    }
    if (sample.secondary_probe_health != SensorHealth::kOk) {
      return "sensor_invalid";
    }
    if (sample.secondary_leak_detected) {
      return "leak_detected";
    }
  }

  const PumpConfig& pump = pumps_[static_cast<size_t>(slot)];
  if (pump.require_source_low) {
    if (!sample.floats_enabled || sample.floats_health != SensorHealth::kOk) {
      return "sensor_invalid";
    }
    if (sample.source_low) {
      return "source_low";
    }
  }
  if (pump.require_destination_full) {
    if (!sample.floats_enabled || sample.floats_health != SensorHealth::kOk) {
      return "sensor_invalid";
    }
    if (sample.destination_full) {
      return "destination_full";
    }
  }
  if (pump.require_level_sensors) {
    // Recovery requires valid calibrated grey & recovered level readings
    const TankReadingSnapshot& grey = sample.tanks[static_cast<size_t>(TankSlot::kGrey)];
    const TankReadingSnapshot& rec = sample.tanks[static_cast<size_t>(TankSlot::kRecovered)];
    if (!grey.configured || !rec.configured) {
      return "sensor_disconnected";
    }
    if (grey.health == SensorHealth::kDisconnected || rec.health == SensorHealth::kDisconnected) {
      return "sensor_disconnected";
    }
    if (grey.health != SensorHealth::kOk || rec.health != SensorHealth::kOk ||
        !grey.has_valid_liters || !rec.has_valid_liters) {
      return "sensor_invalid";
    }
  }
  return nullptr;
}

void SafetyCore::tick(const SensorSample& sample, uint32_t now_ms) {
  latest_sample_ = sample;
  has_sample_ = true;

  // Evaluate leak debounce
  const bool raw_leak =
      (sample.leak_probe_health == SensorHealth::kOk && sample.leak_detected) ||
      (sample.secondary_probe_enabled &&
       sample.secondary_probe_health == SensorHealth::kOk &&
       sample.secondary_leak_detected);

  if (raw_leak) {
    if (leak_wet_ticks_ < 255) leak_wet_ticks_++;
  } else {
    leak_wet_ticks_ = 0;
  }

  // Evaluate sensor health debounce (primary + optional secondary)
  const bool raw_disconnected =
      (sample.leak_probe_health == SensorHealth::kDisconnected) ||
      (sample.secondary_probe_enabled &&
       sample.secondary_probe_health == SensorHealth::kDisconnected);
  const bool raw_invalid =
      (sample.leak_probe_health == SensorHealth::kInvalid) ||
      (sample.secondary_probe_enabled &&
       sample.secondary_probe_health == SensorHealth::kInvalid);

  if (raw_disconnected) {
    if (sensor_disconnected_ticks_ < 255) sensor_disconnected_ticks_++;
  } else {
    sensor_disconnected_ticks_ = 0;
  }

  if (raw_invalid) {
    if (sensor_invalid_ticks_ < 255) sensor_invalid_ticks_++;
  } else {
    sensor_invalid_ticks_ = 0;
  }

  const bool leak_confirmed = (leak_wet_ticks_ >= cfg_.leak_debounce_ticks);
  const bool disc_confirmed =
      (sensor_disconnected_ticks_ >= cfg_.sensor_fault_debounce_ticks);
  const bool inv_confirmed = (sensor_invalid_ticks_ >= cfg_.sensor_fault_debounce_ticks);

  switch (state_) {
    case SafetyState::kBootSafe: {
      if (relay_ != nullptr) {
        relay_->setAllOff();
      }
      if (persisted_.fault_locked) {
        state_ = SafetyState::kFaultLocked;
        break;
      }
      if (leak_confirmed) {
        latchFault("leak_detected", false);
        break;
      }
      if (disc_confirmed) {
        latchFault("sensor_disconnected", false);
        break;
      }
      if (inv_confirmed) {
        latchFault("sensor_invalid", false);
        break;
      }
      // Transition to IDLE once leak probe returns a valid dry reading
      if (sample.leak_probe_health == SensorHealth::kOk && !sample.leak_detected &&
          (!sample.secondary_probe_enabled ||
           (sample.secondary_probe_health == SensorHealth::kOk &&
            !sample.secondary_leak_detected))) {
        state_ = SafetyState::kIdle;
        immediate_telemetry_needed_ = true;
      }
      break;
    }

    case SafetyState::kIdle: {
      if (relay_ != nullptr) {
        relay_->setAllOff();
      }
      if (leak_confirmed) {
        latchFault("leak_detected", false);
      } else if (disc_confirmed) {
        latchFault("sensor_disconnected", false);
      } else if (inv_confirmed) {
        latchFault("sensor_invalid", false);
      }
      break;
    }

    case SafetyState::kRunning: {
      // 1. Leak cutoff (highest priority, <= 100 ms even with Wi-Fi off)
      if (leak_confirmed) {
        latchFault("leak_detected", true);
        break;
      }
      // 2. Sensor disconnect / invalid cutoff
      if (disc_confirmed) {
        latchFault("sensor_disconnected", true);
        break;
      }
      if (inv_confirmed) {
        latchFault("sensor_invalid", true);
        break;
      }
      // 3. Per-pump Stage B float & level protections
      const PumpConfig& active_pump = pumps_[static_cast<size_t>(active_pump_slot_)];
      if (active_pump.require_source_low) {
        if (!sample.floats_enabled || sample.floats_health != SensorHealth::kOk) {
          latchFault("sensor_invalid", true);
          break;
        }
        if (sample.source_low) {
          latchFault("source_low", true);
          break;
        }
      }
      if (active_pump.require_destination_full) {
        if (!sample.floats_enabled || sample.floats_health != SensorHealth::kOk) {
          latchFault("sensor_invalid", true);
          break;
        }
        if (sample.destination_full) {
          latchFault("destination_full", true);
          break;
        }
      }
      if (active_pump.require_level_sensors) {
        const TankReadingSnapshot& grey = sample.tanks[static_cast<size_t>(TankSlot::kGrey)];
        const TankReadingSnapshot& rec = sample.tanks[static_cast<size_t>(TankSlot::kRecovered)];
        if (grey.health == SensorHealth::kDisconnected ||
            rec.health == SensorHealth::kDisconnected) {
          latchFault("sensor_disconnected", true);
          break;
        }
        if (grey.health != SensorHealth::kOk || rec.health != SensorHealth::kOk ||
            !grey.has_valid_liters || !rec.has_valid_liters) {
          latchFault("sensor_invalid", true);
          break;
        }
      }
      // 4. Network/backend heartbeat loss during active run (> LOCAL_NET_LOSS_STOP_S)
      const uint32_t since_net_ms = static_cast<uint32_t>(now_ms - last_backend_contact_ms_);
      if (since_net_ms > cfg_.local_net_loss_stop_ms) {
        latchFault("network_loss_during_run", true);
        break;
      }
      // 5. Monotonic elapsed runtime >= min(duration_seconds, hard_max_runtime_s)
      const uint32_t elapsed_ms = static_cast<uint32_t>(now_ms - run_started_ms_);
      if (elapsed_ms >= run_duration_ms_) {
        stopActivePump(AckStatus::kCompleted, "runtime_completed");
        break;
      }
      break;
    }

    case SafetyState::kFaultLocked: {
      // Continuously enforce relay OFF
      if (relay_ != nullptr) {
        relay_->setAllOff();
      }
      // Physical manual reset ONLY — requires deliberate hold while all sensors clear
      if (sample.physical_reset_pressed && areRequiredSensorsClearForReset(sample)) {
        if (!reset_hold_active_) {
          reset_hold_active_ = true;
          reset_hold_started_ms_ = now_ms;
        } else {
          const uint32_t held_ms = static_cast<uint32_t>(now_ms - reset_hold_started_ms_);
          if (held_ms >= cfg_.reset_hold_ms) {
            persisted_.fault_locked = false;
            persisted_.fault_lock_reason[0] = '\0';
            if (persistence_ != nullptr) {
              persistence_->save(persisted_);
            }
            reset_hold_active_ = false;
            physical_reset_cleared_pending_ = true;
            state_ = SafetyState::kIdle;
            immediate_telemetry_needed_ = true;
          }
        }
      } else {
        reset_hold_active_ = false;
      }
      break;
    }
  }
}

PendingAck SafetyCore::handleCommand(const IncomingCommand& cmd,
                                     const CommandReceiptContext& receipt) {
  PendingAck ack;
  ack.valid = true;
  copyStr(ack.command_id, sizeof(ack.command_id), cmd.id);

  PumpSlot target_slot = PumpSlot::kBench;
  if (!findPumpSlotById(cmd.pump_id, &target_slot)) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "unknown_pump_id");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  const size_t pump_idx = static_cast<size_t>(target_slot);

  // ==========================================================================
  // STOP COMMAND: ALWAYS highest priority, executes immediately regardless of
  // clock sync, expiry, RTT, or FAULT_LOCKED state. NEVER clears FAULT_LOCKED.
  // ==========================================================================
  if (cmd.action == CommandAction::kStop) {
    if (relay_ != nullptr) {
      relay_->setAllOff();
    }

    // Update persistent STOP barrier BEFORE ACKing
    StopBarrierState& barrier = persisted_.stop_barriers[pump_idx];
    if (cmd.stop_barrier_seq > barrier.last_stop_barrier_seq) {
      barrier.last_stop_barrier_seq = cmd.stop_barrier_seq;
    }
    if (cmd.created_at_epoch > barrier.last_stop_created_at_epoch) {
      barrier.last_stop_created_at_epoch = cmd.created_at_epoch;
    }

    if (state_ == SafetyState::kRunning && active_pump_slot_ == target_slot) {
      stopActivePump(AckStatus::kCompleted, "stopped_by_command");
    }

    const char* stop_reason =
        persisted_.fault_locked ? "stopped_pump_remains_fault_locked" : "stopped_by_command";
    ack.status = AckStatus::kCompleted;
    copyStr(ack.reason, sizeof(ack.reason), stop_reason);
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    immediate_telemetry_needed_ = true;
    return ack;
  }

  if (cmd.action != CommandAction::kStart) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "unsupported_command_action");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // ==========================================================================
  // START COMMAND: Strict fail-closed validation order (HARDWARE_SPEC.md §2.3)
  // ==========================================================================

  // 1. Durable NVS replay protection (never re-execute a seen command_id!)
  const int replay_idx = findReplayEntry(cmd.id);
  if (replay_idx >= 0) {
    const ReplayEntry& existing = persisted_.replay_ring[replay_idx];
    if (existing.status == AckStatus::kAccepted) {
      // If it's still actively running in this boot session, re-ACK accepted.
      // If not (e.g., ESP32 rebooted mid-run), NEVER restart: mark failed!
      if (state_ == SafetyState::kRunning && std::strcmp(active_command_id_, cmd.id) == 0) {
        ack.status = AckStatus::kAccepted;
        copyStr(ack.reason, sizeof(ack.reason), existing.reason);
      } else {
        ack.status = AckStatus::kFailed;
        copyStr(ack.reason, sizeof(ack.reason), "interrupted_by_reboot");
        upsertReplayEntry(cmd.id, ack.status, ack.reason);
      }
      return ack;
    }
    ack.status = existing.status;
    copyStr(ack.reason, sizeof(ack.reason), existing.reason);
    return ack;
  }

  // 2. Durable STOP barrier invalidation across delays and reboots
  const StopBarrierState& barrier = persisted_.stop_barriers[pump_idx];
  const bool superseded_by_seq = (cmd.stop_barrier_seq < barrier.last_stop_barrier_seq);
  const bool superseded_by_time =
      (barrier.last_stop_created_at_epoch > 0 && cmd.created_at_epoch > 0 &&
       cmd.created_at_epoch <= barrier.last_stop_created_at_epoch);
  if (superseded_by_seq || superseded_by_time) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "superseded_by_newer_stop");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 3. FAULT_LOCKED interlock (cannot be bypassed by API/reboot/STOP)
  if (state_ == SafetyState::kFaultLocked || persisted_.fault_locked) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "physical_interlock_locked");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  if (state_ == SafetyState::kBootSafe) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "device_booting_sensors_unverified");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 4. Commissioning / stage gate check
  const PumpConfig& pump = pumps_[pump_idx];
  if (!pump.commissioned_enabled) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "pump_not_commissioned");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 5. Strict freshness & expiry check (fail closed on all 4 rules)
  const bool expired_ttl = (cmd.ttl_seconds <= 0);
  const bool rtt_too_high = (receipt.http_rtt_ms > cfg_.max_cmd_rtt_ms);
  const bool clock_unsynced = (!receipt.sntp_synced || receipt.esp32_utc_epoch <= 0);
  const bool expired_wall_clock =
      (cmd.expires_at_epoch <= 0 ||
       receipt.esp32_utc_epoch >= (cmd.expires_at_epoch - cfg_.cmd_expiry_margin_s));

  if (expired_ttl || rtt_too_high || clock_unsynced || expired_wall_clock) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "command_expired_or_freshness_unverified");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 6. Duration validation against LOCAL_HARD_MAX_RUNTIME_S
  if (!cmd.has_duration || cmd.duration_seconds <= 0 ||
      static_cast<uint32_t>(cmd.duration_seconds) > pump.hard_max_runtime_s) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "invalid_duration_seconds");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 7. Reject concurrent start while already running
  if (state_ == SafetyState::kRunning) {
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), "pump_already_running");
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 8. Verify live local safety sensors for this pump
  const char* sensor_block = checkStartSensorPreconditions(target_slot, latest_sample_);
  if (sensor_block != nullptr) {
    if (std::strcmp(sensor_block, "leak_detected") == 0) {
      latchFault("leak_detected", false);
    }
    ack.status = AckStatus::kRejected;
    copyStr(ack.reason, sizeof(ack.reason), sensor_block);
    upsertReplayEntry(cmd.id, ack.status, ack.reason);
    return ack;
  }

  // 9. Persist (command_id, "accepted") to NVS BEFORE energizing the relay
  upsertReplayEntry(cmd.id, AckStatus::kAccepted, "pump_started");

  active_pump_slot_ = target_slot;
  copyStr(active_command_id_, sizeof(active_command_id_), cmd.id);
  run_started_ms_ = receipt.now_ms;
  const uint32_t bounded_s =
      (static_cast<uint32_t>(cmd.duration_seconds) < pump.hard_max_runtime_s)
          ? static_cast<uint32_t>(cmd.duration_seconds)
          : pump.hard_max_runtime_s;
  run_duration_ms_ = bounded_s * 1000U;
  last_backend_contact_ms_ = receipt.now_ms;
  state_ = SafetyState::kRunning;

  if (relay_ != nullptr) {
    relay_->setPump(target_slot, true);
  }

  immediate_telemetry_needed_ = true;
  ack.status = AckStatus::kAccepted;
  copyStr(ack.reason, sizeof(ack.reason), "pump_started");
  return ack;
}

bool SafetyCore::consumeImmediateTelemetryFlag() {
  const bool was = immediate_telemetry_needed_;
  immediate_telemetry_needed_ = false;
  return was;
}

void SafetyCore::markPhysicalResetTelemetryAccepted() {
  physical_reset_cleared_pending_ = false;
}

void SafetyCore::fillTelemetrySnapshot(int64_t observed_at_epoch, TelemetrySnapshot* out_snap) {
  if (out_snap == nullptr) {
    return;
  }
  sequence_ += 1;

  TelemetrySnapshot& snap = *out_snap;
  std::memset(&snap, 0, sizeof(snap));
  for (size_t i = 0; i < kMaxTanks; ++i) {
    snap.tanks[i].health = SensorHealth::kDisabled;
  }
  snap.state = state_;
  snap.boot_id = persisted_.boot_id;
  copyStr(snap.boot_session_id, sizeof(snap.boot_session_id), boot_session_id_);
  snap.sequence = sequence_;
  snap.observed_at_epoch = observed_at_epoch;
  snap.physical_reset_cleared = physical_reset_cleared_pending_;

  const bool live_leak =
      has_sample_ &&
      ((latest_sample_.leak_probe_health == SensorHealth::kOk && latest_sample_.leak_detected) ||
       (latest_sample_.secondary_probe_enabled &&
        latest_sample_.secondary_probe_health == SensorHealth::kOk &&
        latest_sample_.secondary_leak_detected));
  snap.leak_detected = live_leak ||
                       (persisted_.fault_locked &&
                        std::strcmp(persisted_.fault_lock_reason, "leak_detected") == 0);

  snap.source_low = has_sample_ && latest_sample_.floats_enabled && latest_sample_.source_low;
  snap.destination_full =
      has_sample_ && latest_sample_.floats_enabled && latest_sample_.destination_full;
  snap.leak_probe_health =
      has_sample_ ? latest_sample_.leak_probe_health : SensorHealth::kInvalid;

  if (persisted_.fault_locked) {
    copyStr(snap.active_fault_reason, sizeof(snap.active_fault_reason),
            persisted_.fault_lock_reason);
  }

  bool any_disc = false;
  bool any_inv = false;
  if (has_sample_) {
    if (latest_sample_.leak_probe_health == SensorHealth::kDisconnected) any_disc = true;
    if (latest_sample_.leak_probe_health == SensorHealth::kInvalid) any_inv = true;
    if (latest_sample_.secondary_probe_enabled) {
      if (latest_sample_.secondary_probe_health == SensorHealth::kDisconnected) any_disc = true;
      if (latest_sample_.secondary_probe_health == SensorHealth::kInvalid) any_inv = true;
    }
    for (size_t i = 0; i < kMaxTanks; ++i) {
      snap.tanks[i] = latest_sample_.tanks[i];
      if (snap.tanks[i].configured) {
        if (snap.tanks[i].health == SensorHealth::kDisconnected) any_disc = true;
        if (snap.tanks[i].health == SensorHealth::kInvalid) any_inv = true;
      }
    }
  }
  snap.has_sensor_disconnected = any_disc;
  snap.has_sensor_invalid = any_inv;

  for (size_t i = 0; i < kMaxPumps; ++i) {
    if (!pumps_[i].configured) {
      continue;
    }
    PumpTelemetrySnapshot& ps = snap.pumps[i];
    ps.configured = true;
    copyStr(ps.pump_id, sizeof(ps.pump_id), pumps_[i].pump_id);
    ps.running = (state_ == SafetyState::kRunning &&
                  active_pump_slot_ == static_cast<PumpSlot>(i) &&
                  (relay_ == nullptr || relay_->isPumpOn(static_cast<PumpSlot>(i))));
    ps.locked = persisted_.fault_locked;
    if (persisted_.fault_locked) {
      copyStr(ps.lock_reason, sizeof(ps.lock_reason), persisted_.fault_lock_reason);
      copyStr(ps.fault_flag, sizeof(ps.fault_flag), persisted_.fault_lock_reason);
    }
  }
}

TelemetrySnapshot SafetyCore::buildTelemetrySnapshot(int64_t observed_at_epoch) {
  TelemetrySnapshot snap;
  fillTelemetrySnapshot(observed_at_epoch, &snap);
  return snap;
}

}  // namespace aqualoop
