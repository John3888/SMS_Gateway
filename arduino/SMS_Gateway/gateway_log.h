#pragma once
#include <Arduino.h>
#include <stdarg.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

// Disable with a build flag if needed; existing gateway_config.h remains compatible.
#ifndef GATEWAY_LOG_ENABLED
#define GATEWAY_LOG_ENABLED 1
#endif

SemaphoreHandle_t gatewayLogMutex = nullptr;
constexpr size_t GATEWAY_LOG_LINES = 80;
constexpr size_t GATEWAY_LOG_LINE_BYTES = 320;
char gatewayLogLines[GATEWAY_LOG_LINES][GATEWAY_LOG_LINE_BYTES] = {};
size_t gatewayLogNext = 0;
size_t gatewayLogCount = 0;
size_t gatewayLogSerialNext = 0;
bool gatewayLogSerialStarted = false;
void gatewayLogBegin() {
    if (GATEWAY_LOG_ENABLED) gatewayLogMutex = xSemaphoreCreateMutex();
}
void gatewayLog(const char *component, const char *format, ...) {
    if (!GATEWAY_LOG_ENABLED || !gatewayLogMutex) return;
    char message[288];
    va_list args;
    va_start(args, format);
    vsnprintf(message, sizeof(message), format, args);
    va_end(args);
    if (xSemaphoreTake(gatewayLogMutex, pdMS_TO_TICKS(20)) != pdTRUE) return;
    char *line = gatewayLogLines[gatewayLogNext];
    snprintf(line, GATEWAY_LOG_LINE_BYTES, "[%10lu ms] [%-6s] %s", static_cast<unsigned long>(millis()), component, message);
    gatewayLogNext = (gatewayLogNext + 1) % GATEWAY_LOG_LINES;
    if (gatewayLogCount < GATEWAY_LOG_LINES) ++gatewayLogCount;
    xSemaphoreGive(gatewayLogMutex);
}
// Buffer boot diagnostics until a serial monitor opens, then stream recent and new lines.
void gatewayLogFlush() {
    if (!GATEWAY_LOG_ENABLED || !gatewayLogMutex || !Serial) return;
    if (xSemaphoreTake(gatewayLogMutex, 0) != pdTRUE) return;
    if (!gatewayLogSerialStarted) {
        gatewayLogSerialNext = (gatewayLogNext + GATEWAY_LOG_LINES - gatewayLogCount) % GATEWAY_LOG_LINES;
        gatewayLogSerialStarted = true;
    }
    for (size_t sent = 0; sent < 6 && gatewayLogSerialNext != gatewayLogNext; ++sent) {
        Serial.println(gatewayLogLines[gatewayLogSerialNext]);
        gatewayLogSerialNext = (gatewayLogSerialNext + 1) % GATEWAY_LOG_LINES;
    }
    xSemaphoreGive(gatewayLogMutex);
}

// Modem echo can contain the SMS PDU (phone/message). Only log diagnostic lines.
void gatewayLogModemLine(const String &line) {
    if (line == "OK" || line == "ERROR" || line.startsWith("+CMS ERROR:") ||
        line.startsWith("+CME ERROR:") || line.startsWith("+CPIN:") ||
        line.startsWith("+CREG:") || line.startsWith("+CEREG:") ||
        line.startsWith("+CSQ:") || line.startsWith("+CMGS:"))
        gatewayLog("AT RX", "%s", line.c_str());
    else gatewayLog("AT RX", "Other modem line (%u bytes; contents hidden)", static_cast<unsigned>(line.length()));
}
