#include "display.h"
#include "tracker_config.h"
#include "provision.h"
#include "pairing_crypto.h"
#include "bsp/esp_mosaico.h"
#include "esp_log.h"
#include <stdatomic.h>
#include <string.h>
#ifdef BANSAYO_MOSAICO_VIBE
#include "bsp/mosaico_boot_handoff.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#endif

static atomic_bool recalibrate;
static atomic_bool setup_requested;
#if CONFIG_BANSAYO_DISPLAY && CONFIG_BSP_DISPLAY_LVGL_ENABLE
static lv_obj_t *details;
static lv_obj_t *setup_button;
static lv_obj_t *calibrate_button;
#if LV_USE_QRCODE
static lv_obj_t *pairing_qr;
#endif
#ifdef BANSAYO_MOSAICO_VIBE
static atomic_bool display_refreshed;

static void on_first_refresh(lv_event_t *event)
{
    atomic_store(&display_refreshed, true);
    lv_display_remove_event_cb_with_user_data(lv_event_get_current_target(event),
                                              on_first_refresh, NULL);
}
#endif
static void on_setup(lv_event_t *event)
{
    (void)event;
    atomic_store(&setup_requested, true);
}
static void on_calibrate(lv_event_t *event)
{
    (void)event;
    atomic_store(&recalibrate, true);
}
#endif

bool tracker_display_init(void)
{
#if CONFIG_BANSAYO_DISPLAY && CONFIG_BSP_DISPLAY_LVGL_ENABLE
#ifdef BANSAYO_MOSAICO_VIBE
    // Start the CO5300 from its reset state when taking over the retained splash.
    mosaico_boot_handoff_clear();
    bsp_display_config_t config = BSP_DISPLAY_DEFAULT_CONFIG();
    config.tear_avoid_mode = ESP_LV_ADAPTER_TEAR_AVOID_MODE_NONE;
    // The Mosaico BSP configures SPI DMA for eight rows of RGB565 per transfer.
    config.buffer_height = 8;
    lv_display_t *display = bsp_display_start_with_config(&config);
#else
    lv_display_t *display = bsp_display_start();
#endif
    if (!display) {
        ESP_LOGW("tracker_ui", "Display initialization failed");
        return false;
    }
    if (!bsp_display_lock(1000)) {
        ESP_LOGW("tracker_ui", "Display lock timed out");
        return false;
    }
    lv_obj_t *screen = lv_display_get_screen_active(display);
    lv_obj_set_style_bg_color(screen, lv_color_hex(0x14202C), 0);
    lv_obj_t *title = lv_label_create(screen);
    lv_label_set_text(title, "BANSAYO | Mosaico");
    lv_obj_set_style_text_color(title, lv_color_white(), 0);
    lv_obj_align(title, LV_ALIGN_TOP_MID, 0, 28);
    details = lv_label_create(screen);
    lv_obj_set_width(details, 440);
    lv_obj_set_style_text_color(details, lv_color_hex(0xDCE9F4), 0);
    lv_obj_align(details, LV_ALIGN_TOP_LEFT, 20, 80);
    lv_obj_t *button = lv_button_create(screen);
    calibrate_button = button;
    lv_obj_set_size(button, 205, 52);
    lv_obj_align(button, LV_ALIGN_BOTTOM_LEFT, 12, -12);
    lv_obj_t *label = lv_label_create(button);
    lv_label_set_text(label, "Recalibrate");
    lv_obj_center(label);
    lv_obj_add_event_cb(button, on_calibrate, LV_EVENT_CLICKED, NULL);
    setup_button = lv_button_create(screen);
    lv_obj_set_size(setup_button, 205, 52);
    lv_obj_align(setup_button, LV_ALIGN_BOTTOM_RIGHT, -12, -12);
    lv_obj_t *setup_label = lv_label_create(setup_button);
    lv_label_set_text(setup_label, "Wi-Fi setup");
    lv_obj_center(setup_label);
    lv_obj_add_event_cb(setup_button, on_setup, LV_EVENT_CLICKED, NULL);
#ifdef BANSAYO_MOSAICO_VIBE
    lv_display_add_event_cb(display, on_first_refresh, LV_EVENT_REFR_READY, NULL);
#endif
    bsp_display_unlock();
#ifdef BANSAYO_MOSAICO_VIBE
    for (unsigned waited_ms = 0; waited_ms < 1000 && !atomic_load(&display_refreshed); waited_ms += 20) {
        vTaskDelay(pdMS_TO_TICKS(20));
    }
    if (!atomic_load(&display_refreshed)) {
        ESP_LOGW("tracker_ui", "Display did not finish its first refresh");
        return false;
    }
#endif
    return true;
#else
    return false;
#endif
}

bool tracker_display_recalibrate(void)
{
    return atomic_exchange(&recalibrate, false);
}

void tracker_display_update(const char *status, const bimu_sample_t *s,
                            unsigned rate, uint32_t sent, uint32_t dropped)
{
#if CONFIG_BANSAYO_DISPLAY && CONFIG_BSP_DISPLAY_LVGL_ENABLE
    if (!details || !bsp_display_lock(0)) return;
    static char target[16];
    static uint16_t port;
    static bool loaded;
    if (!loaded) {
        tracker_wifi_settings_t settings = {0};
        if (tracker_settings_load(&settings)) {
            memcpy(target, settings.target, sizeof(target));
            port = settings.port;
        }
        pairing_wipe(&settings, sizeof(settings));
        loaded = true;
    }
    lv_label_set_text_fmt(details,
        "%s\n\nTarget: %s:%d\nIMU: %u Hz   RSSI: %d dBm\nBattery: %s%u%%\n"
        "UDP sent: %lu   failed: %lu\n\nQ: %.3f %.3f %.3f %.3f\n"
        "Gyro: %.2f %.2f %.2f rad/s\nAccel: %.2f %.2f %.2f m/s2",
        status, target, (int)port,
        rate, (int)s->rssi_dbm, s->battery_valid ? "" : "unknown / ",
        (unsigned)s->battery_pct, (unsigned long)sent, (unsigned long)dropped,
        s->q[0], s->q[1], s->q[2], s->q[3],
        s->gyro[0], s->gyro[1], s->gyro[2], s->accel[0], s->accel[1], s->accel[2]);
    bsp_display_unlock();
#else
    (void)status; (void)s; (void)rate; (void)sent; (void)dropped;
#endif
}

bool tracker_display_setup_requested(void)
{
    return atomic_exchange(&setup_requested, false);
}

void tracker_display_setup(const char *ssid, const char *password)
{
#if CONFIG_BANSAYO_DISPLAY && CONFIG_BSP_DISPLAY_LVGL_ENABLE
    if (!details || !bsp_display_lock(1000)) return;
    lv_obj_add_flag(setup_button, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(calibrate_button, LV_OBJ_FLAG_HIDDEN);
    lv_obj_set_width(details, 440);
#if LV_USE_QRCODE
    if (pairing_qr) { lv_obj_delete(pairing_qr); pairing_qr = NULL; }
#endif
    lv_label_set_text_fmt(details, "%s\n%s", ssid, password);
    bsp_display_unlock();
#else
    (void)ssid; (void)password;
#endif
}

void tracker_display_pairing(const char *ssid, const char *password, const char *uri)
{
#if CONFIG_BANSAYO_DISPLAY && CONFIG_BSP_DISPLAY_LVGL_ENABLE
    if (!details || !bsp_display_lock(1000)) return;
    lv_obj_add_flag(setup_button, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(calibrate_button, LV_OBJ_FLAG_HIDDEN);
#if LV_USE_QRCODE
    if (pairing_qr) lv_obj_delete(pairing_qr);
    pairing_qr = lv_obj_create(lv_obj_get_screen(details));
    lv_obj_remove_style_all(pairing_qr);
    lv_obj_remove_flag(pairing_qr, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_size(pairing_qr, 336, 336);
    lv_obj_set_style_bg_color(pairing_qr, lv_color_white(), 0);
    lv_obj_set_style_bg_opa(pairing_qr, LV_OPA_COVER, 0);
    lv_obj_align(pairing_qr, LV_ALIGN_BOTTOM_MID, 0, -16);

    lv_obj_t *qr = lv_qrcode_create(pairing_qr);
    lv_qrcode_set_size(qr, 280);
    lv_qrcode_set_dark_color(qr, lv_color_black());
    lv_qrcode_set_light_color(qr, lv_color_white());
    lv_obj_center(qr);
    if (lv_qrcode_update(qr, uri, strlen(uri)) == LV_RESULT_OK) {
        lv_obj_align(details, LV_ALIGN_TOP_LEFT, 20, 60);
        lv_label_set_text_fmt(details, "Scan in Sensor Lab\nWi-Fi: %s  Password: %s\nExpires in 5 min.", ssid, password);
        bsp_display_unlock();
        return;
    }
    lv_obj_delete(pairing_qr);
    pairing_qr = NULL;
#endif
    lv_label_set_text_fmt(details, "Join Wi-Fi: %s\nPassword: %s\nEnter code in Bansayo:\n%s\nExpires in 5 min.", ssid, password, uri);
    bsp_display_unlock();
#else
    (void)ssid; (void)password; (void)uri;
#endif
}
