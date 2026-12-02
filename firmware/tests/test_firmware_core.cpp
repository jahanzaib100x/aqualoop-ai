#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

#include <ArduinoJson.h>

#include "../aqualoop_esp32/protocol_json.h"
#include "../aqualoop_esp32/protocol_types.h"
#include "../aqualoop_esp32/safety_core.h"

using namespace aqualoop;

namespace {

constexpr const char* kBenchPumpId = "11111111-1111-4111-8111-111111111111";
constexpr const char* kRecoveryPumpId = "22222222-2222-4222-8222-222222222222";
constexpr const char* kFreshTankId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
constexpr const char* kGreyTankId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
constexpr const char* kRecoveredTankId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

class MockNvs : public IPersistence {
 public:
  bool has_data = false;
  int save_count = 0;
  PersistedState stored;

  bool load(PersistedState* out_state) override {
    if (!has_data) return false;
    *out_state = stored;
    return true;
  }
  bool save(const PersistedState& state) override {
    stored = state;
    has_data = true;
    save_count++;
    return true;
  }
};

class MockRelay : public IRelayDriver {
 public:
  bool state[kMaxPumps] = {false, false};
  int all_off_calls = 0;
  int energize_calls = 0;

  void setAllOff() override {
    all_off_calls++;
    state[0] = false;
    state[1] = false;
  }
  void setPump(PumpSlot slot, bool on) override {
    if (on) energize_calls++;
    state[static_cast<size_t>(slot)] = on;
  }
  bool isPumpOn(PumpSlot slot) const override {
    return state[static_cast<size_t>(slot)];
  }
};

PumpConfig makeBenchPump() {
  PumpConfig p;
  p.configured = true;
  p.commissioned_enabled = true;
  std::strncpy(p.pump_id, kBenchPumpId, kMaxUuidLen - 1);
  p.hard_max_runtime_s = 30;
  p.require_source_low = false;
  p.require_destination_full = false;
  p.require_level_sensors = false;
  return p;
}

PumpConfig makeRecoveryPump(bool commissioned) {
  PumpConfig p;
  p.configured = true;
  p.commissioned_enabled = commissioned;
  std::strncpy(p.pump_id, kRecoveryPumpId, kMaxUuidLen - 1);
  p.hard_max_runtime_s = 60;
  p.require_source_low = true;
  p.require_destination_full = true;
  p.require_level_sensors = true;
  return p;
}

SensorSample makeDryHealthySample() {
  SensorSample s;
  s.leak_probe_health = SensorHealth::kOk;
  s.leak_detected = false;
  s.leak_probe_raw_adc = 2850;
  return s;
}

IncomingCommand makeStartCmd(const char* cmd_id, const char* pump_id, int32_t duration_s,
                             int64_t created_epoch, int64_t expires_epoch, int32_t ttl_s,
                             int64_t barrier_seq) {
  IncomingCommand c;
  std::strncpy(c.id, cmd_id, kMaxUuidLen - 1);
  std::strncpy(c.pump_id, pump_id, kMaxUuidLen - 1);
  c.action = CommandAction::kStart;
  c.has_duration = true;
  c.duration_seconds = duration_s;
  c.created_at_epoch = created_epoch;
  c.expires_at_epoch = expires_epoch;
  c.ttl_seconds = ttl_s;
  c.stop_barrier_seq = barrier_seq;
  c.dispatch_attempt = 1;
  return c;
}

IncomingCommand makeStopCmd(const char* cmd_id, const char* pump_id, int64_t created_epoch,
                            int64_t barrier_seq) {
  IncomingCommand c;
  std::strncpy(c.id, cmd_id, kMaxUuidLen - 1);
  std::strncpy(c.pump_id, pump_id, kMaxUuidLen - 1);
  c.action = CommandAction::kStop;
  c.has_duration = false;
  c.created_at_epoch = created_epoch;
  c.expires_at_epoch = created_epoch - 100;  // Intentionally expired to prove STOP ignores expiry!
  c.ttl_seconds = 0;
  c.stop_barrier_seq = barrier_seq;
  c.dispatch_attempt = 1;
  return c;
}

void testSafeStartupAndBootId() {
  MockNvs nvs;
  MockRelay relay;
  relay.state[0] = true;  // Simulate dirty state before boot

  SafetyConfig cfg;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  core.begin("a1b2c3d4", 0);

  assert(relay.all_off_calls >= 1);
  assert(!relay.isPumpOn(PumpSlot::kBench));
  assert(core.bootId() == 1);
  assert(core.state() == SafetyState::kBootSafe);

  // Healthy dry tick transitions BOOT_SAFE -> IDLE
  core.tick(makeDryHealthySample(), 25);
  assert(core.state() == SafetyState::kIdle);
  assert(!core.isFaultLocked());

  // Reboot increments boot_id to 2 and stays safe OFF
  SafetyCore core2(&nvs, &relay, cfg);
  core2.configurePump(PumpSlot::kBench, makeBenchPump());
  core2.begin("deadbeef", 0);
  assert(core2.bootId() == 2);
  assert(!relay.isPumpOn(PumpSlot::kBench));
  std::cout << "[PASS] testSafeStartupAndBootId\n";
}

void testMoistureProbeHysteresisAndDisconnect() {
  MoistureThresholds t;
  // Dry air reading
  auto r1 = evaluateMoistureAdc(2900, false, t);
  assert(r1.health == SensorHealth::kOk && !r1.is_wet);
  // Wet reading trips leak
  auto r2 = evaluateMoistureAdc(1950, false, t);
  assert(r2.health == SensorHealth::kOk && r2.is_wet);
  // Inside hysteresis band (2200) stays wet
  auto r3 = evaluateMoistureAdc(2200, true, t);
  assert(r3.health == SensorHealth::kOk && r3.is_wet);
  // Above clear threshold (2400) clears wet
  auto r4 = evaluateMoistureAdc(2400, true, t);
  assert(r4.health == SensorHealth::kOk && !r4.is_wet);
  // Rail-shorted / disconnected readings
  auto r5 = evaluateMoistureAdc(15, false, t);
  assert(r5.health == SensorHealth::kDisconnected);
  auto r6 = evaluateMoistureAdc(4090, false, t);
  assert(r6.health == SensorHealth::kDisconnected);
  auto r7 = evaluateMoistureAdc(-1, false, t);
  assert(r7.health == SensorHealth::kInvalid);
  std::cout << "[PASS] testMoistureProbeHysteresisAndDisconnect\n";
}

void testLocalLeakCutoffAndFaultLatchAcrossReboot() {
  MockNvs nvs;
  MockRelay relay;
  SafetyConfig cfg;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  core.begin("11223344", 0);
  core.tick(makeDryHealthySample(), 25);

  const int64_t now_utc = 1764720000LL;
  CommandReceiptContext rc{100, 120, true, now_utc};
  auto start_cmd = makeStartCmd("cmd-0001", kBenchPumpId, 15, now_utc - 2, now_utc + 60, 58, 0);
  PendingAck ack = core.handleCommand(start_cmd, rc);
  assert(ack.status == AckStatus::kAccepted);
  assert(core.state() == SafetyState::kRunning);
  assert(relay.isPumpOn(PumpSlot::kBench));

  // Leak hits probe while running — 2 ticks * 25 ms = 50 ms (<= 100 ms local cutoff!)
  SensorSample wet = makeDryHealthySample();
  wet.leak_detected = true;
  wet.leak_probe_raw_adc = 1500;
  core.tick(wet, 125);  // tick 1
  core.tick(wet, 150);  // tick 2 -> cutoff at +50 ms!

  assert(!relay.isPumpOn(PumpSlot::kBench));
  assert(core.state() == SafetyState::kFaultLocked);
  assert(core.isFaultLocked());
  assert(std::strcmp(core.faultLockReason(), "leak_detected") == 0);

  PendingAck fail_ack;
  assert(core.popPendingAck(&fail_ack));
  assert(std::strcmp(fail_ack.command_id, "cmd-0001") == 0);
  assert(fail_ack.status == AckStatus::kFailed);
  assert(std::strcmp(fail_ack.reason, "leak_detected") == 0);

  // Reboot ESP32: FAULT_LOCKED MUST PERSIST!
  SafetyCore rebooted(&nvs, &relay, cfg);
  rebooted.configurePump(PumpSlot::kBench, makeBenchPump());
  rebooted.begin("55667788", 0);
  assert(rebooted.bootId() == 2);
  assert(rebooted.state() == SafetyState::kFaultLocked);
  assert(rebooted.isFaultLocked());
  assert(std::strcmp(rebooted.faultLockReason(), "leak_detected") == 0);

  // STOP command MUST NOT clear FAULT_LOCKED
  auto stop_cmd = makeStopCmd("cmd-stop-1", kBenchPumpId, now_utc + 5, 1);
  PendingAck stop_ack = rebooted.handleCommand(stop_cmd, CommandReceiptContext{50, 9000, false, 0});
  assert(stop_ack.status == AckStatus::kCompleted);
  assert(rebooted.state() == SafetyState::kFaultLocked);
  assert(rebooted.isFaultLocked());

  // START while FAULT_LOCKED must be rejected
  auto start2 = makeStartCmd("cmd-0002", kBenchPumpId, 10, now_utc + 10, now_utc + 70, 60, 1);
  PendingAck rej = rebooted.handleCommand(start2, CommandReceiptContext{100, 100, true, now_utc + 11});
  assert(rej.status == AckStatus::kRejected);
  assert(std::strcmp(rej.reason, "physical_interlock_locked") == 0);

  // Physical reset button held WHILE probe is STILL WET -> MUST NOT UNLOCK
  wet.physical_reset_pressed = true;
  rebooted.tick(wet, 200);
  rebooted.tick(wet, 1500);
  assert(rebooted.state() == SafetyState::kFaultLocked);

  // Dry probe + hold physical reset button for >= 1000 ms -> UNLOCKS + sets physical_reset_cleared
  SensorSample dry_reset = makeDryHealthySample();
  dry_reset.physical_reset_pressed = true;
  rebooted.tick(dry_reset, 2000);
  assert(rebooted.state() == SafetyState::kFaultLocked);  // Not held long enough yet
  rebooted.tick(dry_reset, 3050);                         // >= 1000 ms held
  assert(rebooted.state() == SafetyState::kIdle);
  assert(!rebooted.isFaultLocked());

  TelemetrySnapshot snap1 = rebooted.buildTelemetrySnapshot(now_utc + 20);
  assert(snap1.physical_reset_cleared == true);
  rebooted.markPhysicalResetTelemetryAccepted();
  TelemetrySnapshot snap2 = rebooted.buildTelemetrySnapshot(now_utc + 30);
  assert(snap2.physical_reset_cleared == false);
  std::cout << "[PASS] testLocalLeakCutoffAndFaultLatchAcrossReboot\n";
}

void testStopPriorityReplayProtectionAndBarrierAcrossReboot() {
  MockNvs nvs;
  MockRelay relay;
  SafetyConfig cfg;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  core.begin("boot0001", 0);
  core.tick(makeDryHealthySample(), 25);

  const int64_t t0 = 1764720000LL;

  // Start valid command and let it finish cleanly
  auto start1 = makeStartCmd("cmd-run-1", kBenchPumpId, 5, t0, t0 + 60, 58, 0);
  PendingAck a1 = core.handleCommand(start1, CommandReceiptContext{100, 80, true, t0 + 1});
  assert(a1.status == AckStatus::kAccepted);
  assert(relay.energize_calls == 1);

  // Advance 5000 ms -> runtime completed
  core.tick(makeDryHealthySample(), 5100);
  assert(core.state() == SafetyState::kIdle);
  assert(!relay.isPumpOn(PumpSlot::kBench));
  PendingAck done_ack;
  assert(core.popPendingAck(&done_ack));
  assert(done_ack.status == AckStatus::kCompleted);

  // Issue STOP with barrier_seq = 3 while SNTP is unsynced and RTT is 9000 ms -> STOP still executes!
  auto stop3 = makeStopCmd("cmd-stop-3", kBenchPumpId, t0 + 20, 3);
  PendingAck s3 = core.handleCommand(stop3, CommandReceiptContext{5200, 9000, false, 0});
  assert(s3.status == AckStatus::kCompleted);
  assert(core.lastStopBarrierSeq(PumpSlot::kBench) == 3);

  // Reboot device and test NVS replay ring + NVS STOP barrier persistence!
  SafetyCore core2(&nvs, &relay, cfg);
  core2.configurePump(PumpSlot::kBench, makeBenchPump());
  core2.begin("boot0002", 0);
  core2.tick(makeDryHealthySample(), 25);

  // 1. Replayed cmd-run-1 MUST NOT re-energize pump; returns stored completed ACK!
  PendingAck replay_ack = core2.handleCommand(start1, CommandReceiptContext{100, 80, true, t0 + 25});
  assert(replay_ack.status == AckStatus::kCompleted);
  assert(relay.energize_calls == 1);  // Still 1 — never re-energized!

  // 2. Delayed START with older stop_barrier_seq (2 < 3) rejected as superseded_by_newer_stop!
  auto stale_start = makeStartCmd("cmd-old-seq", kBenchPumpId, 5, t0 + 25, t0 + 90, 60, 2);
  PendingAck sup1 = core2.handleCommand(stale_start, CommandReceiptContext{150, 80, true, t0 + 26});
  assert(sup1.status == AckStatus::kRejected);
  assert(std::strcmp(sup1.reason, "superseded_by_newer_stop") == 0);
  assert(relay.energize_calls == 1);

  // 3. Delayed START with equal barrier_seq (3) but created_at <= last_stop_created_at -> rejected!
  auto stale_time = makeStartCmd("cmd-old-time", kBenchPumpId, 5, t0 + 20, t0 + 90, 60, 3);
  PendingAck sup2 = core2.handleCommand(stale_time, CommandReceiptContext{200, 80, true, t0 + 26});
  assert(sup2.status == AckStatus::kRejected);
  assert(std::strcmp(sup2.reason, "superseded_by_newer_stop") == 0);
  assert(relay.energize_calls == 1);

  // 4. Power-loss mid-run test: accept a new START, reboot WITHOUT completing, then replay same ID!
  auto mid_run = makeStartCmd("cmd-powerloss", kBenchPumpId, 10, t0 + 30, t0 + 90, 58, 3);
  PendingAck mid_ack = core2.handleCommand(mid_run, CommandReceiptContext{300, 80, true, t0 + 31});
  assert(mid_ack.status == AckStatus::kAccepted);
  assert(relay.energize_calls == 2);

  SafetyCore core3(&nvs, &relay, cfg);
  core3.configurePump(PumpSlot::kBench, makeBenchPump());
  core3.begin("boot0003", 0);
  core3.tick(makeDryHealthySample(), 25);

  PendingAck after_powerloss =
      core3.handleCommand(mid_run, CommandReceiptContext{100, 80, true, t0 + 35});
  assert(after_powerloss.status == AckStatus::kFailed);
  assert(std::strcmp(after_powerloss.reason, "interrupted_by_reboot") == 0);
  assert(relay.energize_calls == 2);  // NEVER restarted!
  std::cout << "[PASS] testStopPriorityReplayProtectionAndBarrierAcrossReboot\n";
}

void testCommandFreshnessExpiryAndDurationFailClosed() {
  MockNvs nvs;
  MockRelay relay;
  SafetyConfig cfg;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  core.begin("fresh001", 0);
  core.tick(makeDryHealthySample(), 25);

  const int64_t t0 = 1764720000LL;

  // Rule 1: ttl_seconds <= 0
  auto c1 = makeStartCmd("exp-ttl", kBenchPumpId, 10, t0, t0 + 60, 0, 0);
  auto a1 = core.handleCommand(c1, CommandReceiptContext{100, 100, true, t0 + 1});
  assert(a1.status == AckStatus::kRejected);
  assert(std::strcmp(a1.reason, "command_expired_or_freshness_unverified") == 0);

  // Rule 2: HTTP RTT > 5000 ms
  auto c2 = makeStartCmd("exp-rtt", kBenchPumpId, 10, t0, t0 + 60, 55, 0);
  auto a2 = core.handleCommand(c2, CommandReceiptContext{200, 5001, true, t0 + 1});
  assert(a2.status == AckStatus::kRejected);
  assert(std::strcmp(a2.reason, "command_expired_or_freshness_unverified") == 0);

  // Rule 3: SNTP clock unsynced
  auto c3 = makeStartCmd("exp-sntp", kBenchPumpId, 10, t0, t0 + 60, 55, 0);
  auto a3 = core.handleCommand(c3, CommandReceiptContext{300, 100, false, 0});
  assert(a3.status == AckStatus::kRejected);
  assert(std::strcmp(a3.reason, "command_expired_or_freshness_unverified") == 0);

  // Rule 4: esp32_utc >= expires_at - 2s (skew safety margin)
  auto c4 = makeStartCmd("exp-skew", kBenchPumpId, 10, t0, t0 + 10, 5, 0);
  auto a4 = core.handleCommand(c4, CommandReceiptContext{400, 100, true, t0 + 8});
  assert(a4.status == AckStatus::kRejected);
  assert(std::strcmp(a4.reason, "command_expired_or_freshness_unverified") == 0);

  // Duration exceeding hard_max_runtime_s (30s)
  auto c5 = makeStartCmd("bad-dur", kBenchPumpId, 31, t0, t0 + 60, 55, 0);
  auto a5 = core.handleCommand(c5, CommandReceiptContext{500, 100, true, t0 + 1});
  assert(a5.status == AckStatus::kRejected);
  assert(std::strcmp(a5.reason, "invalid_duration_seconds") == 0);

  assert(relay.energize_calls == 0);
  std::cout << "[PASS] testCommandFreshnessExpiryAndDurationFailClosed\n";
}

void testNetworkLossDuringRunAndDisconnectedSensor() {
  MockNvs nvs;
  MockRelay relay;
  SafetyConfig cfg;
  cfg.local_net_loss_stop_ms = 15000;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  core.begin("netloss1", 0);
  core.tick(makeDryHealthySample(), 25);

  const int64_t t0 = 1764720000LL;
  auto c1 = makeStartCmd("cmd-netloss", kBenchPumpId, 25, t0, t0 + 60, 55, 0);
  auto a1 = core.handleCommand(c1, CommandReceiptContext{1000, 100, true, t0 + 1});
  assert(a1.status == AckStatus::kAccepted);
  assert(relay.isPumpOn(PumpSlot::kBench));

  // No backend contact for > 15s -> cuts pump locally & latches network_loss_during_run
  core.tick(makeDryHealthySample(), 15999);
  assert(core.state() == SafetyState::kRunning);
  core.tick(makeDryHealthySample(), 16001);
  assert(core.state() == SafetyState::kFaultLocked);
  assert(!relay.isPumpOn(PumpSlot::kBench));
  assert(std::strcmp(core.faultLockReason(), "network_loss_during_run") == 0);

  PendingAck fail_ack;
  assert(core.popPendingAck(&fail_ack));
  assert(fail_ack.status == AckStatus::kFailed);
  assert(std::strcmp(fail_ack.reason, "network_loss_during_run") == 0);

  // Separate test: disconnected moisture probe at boot latches sensor_disconnected
  MockNvs nvs2;
  MockRelay relay2;
  SafetyCore core2(&nvs2, &relay2, cfg);
  core2.configurePump(PumpSlot::kBench, makeBenchPump());
  core2.begin("disc0001", 0);
  SensorSample disc = makeDryHealthySample();
  disc.leak_probe_health = SensorHealth::kDisconnected;
  disc.leak_probe_raw_adc = 0;
  for (int i = 0; i < 10; ++i) {
    core2.tick(disc, static_cast<uint32_t>(i * 25));
  }
  assert(core2.state() == SafetyState::kFaultLocked);
  assert(std::strcmp(core2.faultLockReason(), "sensor_disconnected") == 0);
  std::cout << "[PASS] testNetworkLossDuringRunAndDisconnectedSensor\n";
}

void testStageBCircularV2ModularityAndCommissioningGate() {
  MockNvs nvs;
  MockRelay relay;
  SafetyConfig cfg;
  SafetyCore core(&nvs, &relay, cfg);
  core.configurePump(PumpSlot::kBench, makeBenchPump());
  // Uncommissioned by default!
  core.configurePump(PumpSlot::kRecovery, makeRecoveryPump(false));
  core.begin("stageb01", 0);
  core.tick(makeDryHealthySample(), 25);

  const int64_t t0 = 1764720000LL;
  auto rec_cmd = makeStartCmd("cmd-rec-uncomm", kRecoveryPumpId, 15, t0, t0 + 60, 55, 0);
  PendingAck rej = core.handleCommand(rec_cmd, CommandReceiptContext{100, 100, true, t0 + 1});
  assert(rej.status == AckStatus::kRejected);
  assert(std::strcmp(rej.reason, "pump_not_commissioned") == 0);
  assert(relay.energize_calls == 0);

  // Test ultrasonic distance-to-liters math & invalid rejection (never 0 on invalid)
  TankCalibration cal;
  cal.enabled = true;
  cal.capacity_liters = 20.0f;
  cal.empty_distance_cm = 35.0f;
  cal.full_distance_cm = 5.0f;
  float liters = -1.0f;
  assert(distanceCmToLiters(20.0f, 2.0f, 200.0f, cal, &liters));
  assert(std::fabs(liters - 10.0f) < 0.01f);
  assert(!distanceCmToLiters(NAN, 2.0f, 200.0f, cal, &liters));
  assert(!distanceCmToLiters(1.0f, 2.0f, 200.0f, cal, &liters));   // Below sensor min
  assert(!distanceCmToLiters(90.0f, 2.0f, 200.0f, cal, &liters));  // Way below tank bottom

  // Now simulate a commissioned recovery pump verifying source_low & destination_full cutoffs
  SafetyCore core_v2(&nvs, &relay, cfg);
  core_v2.configurePump(PumpSlot::kRecovery, makeRecoveryPump(true));
  core_v2.begin("stageb02", 0);

  SensorSample v2_ok = makeDryHealthySample();
  v2_ok.floats_enabled = true;
  v2_ok.floats_health = SensorHealth::kOk;
  v2_ok.source_low = false;
  v2_ok.destination_full = false;
  v2_ok.tanks[static_cast<size_t>(TankSlot::kGrey)].configured = true;
  std::strncpy(v2_ok.tanks[static_cast<size_t>(TankSlot::kGrey)].tank_id, kGreyTankId,
               kMaxUuidLen - 1);
  v2_ok.tanks[static_cast<size_t>(TankSlot::kGrey)].health = SensorHealth::kOk;
  v2_ok.tanks[static_cast<size_t>(TankSlot::kGrey)].has_valid_liters = true;
  v2_ok.tanks[static_cast<size_t>(TankSlot::kGrey)].current_liters = 12.0f;

  v2_ok.tanks[static_cast<size_t>(TankSlot::kRecovered)].configured = true;
  std::strncpy(v2_ok.tanks[static_cast<size_t>(TankSlot::kRecovered)].tank_id, kRecoveredTankId,
               kMaxUuidLen - 1);
  v2_ok.tanks[static_cast<size_t>(TankSlot::kRecovered)].health = SensorHealth::kOk;
  v2_ok.tanks[static_cast<size_t>(TankSlot::kRecovered)].has_valid_liters = true;
  v2_ok.tanks[static_cast<size_t>(TankSlot::kRecovered)].current_liters = 4.0f;

  core_v2.tick(v2_ok, 25);
  auto rec_start = makeStartCmd("cmd-rec-ok", kRecoveryPumpId, 20, t0, t0 + 60, 55, 0);
  PendingAck acc = core_v2.handleCommand(rec_start, CommandReceiptContext{100, 100, true, t0 + 1});
  assert(acc.status == AckStatus::kAccepted);
  assert(relay.isPumpOn(PumpSlot::kRecovery));

  // Trigger destination_full float -> immediate cutoff + FAULT_LOCKED("destination_full")
  SensorSample v2_full = v2_ok;
  v2_full.destination_full = true;
  core_v2.tick(v2_full, 125);
  assert(!relay.isPumpOn(PumpSlot::kRecovery));
  assert(core_v2.state() == SafetyState::kFaultLocked);
  assert(std::strcmp(core_v2.faultLockReason(), "destination_full") == 0);
  std::cout << "[PASS] testStageBCircularV2ModularityAndCommissioningGate\n";
}

void testJsonProtocolContractAndNullSensorHandling() {
  // 1. ISO8601 UTC parse & format round-trip
  int64_t parsed_epoch = 0;
  assert(parseIso8601Utc("2026-12-03T10:01:00Z", &parsed_epoch));
  char iso_buf[24];
  assert(formatIso8601Utc(parsed_epoch, iso_buf, sizeof(iso_buf)));
  assert(std::strcmp(iso_buf, "2026-12-03T10:01:00Z") == 0);

  // Parse fractional seconds + +00:00 offset
  int64_t parsed_frac = 0;
  assert(parseIso8601Utc("2026-12-03T10:01:00.456789+00:00", &parsed_frac));
  assert(parsed_frac == parsed_epoch);

  // Reject timezone-naive timestamps
  int64_t dummy = 0;
  assert(!parseIso8601Utc("2026-12-03T10:01:00", &dummy));

  // 2. Parse FastAPI DeviceCommandPollResponse
  const char* poll_json = R"({
    "command": {
      "id": "99999999-9999-4999-8999-999999999999",
      "pump_id": "11111111-1111-4111-8111-111111111111",
      "action": "start",
      "duration_seconds": 10,
      "expires_at": "2026-12-03T10:01:00Z",
      "ttl_seconds": 58,
      "stop_barrier_seq": 3,
      "created_at": "2026-12-03T10:00:00Z",
      "dispatch_attempt": 1
    },
    "server_utc": "2026-12-03T10:00:02Z"
  })";
  bool has_cmd = false;
  IncomingCommand cmd;
  int64_t srv_utc = 0;
  assert(parseCommandPollJson(poll_json, &has_cmd, &cmd, &srv_utc));
  assert(has_cmd);
  assert(cmd.action == CommandAction::kStart);
  assert(cmd.duration_seconds == 10);
  assert(cmd.ttl_seconds == 58);
  assert(cmd.stop_barrier_seq == 3);
  assert(cmd.expires_at_epoch == parsed_epoch);

  // 3. Serialize telemetry with one valid tank and one disconnected tank (MUST emit null, never 0!)
  TelemetrySnapshot snap;
  snap.state = SafetyState::kIdle;
  snap.boot_id = 4;
  std::strncpy(snap.boot_session_id, "9f2a8c1e", kMaxSessionIdLen - 1);
  snap.sequence = 102;
  snap.observed_at_epoch = parsed_epoch;
  snap.physical_reset_cleared = false;
  snap.leak_detected = false;
  snap.has_sensor_disconnected = true;

  snap.tanks[0].configured = true;
  std::strncpy(snap.tanks[0].tank_id, kFreshTankId, kMaxUuidLen - 1);
  snap.tanks[0].health = SensorHealth::kOk;
  snap.tanks[0].has_valid_liters = true;
  snap.tanks[0].current_liters = 12.40f;

  snap.tanks[1].configured = true;
  std::strncpy(snap.tanks[1].tank_id, kGreyTankId, kMaxUuidLen - 1);
  snap.tanks[1].health = SensorHealth::kDisconnected;
  snap.tanks[1].has_valid_liters = false;
  snap.tanks[1].current_liters = 0.0f;

  snap.pumps[0].configured = true;
  std::strncpy(snap.pumps[0].pump_id, kBenchPumpId, kMaxUuidLen - 1);
  snap.pumps[0].running = false;
  snap.pumps[0].locked = false;

  std::string out_json;
  assert(serializeTelemetryJson(snap, "esp01", "0.1.0-smart-v1", &out_json));

  JsonDocument doc;
  assert(!deserializeJson(doc, out_json));
  assert(std::strcmp(doc["event_id"], "esp01-b4-s102") == 0);
  assert(doc["tanks"][0]["current_liters"].as<double>() > 12.39);
  assert(doc["tanks"][1]["current_liters"].isNull());  // NEVER 0!
  assert(std::strcmp(doc["faults"][0], "sensor_disconnected") == 0);

  // Print serialized sample JSON for cross-validation with FastAPI Pydantic schema
  std::cout << "SAMPLE_TELEMETRY_JSON=" << out_json << "\n";

  PendingAck ack;
  ack.valid = true;
  std::strncpy(ack.command_id, "99999999-9999-4999-8999-999999999999", kMaxUuidLen - 1);
  ack.status = AckStatus::kRejected;
  std::strncpy(ack.reason, "command_expired_or_freshness_unverified", kMaxReasonLen - 1);
  std::string ack_json;
  assert(serializeAckJson(ack, &ack_json));
  std::cout << "SAMPLE_ACK_JSON=" << ack_json << "\n";
  std::cout << "[PASS] testJsonProtocolContractAndNullSensorHandling\n";
}

}  // namespace

int main() {
  testSafeStartupAndBootId();
  testMoistureProbeHysteresisAndDisconnect();
  testLocalLeakCutoffAndFaultLatchAcrossReboot();
  testStopPriorityReplayProtectionAndBarrierAcrossReboot();
  testCommandFreshnessExpiryAndDurationFailClosed();
  testNetworkLossDuringRunAndDisconnectedSensor();
  testStageBCircularV2ModularityAndCommissioningGate();
  testJsonProtocolContractAndNullSensorHandling();
  std::cout << "ALL 8 FIRMWARE CORE HOST TEST SUITES PASSED.\n";
  return 0;
}
