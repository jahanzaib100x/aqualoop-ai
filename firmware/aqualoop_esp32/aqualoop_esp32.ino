// ============================================================================
// AquaLoop AI — ESP32 Edge Firmware (Stage A Smart V1 + Modular Stage B V2)
// ============================================================================
// Contracts:
//   - docs/HARDWARE_SPEC.md (Dual-task non-blocking local safety, NVS latches)
//   - docs/API_CONTRACT.md  (§4.7 Device telemetry, command poll, ACK)
//
// FreeRTOS Task Isolation:
//   - Local Safety Task (Core 1, Priority 3, 25 ms period):
//       Reads local sensors, runs SafetyCore FSM, enforces <= 100 ms local
//       relay cutoff, NVS fault latch, and physical reset hold check.
//       NEVER blocks on Wi-Fi, DNS, TLS, or HTTP!
//   - Network Task (Core 0, Priority 1):
//       Maintains Wi-Fi + SNTP UTC sync, sends HTTPS telemetry (verified TLS),
//       polls /commands/next, and dispatches /ack responses.
// ============================================================================

#include <Arduino.h>
#include <esp_system.h>
#include <cstdio>
#include <cstring>
#include <string>

#include "config.h"
#include "net_client.h"
#include "nvs_store.h"
#include "protocol_json.h"
#include "protocol_types.h"
#include "safety_core.h"
#include "secrets_loader.h"
#include "sensors.h"

using namespace aqualoop;

namespace {

constexpr uint32_t kSafetyTaskStackBytes = 6144;
constexpr uint32_t kNetworkTaskStackBytes = 12288;

Esp32NvsPersistence g_persistence;
Esp32RelayDriver g_relay;
Esp32SensorSuite g_sensors;
Esp32NetClient g_net;

SafetyConfig makeSafetyConfig() {
  SafetyConfig cfg;
  cfg.local_net_loss_stop_ms = static_cast<uint32_t>(AQUALOOP_LOCAL_NET_LOSS_STOP_S) * 1000U;
  cfg.max_cmd_rtt_ms = AQUALOOP_MAX_CMD_RTT_MS;
  cfg.cmd_expiry_margin_s = AQUALOOP_CMD_EXPIRY_MARGIN_S;
  cfg.reset_hold_ms = AQUALOOP_RESET_HOLD_MS;
  cfg.leak_debounce_ticks = AQUALOOP_LEAK_DEBOUNCE_TICKS;
  cfg.sensor_fault_debounce_ticks = AQUALOOP_SENSOR_FAULT_DEBOUNCE_TICKS;
  return cfg;
}

SafetyCore g_safety(&g_persistence, &g_relay, makeSafetyConfig());
SemaphoreHandle_t g_stateMutex = nullptr;

// Latest sensor diagnostics snapshot for Serial Monitor (protected by g_stateMutex)
SensorSample g_latestDiagSample;
bool g_hasDiagSample = false;

void generateBootSessionId(char* out_buf, size_t out_size) {
  const uint32_t rnd = esp_random();
  std::snprintf(out_buf, out_size, "%08lx", static_cast<unsigned long>(rnd));
}

void configureTanksAndPumps() {
  // Stage A: Smart V1 supervised bench_test pump
  if (std::strlen(AQUALOOP_BENCH_PUMP_ID) > 0) {
    PumpConfig bench;
    bench.configured = true;
    bench.commissioned_enabled = true;  // Supervised manager START only (enforced by backend)
    std::strncpy(bench.pump_id, AQUALOOP_BENCH_PUMP_ID, kMaxUuidLen - 1);
    bench.hard_max_runtime_s = AQUALOOP_BENCH_HARD_MAX_RUNTIME_S;
    bench.require_source_low = false;
    bench.require_destination_full = false;
    bench.require_level_sensors = false;
    g_safety.configurePump(PumpSlot::kBench, bench);
  }

  // Stage B: Circular V2 recovery pump (DISABLED BY DEFAULT until commissioned)
  if (std::strlen(AQUALOOP_RECOVERY_PUMP_ID) > 0) {
    PumpConfig recovery;
    recovery.configured = true;
    recovery.commissioned_enabled = (AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP != 0);
    std::strncpy(recovery.pump_id, AQUALOOP_RECOVERY_PUMP_ID, kMaxUuidLen - 1);
    recovery.hard_max_runtime_s = AQUALOOP_RECOVERY_HARD_MAX_RUNTIME_S;
    recovery.require_source_low = true;
    recovery.require_destination_full = true;
    recovery.require_level_sensors = true;
    g_safety.configurePump(PumpSlot::kRecovery, recovery);
  }

  // Stage B: Ultrasonic tank calibration table (DISABLED BY DEFAULT)
  TankCalibration cals[kMaxTanks];
#if AQUALOOP_ENABLE_STAGE_B_ULTRASONIC
  if (std::strlen(AQUALOOP_FRESH_TANK_ID) > 0) {
    cals[static_cast<size_t>(TankSlot::kFresh)].enabled = true;
    std::strncpy(cals[static_cast<size_t>(TankSlot::kFresh)].tank_id, AQUALOOP_FRESH_TANK_ID,
                 kMaxUuidLen - 1);
    cals[static_cast<size_t>(TankSlot::kFresh)].capacity_liters = AQUALOOP_FRESH_TANK_CAPACITY_L;
    cals[static_cast<size_t>(TankSlot::kFresh)].empty_distance_cm = AQUALOOP_FRESH_TANK_EMPTY_CM;
    cals[static_cast<size_t>(TankSlot::kFresh)].full_distance_cm = AQUALOOP_FRESH_TANK_FULL_CM;
  }
  if (std::strlen(AQUALOOP_GREY_TANK_ID) > 0) {
    cals[static_cast<size_t>(TankSlot::kGrey)].enabled = true;
    std::strncpy(cals[static_cast<size_t>(TankSlot::kGrey)].tank_id, AQUALOOP_GREY_TANK_ID,
                 kMaxUuidLen - 1);
    cals[static_cast<size_t>(TankSlot::kGrey)].capacity_liters = AQUALOOP_GREY_TANK_CAPACITY_L;
    cals[static_cast<size_t>(TankSlot::kGrey)].empty_distance_cm = AQUALOOP_GREY_TANK_EMPTY_CM;
    cals[static_cast<size_t>(TankSlot::kGrey)].full_distance_cm = AQUALOOP_GREY_TANK_FULL_CM;
  }
  if (std::strlen(AQUALOOP_RECOVERED_TANK_ID) > 0) {
    cals[static_cast<size_t>(TankSlot::kRecovered)].enabled = true;
    std::strncpy(cals[static_cast<size_t>(TankSlot::kRecovered)].tank_id,
                 AQUALOOP_RECOVERED_TANK_ID, kMaxUuidLen - 1);
    cals[static_cast<size_t>(TankSlot::kRecovered)].capacity_liters =
        AQUALOOP_RECOVERED_TANK_CAPACITY_L;
    cals[static_cast<size_t>(TankSlot::kRecovered)].empty_distance_cm =
        AQUALOOP_RECOVERED_TANK_EMPTY_CM;
    cals[static_cast<size_t>(TankSlot::kRecovered)].full_distance_cm =
        AQUALOOP_RECOVERED_TANK_FULL_CM;
  }
#endif
  g_sensors.begin(cals);
}

// ============================================================================
// High-Priority Local Safety Task (Core 1, 25 ms period, zero network I/O)
// ============================================================================
void safetyTask(void* /*param*/) {
  TickType_t last_wake = xTaskGetTickCount();
  const TickType_t period = pdMS_TO_TICKS(AQUALOOP_SAFETY_TICK_MS);
  uint32_t last_diag_ms = 0;
  SafetyState last_logged_state = SafetyState::kBootSafe;

  for (;;) {
    const uint32_t now_ms = millis();
    const SensorSample sample = g_sensors.readAll(now_ms);

    SafetyState current_state = SafetyState::kBootSafe;
    bool locked = false;
    char lock_reason[kMaxReasonLen] = {0};

    if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
      g_safety.tick(sample, now_ms);
      g_latestDiagSample = sample;
      g_hasDiagSample = true;
      current_state = g_safety.state();
      locked = g_safety.isFaultLocked();
      std::strncpy(lock_reason, g_safety.faultLockReason(), sizeof(lock_reason) - 1);
      xSemaphoreGive(g_stateMutex);
    } else {
      // Fail-safe: if mutex somehow contended > 5 ms while wet/faulted, cut relay directly!
      if (sample.leak_detected || sample.leak_probe_health != SensorHealth::kOk) {
        g_relay.setAllOff();
      }
    }

    if (current_state != last_logged_state) {
      Serial.printf("[SAFETY] State transition: %s -> %s (locked=%s, reason=%s, relay_mode=%s)\n",
                    safetyStateToStr(last_logged_state), safetyStateToStr(current_state),
                    locked ? "true" : "false", lock_reason[0] ? lock_reason : "none",
                    AQUALOOP_ENABLE_RELAY_OUTPUT ? "LIVE" : "DRY_RUN");
      last_logged_state = current_state;
    }

    if (static_cast<uint32_t>(now_ms - last_diag_ms) >= 2000U) {
      last_diag_ms = now_ms;
      Serial.printf(
          "[DIAG] state=%s | moisture_adc=%d (health=%u, leak=%s) | reset_btn=%s | "
          "pump_bench=%s | wifi=%s | sntp=%s | shwm=%uB | heap=%lu\n",
          safetyStateToStr(current_state), sample.leak_probe_raw_adc,
          static_cast<unsigned>(sample.leak_probe_health), sample.leak_detected ? "WET" : "DRY",
          sample.physical_reset_pressed ? "HELD" : "open",
          g_relay.isPumpOn(PumpSlot::kBench)
              ? (AQUALOOP_ENABLE_RELAY_OUTPUT ? "ON" : "ON(DRY_RUN)")
              : "OFF",
          g_net.isWifiConnected() ? "UP" : "DOWN", g_net.isSntpSynced() ? "SYNCED" : "UNSYNCED",
          static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
          static_cast<unsigned long>(ESP.getFreeHeap()));
    }

    vTaskDelayUntil(&last_wake, period);
  }
}

// ============================================================================
// Lower-Priority Network Task (Core 0, Wi-Fi / SNTP / Verified TLS HTTPS)
// ============================================================================
void networkTask(void* /*param*/) {
  uint32_t last_telemetry_ms = 0;
  uint32_t last_poll_ms = 0;
  bool was_wifi_connected = false;
  bool was_sntp_synced = false;

  // Task-private static working buffers (exclusively owned by this single networkTask
  // instance) keep ~1.4 KB of structs off the TLS-bearing task stack.
  static PendingAck s_inflight_ack;
  static PollHttpResult s_poll;
  static PendingAck s_immediate_ack;
  static TelemetrySnapshot s_telemetry_snap;
  static std::string s_ack_json;
  static std::string s_telemetry_json;

  Serial.printf("[NET] Network task online (stack=%luB, nhwm=%uB, heap=%lu)\n",
                static_cast<unsigned long>(kNetworkTaskStackBytes),
                static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                static_cast<unsigned long>(ESP.getFreeHeap()));

  for (;;) {
    const uint32_t now_ms = millis();
    g_net.maintainConnection(now_ms);

    const bool wifi_up = g_net.isWifiConnected();
    if (wifi_up != was_wifi_connected) {
      was_wifi_connected = wifi_up;
      Serial.printf("[NET] Wi-Fi %s | nhwm=%uB heap=%lu\n", wifi_up ? "CONNECTED" : "DISCONNECTED",
                    static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                    static_cast<unsigned long>(ESP.getFreeHeap()));
    }

    const bool sntp_up = wifi_up && g_net.isSntpSynced();
    if (sntp_up && !was_sntp_synced) {
      was_sntp_synced = true;
      Serial.printf("[NET] SNTP UTC clock synced (epoch=%lld) | nhwm=%uB heap=%lu\n",
                    static_cast<long long>(g_net.currentUtcEpoch()),
                    static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                    static_cast<unsigned long>(ESP.getFreeHeap()));
    }

    if (wifi_up) {
      // 1. Flush any pending async ACKs (runtime completion, local fault cutoff, STOP)
      if (!s_inflight_ack.valid && xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
        g_safety.popPendingAck(&s_inflight_ack);
        xSemaphoreGive(g_stateMutex);
      }
      if (s_inflight_ack.valid) {
        s_ack_json.clear();
        if (serializeAckJson(s_inflight_ack, &s_ack_json)) {
          const AckHttpResult res = g_net.postCommandAck(s_inflight_ack, s_ack_json);
          if (res.transport_ok && res.http_code >= 200 && res.http_code < 300) {
            if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
              g_safety.recordBackendContact(millis());
              xSemaphoreGive(g_stateMutex);
            }
          }
          if (res.terminal_drop) {
            Serial.printf("[NET] ACK sent cmd=%s status=%s reason=%s -> HTTP %d\n",
                          s_inflight_ack.command_id, ackStatusToStr(s_inflight_ack.status),
                          s_inflight_ack.reason, res.http_code);
            s_inflight_ack = PendingAck{};
          } else {
            Serial.printf("[NET] ACK retry deferred cmd=%s -> HTTP %d\n",
                          s_inflight_ack.command_id, res.http_code);
          }
        } else {
          s_inflight_ack = PendingAck{};
        }
      }

      // 2. Poll next command every 3.5s (STOP prioritized by backend; works even before SNTP sync!)
      if (static_cast<uint32_t>(now_ms - last_poll_ms) >= AQUALOOP_COMMAND_POLL_MS) {
        last_poll_ms = now_ms;
        s_poll = g_net.pollNextCommand();
        if (s_poll.transport_ok) {
          if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
            g_safety.recordBackendContact(millis());
            xSemaphoreGive(g_stateMutex);
          }
          if (s_poll.has_command) {
            CommandReceiptContext receipt;
            receipt.now_ms = millis();
            receipt.http_rtt_ms = s_poll.rtt_ms;
            receipt.sntp_synced = g_net.isSntpSynced();
            receipt.esp32_utc_epoch = g_net.currentUtcEpoch();

            s_immediate_ack = PendingAck{};
            if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
              s_immediate_ack = g_safety.handleCommand(s_poll.command, receipt);
              xSemaphoreGive(g_stateMutex);
            }
            if (s_immediate_ack.valid) {
              s_ack_json.clear();
              if (serializeAckJson(s_immediate_ack, &s_ack_json)) {
                const AckHttpResult ack_res = g_net.postCommandAck(s_immediate_ack, s_ack_json);
                Serial.printf("[NET] Command cmd=%s action=%u -> ACK %s (%s) HTTP %d (rtt=%lums)\n",
                              s_poll.command.id, static_cast<unsigned>(s_poll.command.action),
                              ackStatusToStr(s_immediate_ack.status), s_immediate_ack.reason,
                              ack_res.http_code, static_cast<unsigned long>(s_poll.rtt_ms));
                if (!ack_res.terminal_drop && !s_inflight_ack.valid) {
                  s_inflight_ack = s_immediate_ack;
                }
              }
            }
          }
        }
      }

      // 3. Send periodic or immediate telemetry once SNTP UTC clock is synced
      bool is_running = false;
      bool immediate_needed = false;
      if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
        is_running = g_safety.isAnyPumpRunning();
        immediate_needed = g_safety.consumeImmediateTelemetryFlag();
        xSemaphoreGive(g_stateMutex);
      }

      const uint32_t cadence_ms =
          is_running ? AQUALOOP_TELEMETRY_RUNNING_MS : AQUALOOP_TELEMETRY_IDLE_MS;
      const bool periodic_due =
          (last_telemetry_ms == 0) ||
          (static_cast<uint32_t>(now_ms - last_telemetry_ms) >= cadence_ms);

      if ((immediate_needed || periodic_due) && g_net.isSntpSynced()) {
        bool built = false;
        const int64_t utc_now = g_net.currentUtcEpoch();
        if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
          g_safety.fillTelemetrySnapshot(utc_now, &s_telemetry_snap);
          built = true;
          xSemaphoreGive(g_stateMutex);
        }
        if (built) {
          s_telemetry_json.clear();
          if (serializeTelemetryJson(s_telemetry_snap, AQUALOOP_DEVICE_SHORT_NAME,
                                     AQUALOOP_FIRMWARE_VERSION, &s_telemetry_json)) {
            int http_code = 0;
            const bool ok = g_net.postTelemetry(s_telemetry_json, &http_code);
            last_telemetry_ms = millis();
            if (ok) {
              if (xSemaphoreTake(g_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
                g_safety.recordBackendContact(millis());
                if (s_telemetry_snap.physical_reset_cleared) {
                  g_safety.markPhysicalResetTelemetryAccepted();
                }
                xSemaphoreGive(g_stateMutex);
              }
              Serial.printf(
                  "[NET] Telemetry OK (HTTP %d) seq=%lu boot=%lu state=%s | nhwm=%uB heap=%lu\n",
                  http_code, static_cast<unsigned long>(s_telemetry_snap.sequence),
                  static_cast<unsigned long>(s_telemetry_snap.boot_id),
                  safetyStateToStr(s_telemetry_snap.state),
                  static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                  static_cast<unsigned long>(ESP.getFreeHeap()));
            } else {
              Serial.printf("[NET] Telemetry failed (HTTP %d) seq=%lu | nhwm=%uB heap=%lu\n",
                            http_code, static_cast<unsigned long>(s_telemetry_snap.sequence),
                            static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                            static_cast<unsigned long>(ESP.getFreeHeap()));
            }
          }
        }
      }
    }

    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

}  // namespace

void setup() {
  // 1. VERY FIRST ACTION: Force all pump relays OFF before Serial, Wi-Fi, or sensors!
  g_relay.initSafeOff();

  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("============================================================");
  Serial.println(" AquaLoop AI — ESP32 Edge Controller (Smart V1 / Modular V2)");
  Serial.printf(" Firmware: %s | Relay Output: %s | Stage B: %s\n", AQUALOOP_FIRMWARE_VERSION,
                AQUALOOP_ENABLE_RELAY_OUTPUT ? "ENABLED (VERIFY POLARITY!)" : "DRY-RUN (SAFE OFF)",
                AQUALOOP_ENABLE_STAGE_B_RECOVERY_PUMP ? "ENABLED" : "DISABLED (DEFAULT)");
  Serial.println("============================================================");

  Serial.printf("[BOOT] 1/5 Relay safe-OFF active | heap=%lu min_heap=%lu loop_hwm=%uB\n",
                static_cast<unsigned long>(ESP.getFreeHeap()),
                static_cast<unsigned long>(ESP.getMinFreeHeap()),
                static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)));

  // 2. Initialize NVS mutex, sensors, boot identity, and persisted FAULT_LOCKED state
  char boot_session_id[kMaxSessionIdLen];
  generateBootSessionId(boot_session_id, sizeof(boot_session_id));

  g_persistence.begin();
  configureTanksAndPumps();
  Serial.println("[BOOT] 2/5 Sensors & pump slots configured; initializing NVS & SafetyCore...");

  g_safety.begin(boot_session_id, millis());

  Serial.printf(
      "[BOOT] 3/5 NVS & SafetyCore ready: boot_id=%lu boot_session_id=%s initial_state=%s "
      "fault_locked=%s (%s) | loop_hwm=%uB heap=%lu\n",
      static_cast<unsigned long>(g_safety.bootId()), boot_session_id,
      safetyStateToStr(g_safety.state()), g_safety.isFaultLocked() ? "true" : "false",
      g_safety.faultLockReason()[0] ? g_safety.faultLockReason() : "none",
      static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
      static_cast<unsigned long>(ESP.getFreeHeap()));

  // 3. Configure non-blocking Wi-Fi / verified TLS client (never prints secrets)
  NetConfig ncfg;
  ncfg.wifi_ssid = AQUALOOP_WIFI_SSID;
  ncfg.wifi_password = AQUALOOP_WIFI_PASSWORD;
  ncfg.api_base_url = AQUALOOP_API_BASE_URL;
  ncfg.device_id = AQUALOOP_DEVICE_ID;
  ncfg.device_secret = AQUALOOP_DEVICE_SECRET;
  ncfg.tls_root_ca_pem = AQUALOOP_TLS_ROOT_CA_PEM;
  ncfg.http_timeout_ms = AQUALOOP_HTTP_TIMEOUT_MS;
  const bool net_cfg_ok = g_net.begin(ncfg);

  Serial.printf("[BOOT] 4/5 Network init complete (cloud_sync=%s) | loop_hwm=%uB heap=%lu\n",
                net_cfg_ok ? "ENABLED" : "OFFLINE_ONLY",
                static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)),
                static_cast<unsigned long>(ESP.getFreeHeap()));

  // 4. Launch isolated FreeRTOS tasks (Safety on Core 1 @ prio 3, Network on Core 0 @ prio 1)
  g_stateMutex = xSemaphoreCreateMutex();
  if (g_stateMutex == nullptr) {
    g_relay.setAllOff();
    Serial.println("[BOOT] FATAL: failed to create g_stateMutex; relays kept OFF.");
    return;
  }

  const BaseType_t safety_ok = xTaskCreatePinnedToCore(
      safetyTask, "AquaLoopSafety", kSafetyTaskStackBytes, nullptr, 3, nullptr, 1);
  if (safety_ok != pdPASS) {
    g_relay.setAllOff();
    Serial.println("[BOOT] FATAL: failed to start AquaLoopSafety task; relays kept OFF.");
    return;
  }

  const BaseType_t net_ok = xTaskCreatePinnedToCore(
      networkTask, "AquaLoopNet", kNetworkTaskStackBytes, nullptr, 1, nullptr, 0);
  if (net_ok != pdPASS) {
    Serial.println("[BOOT] ERROR: failed to start AquaLoopNet task; local safety continues.");
  }

  Serial.printf(
      "[BOOT] 5/5 Tasks running (safety=%luB, net=%luB) | heap=%lu min_heap=%lu loop_hwm=%uB\n",
      static_cast<unsigned long>(kSafetyTaskStackBytes),
      static_cast<unsigned long>(kNetworkTaskStackBytes),
      static_cast<unsigned long>(ESP.getFreeHeap()),
      static_cast<unsigned long>(ESP.getMinFreeHeap()),
      static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)));
}

void loop() {
  // All real-time work runs inside dedicated FreeRTOS tasks.
  vTaskDelay(pdMS_TO_TICKS(1000));
}
