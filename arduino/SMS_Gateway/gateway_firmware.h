#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <Preferences.h>
#include <time.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/queue.h>
#include "sms_pdu.h"
#if __has_include("gateway_config.h")
#include "gateway_config.h"
#else
#include "gateway_config.example.h"
#endif

#include "gateway_log.h"
#include <esp_system.h>

HardwareSerial modem(1);
SemaphoreHandle_t stateMutex;
enum class State { Submitted, Failed, Unknown };
struct Job { String id, phone, message, error; State state = State::Failed; int reference = -1; };
bool modemReady = false;
String modemStatus = "starting";
int signalRssi = 99;
bool submissionUncertain = false;
bool cloudConnected = false, cloudWorkWanted = false;
TaskHandle_t websocketTaskHandle = nullptr;
TaskHandle_t modemTaskHandle = nullptr;

struct Lock {
    Lock() { xSemaphoreTake(stateMutex, portMAX_DELAY); }
    ~Lock() { xSemaphoreGive(stateMutex); }
};
const char *stateName(State s) { switch (s) { case State::Submitted: return "submitted"; case State::Unknown: return "unknown"; default: return "failed"; } }
bool validId(const String &id) {
    if (!id.length() || id.length() > 64) return false;
    for (char c : id) if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_')) return false;
    return true;
}

struct AtReply { bool ok = false; bool prompt = false; bool timedOut = false; String text; int reference = -1; };
// Only the modem task accesses the UART. Unsolicited lines cannot count as OK.
AtReply readReply(uint32_t timeout, bool wantPrompt = false) {
    AtReply result;
    String line;
    uint32_t start = millis();
    while (millis() - start < timeout) {
        while (modem.available()) {
            char c = modem.read();
            if (wantPrompt && c == '>') { gatewayLog("AT RX", "SMS input prompt >"); result.prompt = true; return result; }
            if (c == '\r') continue;
            if (c != '\n') { if (line.length() < 256) line += c; continue; }
            line.trim();
            if (line.length()) {
                gatewayLogModemLine(line);
                if (result.text.length() < 2048) result.text += line + "\n";
                if (line.startsWith("+CMGS:")) result.reference = line.substring(6).toInt();
                if (line == "OK") { result.ok = true; return result; }
                if (line == "ERROR" || line.startsWith("+CMS ERROR:") || line.startsWith("+CME ERROR:")) return result;
            }
            line = "";
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    gatewayLog("AT", "TIMEOUT after %lu ms; partial line bytes=%u", static_cast<unsigned long>(timeout), static_cast<unsigned>(line.length()));
    result.timedOut = true; return result;
}
AtReply command(const String &cmd, uint32_t timeout = 3000) {
    while (modem.available()) modem.read();
    gatewayLog("AT TX", "%s", cmd.c_str());
    modem.print(cmd); modem.print('\r');
    return readReply(timeout);
}
void updateHealth(bool ready, const String &status, int rssi = 99) {
    bool changed;
    {
        Lock guard;
        changed = modemReady != ready || modemStatus != status || signalRssi != rssi;
        if (ready && !modemReady) cloudWorkWanted = true;
        modemReady = ready; modemStatus = status; signalRssi = rssi;
    }
    if (changed) {
        gatewayLog("MODEM", "ready=%s state=%s CSQ=%d", ready ? "true" : "false", status.c_str(), rssi);
        if (status == "no_modem_response") gatewayLog("MODEM", "Check modem power, common GND, crossed TX/RX, UART voltage and configured baud.");
        if (status == "sim_missing_or_pin_locked") gatewayLog("MODEM", "Check SIM insertion/PIN; inspect +CPIN response above.");
        if (status == "waiting_for_network") gatewayLog("MODEM", "Not registered yet; inspect +CEREG/+CREG, antenna and SIM/carrier service.");
    }
}
bool registered(const String &commandName, const char *prefix) {
    AtReply reply = command(commandName);
    int start = reply.text.indexOf(prefix);
    if (!reply.ok || start < 0) return false;
    int comma = reply.text.indexOf(',', start);
    if (comma < 0) return false;
    int state = reply.text.substring(comma + 1).toInt();
    gatewayLog("MODEM", "%s registration=%d (1=home, 5=roaming, 2=searching, 3=denied)", prefix, state);
    return state == 1 || state == 5;
}
bool prepareModem() {
    if (!command("AT").ok) { updateHealth(false, "no_modem_response"); return false; }
    if (!command("ATE0").ok || !command("AT+CMEE=2").ok ||
        !command("AT+IFC=0,0").ok) { updateHealth(false, "modem_setup_failed"); return false; }
    auto sim = command("AT+CPIN?");
    if (!sim.ok || sim.text.indexOf("+CPIN: READY") < 0) {
        updateHealth(false, "sim_missing_or_pin_locked"); return false;
    }
    // Some networks use EPS registration, others circuit-switched registration.
    if (!registered("AT+CEREG?", "+CEREG:") && !registered("AT+CREG?", "+CREG:")) {
        updateHealth(false, "waiting_for_network"); return false;
    }
    if (!command("AT+CMGF=0").ok) { updateHealth(false, "pdu_mode_failed"); return false; }
    auto csq = command("AT+CSQ");
    int at = csq.text.indexOf("+CSQ:");
    if (!csq.ok || at < 0) { updateHealth(false, "signal_check_failed"); return false; }
    int rssi = csq.text.substring(at + 5).toInt();
    if (rssi < 0 || (rssi > 31 && rssi != 99)) { updateHealth(false, "signal_check_failed"); return false; }
    updateHealth(true, "ready", rssi); return true;
}
Job submitSms(Job snapshot) {
    gatewayLog("SMS", "Job %s: starting modem preflight; message/number hidden", snapshot.id.c_str());
    State outcome = State::Failed;
    String error;
    int reference = -1;
    if (submissionUncertain) error = "Modem quarantined after ambiguous send; inspect previous unknown job and reboot";
    else if (!prepareModem()) error = "Modem or network unavailable before submission";
    else {
        std::string parts[sms::MAX_SMS_SEGMENTS], why;
        size_t partCount = 0;
        bool gsm7 = false;
        if (!sms::encodeText(std::string(snapshot.message.c_str(), snapshot.message.length()), parts, partCount, gsm7, why)) {
            error = String(why.c_str());
        } else {
            const uint8_t concatReference = static_cast<uint8_t>(esp_random());
            bool anyPartSubmitted = false;
            gatewayLog("SMS", "Encoding=%s segments=%u", gsm7 ? "GSM-7" : "UCS-2", static_cast<unsigned>(partCount));
            for (size_t i = 0; i < partCount; ++i) {
                std::string pdu = sms::makePdu(snapshot.phone.c_str(), parts[i], gsm7, partCount > 1,
                                               concatReference, static_cast<uint8_t>(i + 1), static_cast<uint8_t>(partCount));
                while (modem.available()) modem.read();
                gatewayLog("AT TX", "AT+CMGS segment=%u/%u", static_cast<unsigned>(i + 1), static_cast<unsigned>(partCount));
                modem.print(String("AT+CMGS=") + static_cast<unsigned int>(pdu.size() / 2 - 1) + "\r");
                auto prompt = readReply(10000, true);
                if (!prompt.prompt) {
                    gatewayLog("SMS", "No input prompt; sending ESC to exit SMS input mode");
                    modem.write(0x1B); readReply(3000);
                    error = anyPartSubmitted ? "Only part of the multipart SMS was submitted" : "Modem did not accept SMS input";
                    if (anyPartSubmitted) outcome = State::Unknown;
                    updateHealth(false, "sms_prompt_failed");
                    break;
                }
                gatewayLog("SMS", "Sending segment %u/%u (PDU %u bytes; hidden) + Ctrl-Z", static_cast<unsigned>(i + 1), static_cast<unsigned>(partCount), static_cast<unsigned>(pdu.size() / 2));
                modem.print(pdu.c_str()); modem.write(0x1A);
                auto reply = readReply(120000);
                reference = reply.reference;
                if (reference >= 0) {
                    // +CMGS confirms this segment even if the trailing OK was lost.
                    anyPartSubmitted = true;
                    outcome = i + 1 == partCount ? State::Submitted : State::Failed;
                    continue;
                }
                if (reply.timedOut) {
                    outcome = State::Unknown;
                    error = "Segment submission timed out; SMS may be incomplete. Do not blindly retry";
                    submissionUncertain = true;
                    updateHealth(false, "submission_uncertain_reboot_required");
                } else if (anyPartSubmitted) {
                    outcome = State::Unknown;
                    error = "Only part of the multipart SMS was submitted";
                } else {
                    error = reply.text.substring(0, 400);
                    if (!error.length()) error = "SMS rejected by modem";
                }
                break;
            }
        }
    }
    gatewayLog("SMS", "Job %s: result=%s modem_reference=%d", snapshot.id.c_str(), stateName(outcome), reference);
    if (error.length()) gatewayLog("SMS", "Failure detail recorded; inspect preceding AT/health logs and backend job error");
    snapshot.state = outcome; snapshot.error = error; snapshot.reference = reference;
    return snapshot;
}
#include "cloud_transport.h"

void modemTask(void *) {
    if (CLOUD_ENABLED) {
        cloudStorageReady = cloudPrefs.begin("sms-relay", false);
        gatewayLog("NVS", "Recovery storage %s", cloudStorageReady ? "available" : "FAILED; remote sending disabled");
        if (cloudStorageReady) {
            String stored = cloudPrefs.getString("active", "");
            if (stored.length()) {
                JsonDocument recovery;
                bool invalid = deserializeJson(recovery, stored) != DeserializationError::Ok;
                String phase = recovery["phase"] | "";
                gatewayLog("NVS", "Saved job found; valid_json=%s phase=%s", invalid ? "false" : "true", phase.c_str());
                if (invalid || phase == "armed" || (phase != "claim" && phase != "done")) {
                    submissionUncertain = true;
                    updateHealth(false, "submission_uncertain_reboot_required");
                    gatewayLog("NVS", "Quarantined an incomplete send; will not resend automatically");
                }
            }
        }
    }
    if (MODEM_POWER_ENABLE_PIN >= 0) {
        pinMode(MODEM_POWER_ENABLE_PIN, OUTPUT);
        digitalWrite(MODEM_POWER_ENABLE_PIN, MODEM_POWER_ENABLE_LEVEL);
    }
    gatewayLog("MODEM", "UART1 baud=%lu ESP_RX=GPIO%d ESP_TX=GPIO%d", MODEM_BAUD, MODEM_RX_PIN, MODEM_TX_PIN);
    modem.setRxBufferSize(2048);
    modem.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
    vTaskDelay(pdMS_TO_TICKS(1000));
    if (!command("AT").ok && MODEM_PWRKEY_PIN >= 0) {
        gatewayLog("MODEM", "No initial AT response; pulsing PWRKEY");
        digitalWrite(MODEM_PWRKEY_PIN, !MODEM_PWRKEY_ACTIVE_LEVEL);
        pinMode(MODEM_PWRKEY_PIN, OUTPUT);
        digitalWrite(MODEM_PWRKEY_PIN, MODEM_PWRKEY_ACTIVE_LEVEL);
        vTaskDelay(pdMS_TO_TICKS(MODEM_PWRKEY_PULSE_MS));
        digitalWrite(MODEM_PWRKEY_PIN, !MODEM_PWRKEY_ACTIVE_LEVEL);
    }
    gatewayLog("MODEM", "Waiting %lu ms for modem startup", MODEM_BOOT_MS);
    vTaskDelay(pdMS_TO_TICKS(MODEM_BOOT_MS));

    uint32_t checked = 0, cloudChecked = 0;
    bool retryCloud = false, first = true;
    for (;;) {
        if (!submissionUncertain && (first || millis() - checked >= 15000)) {
            prepareModem();
            checked = millis();
            first = false;
        }
        if (CLOUD_ENABLED) {
            bool wanted;
            { Lock guard; wanted = cloudWorkWanted; }
            if ((wanted || retryCloud) && (!retryCloud || millis() - cloudChecked >= max(MIN_SMS_INTERVAL_MS, 1000UL))) {
                { Lock guard; cloudWorkWanted = false; }
                retryCloud = processCloudWork();
                cloudChecked = millis();
            }
        }
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}
void haltGateway(const char *reason) {
    for (;;) {
        gatewayLog("FATAL", "%s", reason);
        gatewayLogFlush();
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
}
void setup() {
    Serial.begin(115200);
    gatewayLogBegin();
    gatewayLog("BOOT", "Backend SMS gateway starting; reset_reason=%d free_heap=%u", static_cast<int>(esp_reset_reason()), static_cast<unsigned>(ESP.getFreeHeap()));
    gatewayLog("BOOT", "Mode=hosted WebSocket; diagnostic logs hide keys and message contents");
    if (CLOUD_ENABLED && (!strlen(CLOUD_HOST) || String(CLOUD_HOST).indexOf('/') >= 0 ||
        strlen(CLOUD_DEVICE_KEY) < 32 || String(CLOUD_DEVICE_KEY).startsWith("REPLACE_") ||
        String(CLOUD_ROOT_CA).indexOf("-----BEGIN CERTIFICATE-----") < 0)) {
        haltGateway("Configure CLOUD_HOST, CLOUD_DEVICE_KEY and CLOUD_ROOT_CA in gateway_config.h");
    }
    stateMutex = xSemaphoreCreateMutex();
    if (!stateMutex) haltGateway("State mutex allocation failed");
    if (CLOUD_ENABLED) {
        cloudRequests = xQueueCreate(1, sizeof(CloudRequest));
        cloudReplies = xQueueCreate(2, sizeof(CloudReply));
        if (!cloudRequests || !cloudReplies ||
            // TLS certificate parsing and handshake need a large independent task stack.
            xTaskCreate(websocketTask, "websocket", 49152, nullptr, 1, &websocketTaskHandle) != pdPASS) {
            haltGateway("WebSocket task or queue allocation failed");
        }
    }
    if (xTaskCreate(modemTask, "modem", 16384, nullptr, 1, &modemTaskHandle) != pdPASS)
        haltGateway("Modem task allocation failed");

    WiFi.mode(WIFI_STA);
    WiFi.setHostname(HOSTNAME);
    WiFi.setAutoReconnect(true);
    gatewayLog("WIFI", "Connecting to configured access point");
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    if (CLOUD_ENABLED) configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
}
void loop() {
    static uint32_t lastReconnect = 0, lastSummary = 0;
    static int previousWifi = -1;
    int wifiState = static_cast<int>(WiFi.status());
    if (wifiState != previousWifi) {
        gatewayLog("WIFI", "State=%d (3=connected, 1=SSID unavailable, 4=connect failed, 6=disconnected)", wifiState);
        previousWifi = wifiState;
        if (wifiState == WL_CONNECTED)
            gatewayLog("WIFI", "Connected; IP=%s RSSI=%d dBm", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    }
    if (millis() - lastSummary >= 10000) {
        bool ready, connected;
        String status;
        int rssi;
        { Lock guard; ready = modemReady; connected = cloudConnected; status = modemStatus; rssi = signalRssi; }
        UBaseType_t wsStack = websocketTaskHandle ? uxTaskGetStackHighWaterMark(websocketTaskHandle) : 0;
        UBaseType_t modemStack = modemTaskHandle ? uxTaskGetStackHighWaterMark(modemTaskHandle) : 0;
        gatewayLog("STATUS", "WiFi=%d socket=%s modem_ready=%s modem=%s CSQ=%d free_heap=%u ws_stack_hwm=%u modem_stack_hwm=%u", wifiState, connected ? "up" : "down", ready ? "true" : "false", status.c_str(), rssi, static_cast<unsigned>(ESP.getFreeHeap()), static_cast<unsigned>(wsStack), static_cast<unsigned>(modemStack));
        lastSummary = millis();
    }
    if (wifiState != WL_CONNECTED && millis() - lastReconnect >= 30000) {
        gatewayLog("WIFI", "Retrying access point connection");
        WiFi.reconnect();
        lastReconnect = millis();
    }
    gatewayLogFlush();
    vTaskDelay(pdMS_TO_TICKS(20));
}
