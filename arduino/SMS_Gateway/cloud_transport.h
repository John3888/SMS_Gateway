#pragma once
#include <ArduinoWebsockets.h>
#include <Preferences.h>
#include <time.h>

using namespace websockets;

// Only this task accesses the WebSocket. The modem task can block for an SMS
// without delaying heartbeats. Queues carry fixed-size POD buffers, never Strings.
struct CloudRequest { uint32_t id; char frame[1536]; };  
struct CloudReply { uint32_t id; int status; char body[2048]; };
QueueHandle_t cloudRequests = nullptr, cloudReplies = nullptr;
Preferences cloudPrefs;
bool cloudStorageReady = false;

void wakeCloud() { Lock guard; cloudWorkWanted = true; }
void websocketTask(void *) {
    gatewayLog("WS", "Task started; target=wss://%s:%u%s", CLOUD_HOST, static_cast<unsigned>(CLOUD_PORT), CLOUD_WS_PATH);
    WebsocketsClient socket;
    String auth = String("Bearer ") + CLOUD_DEVICE_KEY;
    socket.setCACert(CLOUD_ROOT_CA);
    socket.addHeader("Authorization", auth);
    socket.onEvent([&socket](WebsocketsClient &, WebsocketsEvent event, String) {
        if (event == WebsocketsEvent::ConnectionOpened) {
            gatewayLog("WS", "CONNECTED; authenticated device channel open");
            { Lock guard; cloudConnected = true; cloudWorkWanted = true; }
        } else if (event == WebsocketsEvent::ConnectionClosed) {
            gatewayLog("WS", "DISCONNECTED; retry configured every %lu ms; check host/port, TLS CA, DEVICE_KEY and proxy upgrade support", CLOUD_RECONNECT_MS);
            Lock guard; cloudConnected = false;
        } else if (event == WebsocketsEvent::GotPing) {
            gatewayLog("WS", "Ping received");
        } else if (event == WebsocketsEvent::GotPong) {
            gatewayLog("WS", "Pong received");
        }
    });
    socket.onMessage([&socket](WebsocketsClient &, WebsocketsMessage message) {
        if (!message.isText() || !message.isComplete() || message.length() > 2048) {
            gatewayLog("WS", "Unsupported, fragmented or oversized message; closing connection");
            socket.close();
            return;
        }
        String payload = message.data();
        JsonDocument frame;
        if (deserializeJson(frame, payload)) {
            gatewayLog("WS", "Invalid JSON received; closing connection");
            socket.close();
            return;
        }
        String kind = frame["type"] | "";
        if (kind == "available") {
            gatewayLog("WS RX", "Backend announced pending SMS work (type=available, %u bytes)", static_cast<unsigned>(message.length()));
            gatewayLog("QUEUE", "Inbound SMS request notification received; checking backend queue");
            wakeCloud();
        } else if (kind == "reply" && frame["request_id"].is<uint32_t>() && frame["status"].is<int>()) {
            CloudReply reply{};
            reply.id = frame["request_id"].as<uint32_t>();
            reply.status = frame["status"].as<int>();
            gatewayLog("WS RX", "Reply request=%lu status=%d", static_cast<unsigned long>(reply.id), reply.status);
            if (measureJson(frame["body"]) >= sizeof(reply.body)) { socket.close(); return; }
            serializeJson(frame["body"], reply.body, sizeof(reply.body));
            if (xQueueSend(cloudReplies, &reply, 0) != pdTRUE) gatewayLog("WS", "Reply queue full; worker will recover/retry");
        } else {
            gatewayLog("WS RX", "Unhandled backend message type=%s (%u bytes)", kind.length() ? kind.c_str() : "missing", static_cast<unsigned>(message.length()));
        }
    });
    uint32_t lastWaitLog = 0;
    bool firstWait = true;
    while (WiFi.status() != WL_CONNECTED || time(nullptr) < 1700000000) {
        if (firstWait || millis() - lastWaitLog >= 10000) {
            gatewayLog("WS", WiFi.status() != WL_CONNECTED ? "Waiting for Wi-Fi before TLS connection" : "Waiting for NTP clock sync before TLS; check Internet/DNS and UDP 123");
            lastWaitLog = millis(); firstWait = false;
        }
        vTaskDelay(pdMS_TO_TICKS(100));
    }
    gatewayLog("WS", "Wi-Fi and clock ready; opening TLS WebSocket");
    uint32_t lastStatus = 0;
    uint32_t nextReconnect = 0;
    uint32_t lastPing = 0;
    bool lastReady = false;
    for (;;) {
        if (WiFi.status() == WL_CONNECTED) {
            bool connected = socket.available();
            if (!connected && static_cast<int32_t>(millis() - nextReconnect) >= 0) {
                gatewayLog("WS", "TLS/WebSocket attempt; task_stack_hwm=%u free_heap=%u", static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)), static_cast<unsigned>(ESP.getFreeHeap()));
                String url = String("wss://") + CLOUD_HOST + ":" + String(CLOUD_PORT) + CLOUD_WS_PATH;
                if (!socket.connect(url)) {
                    gatewayLog("WS", "Connect failed; retry in %lu ms", CLOUD_RECONNECT_MS);
                    nextReconnect = millis() + CLOUD_RECONNECT_MS;
                } else {
                    connected = true;
                    lastPing = millis();
                }
            }
            if (connected) {
                socket.poll();
                if (socket.available() && millis() - lastPing >= 20000) {
                    if (!socket.ping()) gatewayLog("WS", "Ping write failed");
                    lastPing = millis();
                }
                CloudRequest request;
                if (xQueueReceive(cloudRequests, &request, 0) == pdTRUE && socket.available())
                    { gatewayLog("WS TX", "Request=%lu (%u bytes; payload hidden)", static_cast<unsigned long>(request.id), static_cast<unsigned>(strlen(request.frame)));
                      if (!socket.send(request.frame)) gatewayLog("WS", "Request write failed; awaiting reconnect/recovery"); }
                bool ready;
                { Lock guard; ready = modemReady; }
                if (socket.available() && (millis() - lastStatus >= 30000 || lastReady != ready)) {
                    JsonDocument doc; doc["type"] = "status"; doc["ready"] = ready;
                    String data; serializeJson(doc, data); socket.send(data);
                    gatewayLog("WS TX", "Modem readiness=%s", ready ? "true" : "false");
                    lastStatus = millis(); lastReady = ready;
                }
            }
        }
        else {
            if (socket.available()) socket.close();
            Lock guard; cloudConnected = false;
        }
        vTaskDelay(pdMS_TO_TICKS(5));
    }
}

// Synchronous request/reply for the modem worker, over the independently serviced
// WebSocket. A timeout is retried with the same durable claim token.
int cloudRpc(const char *type, const JsonDocument &body, JsonDocument &response) {
    bool connected; { Lock guard; connected = cloudConnected; }
    if (!connected) { gatewayLog("RPC", "%s skipped: WebSocket disconnected", type); return -1; }
    static uint32_t sequence = 0;
    if (++sequence == 0) ++sequence;
    gatewayLog("RPC", "%s request=%lu", type, static_cast<unsigned long>(sequence));
    CloudReply reply;
    while (xQueueReceive(cloudReplies, &reply, 0) == pdTRUE) {}
    JsonDocument frame; frame["type"] = type; frame["request_id"] = sequence; frame["body"] = body;
    CloudRequest request{}; request.id = sequence;
    if (measureJson(frame) >= sizeof(request.frame)) return -1;
    serializeJson(frame, request.frame, sizeof(request.frame));
    if (xQueueSend(cloudRequests, &request, 0) != pdTRUE) { gatewayLog("RPC", "Outbound request queue full"); return -1; }
    uint32_t start = millis();
    while (millis() - start < 20000) {
        if (xQueueReceive(cloudReplies, &reply, pdMS_TO_TICKS(100)) == pdTRUE && reply.id == sequence) {
            if (deserializeJson(response, reply.body)) return -1;
            gatewayLog("RPC", "%s request=%lu completed status=%d", type, static_cast<unsigned long>(sequence), reply.status);
            return reply.status;
        }
        { Lock guard; if (!cloudConnected) return -1; }
    }
    gatewayLog("RPC", "%s request=%lu timed out after 20 seconds; existing claim token retained", type, static_cast<unsigned long>(sequence));
    return -1;
}
bool saveCloudRecord(const JsonDocument &record) {
    String raw; serializeJson(record, raw);
    bool saved = cloudPrefs.putString("active", raw) == raw.length();
    if (!saved) gatewayLog("NVS", "FAILED to persist recovery record; sending cannot proceed safely");
    return saved;
}
// true means retry recovery later; false means wait for a push/readiness event.
bool processCloudWork() {
    if (!cloudStorageReady) return false;
    { Lock guard; if (!cloudConnected) return false; }
    JsonDocument record;
    String stored = cloudPrefs.getString("active", "");
    if (stored.length()) {
        if (deserializeJson(record, stored) || !record["token"].is<String>() || !record["phase"].is<String>()) {
            gatewayLog("NVS", "Saved recovery record is invalid; inspect NVS before recovery"); return false;
        }
    } else {
        String token;
        for (int i = 0; i < 8; ++i) { char hex[9]; snprintf(hex, sizeof(hex), "%08lx", static_cast<unsigned long>(esp_random())); token += hex; }
        record["token"] = token; record["phase"] = "claim";
        if (!saveCloudRecord(record)) return true;
    }
    String phase = record["phase"].as<String>();
    if (phase == "claim") {
        bool ready; { Lock guard; ready = modemReady; }
        if (!ready || submissionUncertain) { gatewayLog("QUEUE", "Claim paused: modem_ready=%s quarantined=%s", ready ? "true" : "false", submissionUncertain ? "true" : "false"); return false; }
        JsonDocument request, response; request["token"] = record["token"];
        int status = cloudRpc("claim", request, response);
        if (status == 204) { gatewayLog("QUEUE", "No queued job available (204)"); return false; }
        if (status != 200) { gatewayLog("QUEUE", "Claim failed status=%d; retaining token for retry", status); return true; }
        String remoteState = response["status"] | "";
        if (remoteState == "submitted" || remoteState == "failed" || remoteState == "unknown") {
            cloudPrefs.remove("active"); return true; // Clear then seek the next queued job.
        }
        Job job; job.id = response["id"] | ""; job.phone = response["phone"] | ""; job.message = response["message"] | "";
        gatewayLog("SMS RX", "Inbound send request accepted: job=%s text_length=%u; phone and message hidden", job.id.c_str(), static_cast<unsigned>(job.message.length()));
        gatewayLog("QUEUE", "Claimed job %s; validating payload (contents hidden)", job.id.c_str());
        std::string parts[sms::MAX_SMS_SEGMENTS], why;
        size_t partCount = 0;
        bool gsm7 = false;
        auto reportValidationFailure = [&](const char *reason) {
            request["id"] = job.id;
            JsonDocument startResponse;
            if (cloudRpc("start", request, startResponse) != 200) return false;
            record["id"] = job.id; record["phase"] = "done"; record["status"] = "failed";
            record["error"] = reason; record["modem_reference"] = -1;
            return saveCloudRecord(record);
        };
        if (!validId(job.id)) { gatewayLog("QUEUE", "Claimed job has an invalid ID; cannot report its result"); return false; }
        if (!sms::validPhone(std::string(job.phone.c_str(), job.phone.length()))) {
            gatewayLog("QUEUE", "Backend job rejected by device validation: invalid phone number");
            if (!reportValidationFailure("Device rejected job: invalid phone number")) return true;
            phase = "done";
        } else if (!sms::encodeText(std::string(job.message.c_str(), job.message.length()), parts, partCount, gsm7, why)) {
            gatewayLog("QUEUE", "Backend job rejected by device validation: %s", why.c_str());
            if (!reportValidationFailure(why.c_str())) return true;
            phase = "done";
        }
        if (phase != "done") {
            request["id"] = job.id;
            JsonDocument startResponse;
            if (cloudRpc("start", request, startResponse) != 200) return true;
            record["id"] = job.id; record["phase"] = "armed";
            if (!saveCloudRecord(record)) return true;
            gatewayLog("QUEUE", "Job %s start acknowledged and recovery record armed", job.id.c_str());
            Job result = submitSms(job);
            record["phase"] = "done"; record["status"] = stateName(result.state);
            record["error"] = result.error; record["modem_reference"] = result.reference;
            if (!saveCloudRecord(record)) return true;
            phase = "done";
        }
    }
    if (phase == "armed" || phase == "done") {
        JsonDocument result, response; result["token"] = record["token"]; result["id"] = record["id"];
        if (phase == "armed") {
            submissionUncertain = true; updateHealth(false, "submission_uncertain_reboot_required");
            result["status"] = "unknown";
            result["error"] = "Device restarted or storage failed during submission; SMS may have been sent";
        } else {
            result["status"] = record["status"]; result["error"] = record["error"];
            result["modem_reference"] = record["modem_reference"];
        }
        gatewayLog("QUEUE", "Reporting saved job result to backend");
        if (cloudRpc("result", result, response) == 200) {
            gatewayLog("QUEUE", "Result acknowledged; clearing recovery record");
            cloudPrefs.remove("active");
        } else gatewayLog("QUEUE", "Result not acknowledged; will retry reporting without resending SMS");
        return true; // Retry a lost acknowledgement, or collect the next job.
    }
    return false;
}
