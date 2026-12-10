#pragma once
#include <stdint.h>

// Timestamped USB/UART Serial Monitor diagnostics are enabled by default.
// To disable, uncomment: #define GATEWAY_LOG_ENABLED 0

// Copy to gateway_config.h. These are EXAMPLE pins, not a board-specific pinout.
constexpr char WIFI_SSID[] = "YOUR_WIFI_NAME";
constexpr char WIFI_PASSWORD[] = "YOUR_WIFI_PASSWORD";
constexpr char HOSTNAME[] = "sms-gateway";
constexpr int MODEM_RX_PIN = 36; // ESP RX <- modem TX (check logic voltage)
constexpr int MODEM_TX_PIN = 37; // ESP TX -> modem RX (check logic voltage)
constexpr unsigned long MODEM_BAUD = 115200;
// -1 means manually power the modem / board handles power.
constexpr int MODEM_POWER_ENABLE_PIN = -1;
constexpr int MODEM_POWER_ENABLE_LEVEL = 1;
constexpr int MODEM_PWRKEY_PIN = -1;
// For a breakout with a power-key transistor these levels may be inverted.
constexpr int MODEM_PWRKEY_ACTIVE_LEVEL = 0;
constexpr unsigned long MODEM_PWRKEY_PULSE_MS = 1000;
constexpr unsigned long MODEM_BOOT_MS = 10000;
constexpr unsigned long MIN_SMS_INTERVAL_MS = 5000;
// Hosted backend transport. The ESP32 still needs Wi-Fi Internet access.
constexpr bool CLOUD_ENABLED = true;
// Host only, without wss:// or a trailing slash. TLS is always enabled.
constexpr char CLOUD_HOST[] = "gateway.your-domain.com";
constexpr uint16_t CLOUD_PORT = 443;
constexpr char CLOUD_WS_PATH[] = "/device/ws";
// Device key used only by the ESP32 WebSocket connection.
constexpr char CLOUD_DEVICE_KEY[] = "REPLACE_WITH_ANOTHER_RANDOM_SECRET_AT_LEAST_32_CHARACTERS";
constexpr unsigned long CLOUD_RECONNECT_MS = 5000;
// PEM root CA which validates your deployed relay's HTTPS certificate chain.
// Supply the correct CA for your hostname; never replace validation with setInsecure().
constexpr char CLOUD_ROOT_CA[] = R"PEM(
)PEM";
