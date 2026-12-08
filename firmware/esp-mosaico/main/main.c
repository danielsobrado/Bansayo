#include "ahrs.h"
#include "display.h"
#include "imu.h"
#include "network.h"
#include "provision.h"
#include "pairing_crypto.h"
#include "esp_system.h"
#include "tracker_config.h"
#include "bsp/battery.h"
#include "esp_log.h"
#include "esp_heap_caps.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"
#include <string.h>
#ifdef BANSAYO_MOSAICO_VIBE
#include "esp_iris.h"
#include "iris_ota_support.h"
#endif

static const char *TAG = "bansayo";

typedef struct {
    unsigned count;
    float accel[3], gyro[3];
} calibration_t;

static bool calibrate(calibration_t *c, ahrs_t *filter, const bimu_sample_t *s)
{
    if (!ahrs_stationary(s->gyro, s->accel)) {
        memset(c, 0, sizeof(*c));
        return false;
    }
    ++c->count;
    for (unsigned i = 0; i < 3; ++i) {
        c->accel[i] += (s->accel[i] - c->accel[i])/c->count;
        c->gyro[i] += (s->gyro[i] - c->gyro[i])/c->count;
    }
    return c->count >= TRACKER_CALIBRATION_SAMPLES &&
        ahrs_init(filter, c->accel, c->gyro, TRACKER_AHRS_GAIN);
}

void app_main(void)
{
#ifdef BANSAYO_MOSAICO_VIBE
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_iris_boot_probe());
#endif
    ESP_ERROR_CHECK(nvs_flash_init());
#ifdef BANSAYO_MOSAICO_VIBE
    iris_ota_support_start();
    if (!tracker_display_init()) return;
    esp_err_t sensor_check = tracker_imu_init();
    if (sensor_check == ESP_OK) {
        float gyro[3], accel[3];
        vTaskDelay(pdMS_TO_TICKS(TRACKER_PERIOD_MS));
        sensor_check = tracker_imu_read(gyro, accel);
    }
    if (sensor_check != ESP_OK) {
        tracker_display_setup("BMI270 check failed", esp_err_to_name(sensor_check));
        ESP_LOGE(TAG, "BMI270 check failed: %s", esp_err_to_name(sensor_check));
        return;
    }
    ESP_LOGI(TAG, "First display refresh completed and BMI270 sample read");
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_iris_mark_healthy());
#else
    tracker_display_init();
#endif
    tracker_wifi_settings_t settings = {0};
    const bool needs_setup = tracker_settings_take_setup_request() || !tracker_settings_load(&settings);
    pairing_wipe(&settings, sizeof(settings));
    if (needs_setup) {
        const esp_err_t result = tracker_provision_run();
        if (result != ESP_OK) ESP_LOGE(TAG, "Setup failed: %s", esp_err_to_name(result));
        return;
    }
#ifndef BANSAYO_MOSAICO_VIBE
    ESP_ERROR_CHECK(tracker_imu_init());
#endif
    tracker_mag_init();
    const bool battery_ready = bsp_battery_init() == ESP_OK;
    if (!battery_ready) ESP_LOGW(TAG, "Battery gauge unavailable");
    bimu_sample_t sample = {.sensor = TRACKER_SENSOR_NUMBER, .q = {0,0,0,1},
                            .gyro_valid = true, .accel_valid = true};
    const esp_err_t net = tracker_network_init(sample.mac);
    if (net != ESP_OK) {
        ESP_LOGE(TAG, "Network setup failed (%s); check menuconfig", esp_err_to_name(net));
        tracker_display_update("Network configuration error", &sample, 0, 0, 0);
        return;
    }

    ahrs_t filter = {0};
    calibration_t calibration = {0};
    bool calibrated = false;
    uint32_t sent = 0, failed = 0;
    unsigned count = 0, actual_rate = 0, read_errors = 0;
    int64_t previous = 0, last_diag = esp_timer_get_time(), last_ui = 0;
    const TickType_t period_ticks = pdMS_TO_TICKS(TRACKER_PERIOD_MS) > 0 ?
        pdMS_TO_TICKS(TRACKER_PERIOD_MS) : 1;
    TickType_t wake = xTaskGetTickCount();
#ifdef CONFIG_BANSAYO_MAG_DIAGNOSTICS
    int64_t last_mag = 0;
    uint32_t mag_seq[2] = {0};
    unsigned mag_index = 0;
#endif
    for (;;) {
        vTaskDelayUntil(&wake, period_ticks);
        if (tracker_display_setup_requested()) {
            if (tracker_settings_request_setup() == ESP_OK) esp_restart();
            else ESP_LOGE(TAG, "Cannot enter Wi-Fi setup");
        }
        if (tracker_display_recalibrate()) {
            calibrated = false;
            memset(&calibration, 0, sizeof(calibration));
            ESP_LOGI(TAG, "Recalibration requested; hold still");
        }
        const esp_err_t read = tracker_imu_read(sample.gyro, sample.accel);
        const int64_t now = esp_timer_get_time();
        const float dt = (now - previous) / 1000000.0f;
        const char *status = "Keep still: calibrating";
        if (read != ESP_OK) {
            ++read_errors;
            if (!calibrated) memset(&calibration, 0, sizeof(calibration));
            status = "IMU read failed";
        } else {
            previous = now;
            ++count;
            ++sample.seq;
            sample.time_us = (uint32_t)now;
            if (!calibrated) {
                calibrated = calibrate(&calibration, &filter, &sample);
                if (calibrated) {
                    if (sample.reference_id == 0) {
                        sample.reference_id = ((uint64_t)esp_random() << 32) | esp_random();
                    } else {
                        ++sample.reference_id;
                    }
                    if (sample.reference_id == 0) sample.reference_id = 1;
                    ESP_LOGI(TAG, "New orientation reference; capture mounting again in Bansayo");
                }
            } else if (!ahrs_update(&filter, sample.gyro, sample.accel, dt)) {
                calibrated = false;
                memset(&calibration, 0, sizeof(calibration));
                ESP_LOGW(TAG, "IMU timing gap; recalibrating");
            }
            if (calibrated) {
                memcpy(sample.q, filter.q, sizeof(sample.q));
                status = "Wi-Fi disconnected";
                if (tracker_network_ready()) {
                    if (tracker_network_send(&sample)) {
                        ++sent;
                        status = "UDP streaming (unacknowledged)";
                    } else {
                        ++failed;
                        status = "UDP send failed";
                    }
                }
            }
        }
        if (now - last_diag >= TRACKER_DIAGNOSTICS_US) {
            actual_rate = (unsigned)(count * 1000000LL / (now-last_diag));
            count = 0;
            last_diag = now;
            sample.rssi_dbm = tracker_network_rssi();
            bsp_battery_status_t battery;
            sample.battery_valid = battery_ready &&
                bsp_battery_read(&battery) == ESP_OK && battery.state_of_charge <= 100;
            sample.battery_pct = sample.battery_valid ? battery.state_of_charge : 0;
            ESP_LOGI(TAG, "%s rate=%u sent=%lu failed=%lu imu_errors=%u rssi=%d",
                status, actual_rate, (unsigned long)sent, (unsigned long)failed,
                read_errors, (int)sample.rssi_dbm);
            ESP_LOGI(TAG, "resource uptime_us=%lld heap_free_bytes=%u heap_min_bytes=%u heap_largest_bytes=%u task_stack_min_bytes=%u",
                (long long)now, (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT),
                (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT),
                (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT),
                (unsigned)uxTaskGetStackHighWaterMark(NULL));
        }
#ifdef CONFIG_BANSAYO_MAG_DIAGNOSTICS
        if (calibrated && now - last_mag >= TRACKER_MAG_INTERVAL_US) {
            last_mag = now;
            int16_t values[3];
            const unsigned index = mag_index;
            mag_index = (mag_index + 1) % 2;
            if (tracker_mag_read(index, values)) {
                const uint32_t sample_time = (uint32_t)esp_timer_get_time();
                ++mag_seq[index];
                (void)tracker_network_mag(sample.mac, index, mag_seq[index], sample_time, values, sample.reference_id);
            }
        }
#endif
        if (now-last_ui >= TRACKER_DISPLAY_US) {
            last_ui = now;
            tracker_display_update(status, &sample, actual_rate, sent, failed);
        }
        /* Do not emit catch-up bursts after slow peripheral work. */
        const TickType_t current = xTaskGetTickCount();
        if ((TickType_t)(current - wake) >= period_ticks)
            wake = current;
    }
}
