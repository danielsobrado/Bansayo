#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"

typedef struct {
    char ssid[33];
    char password[64];
    char target[16];
    uint16_t port;
    uint8_t telemetry_key[32];
} tracker_wifi_settings_t;

bool tracker_settings_load(tracker_wifi_settings_t *out);
esp_err_t tracker_settings_request_setup(void);
bool tracker_settings_take_setup_request(void);
esp_err_t tracker_provision_run(void);
