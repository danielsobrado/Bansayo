#include "provision.h"
#include "display.h"
#include "tracker_config.h"
#include "esp_check.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_system.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lwip/inet.h"
#include "nvs.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>
#include <stdatomic.h>
#include <stddef.h>
#include "pairing_crypto.h"

static const char *TAG = "tracker_setup";
static const char *NS = "bansayo_wifi";
static atomic_bool saved;
static uint8_t pairing_key[PAIRING_KEY_BYTES];
enum { SENSOR_ID_CAPACITY = 22 };
static char station_id[SENSOR_ID_CAPACITY];
enum { SETUP_SECONDS = 300, FORM_MAX = 768 };

static bool valid(const tracker_wifi_settings_t *s)
{
    struct in_addr addr;
    const size_t ssid = strnlen(s->ssid, sizeof(s->ssid));
    const size_t pass = strnlen(s->password, sizeof(s->password));
    if (ssid == 0 || ssid >= sizeof(s->ssid) || pass < 8 || pass >= sizeof(s->password) ||
        strnlen(s->target, sizeof(s->target)) >= sizeof(s->target) ||
        inet_pton(AF_INET, s->target, &addr) != 1 || s->port == 0) return false;
    const uint32_t ip = ntohl(addr.s_addr);
    return ip != 0 && ip != UINT32_MAX && (ip >> 24) != 127 && (ip >> 28) < 14;
}

static bool has_telemetry_key(const tracker_wifi_settings_t *s)
{
    uint8_t nonzero = 0;
    for (size_t i = 0; i < sizeof(s->telemetry_key); ++i) nonzero |= s->telemetry_key[i];
    return nonzero != 0;
}

bool tracker_settings_load(tracker_wifi_settings_t *out)
{
    memset(out, 0, sizeof(*out));
    nvs_handle_t handle;
    const esp_err_t opened = nvs_open(NS, NVS_READONLY, &handle);
    if (opened == ESP_OK) {
        size_t size = sizeof(*out);
        const esp_err_t result = nvs_get_blob(handle, "settings", out, &size);
        nvs_close(handle);
        if (result == ESP_OK) {
            if (size == sizeof(*out) && valid(out) && has_telemetry_key(out)) return true;
#ifdef CONFIG_BANSAYO_ALLOW_LEGACY_UDP
            if (size == offsetof(tracker_wifi_settings_t, telemetry_key) && valid(out)) return true;
#endif
        }
        pairing_wipe(out, sizeof(*out));
        // A damaged or obsolete saved configuration must not activate compiled credentials.
        if (result != ESP_ERR_NVS_NOT_FOUND) return false;
    } else if (opened != ESP_ERR_NVS_NOT_FOUND) return false;
#ifndef CONFIG_BANSAYO_ALLOW_LEGACY_UDP
    return false;
#else
    if (strlen(CONFIG_BANSAYO_WIFI_SSID) >= sizeof(out->ssid) ||
        strlen(CONFIG_BANSAYO_WIFI_PASSWORD) >= sizeof(out->password) ||
        strlen(CONFIG_BANSAYO_SERVER_IP) >= sizeof(out->target)) return false;
    strcpy(out->ssid, CONFIG_BANSAYO_WIFI_SSID);
    strcpy(out->password, CONFIG_BANSAYO_WIFI_PASSWORD);
    strcpy(out->target, CONFIG_BANSAYO_SERVER_IP);
    out->port = CONFIG_BANSAYO_SERVER_PORT;
    return valid(out);
#endif
}

esp_err_t tracker_settings_request_setup(void)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS, NVS_READWRITE, &h);
    if (err != ESP_OK) return err;
    err = nvs_set_u8(h, "setup", 1);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err;
}

bool tracker_settings_take_setup_request(void)
{
    nvs_handle_t h;
    if (nvs_open(NS, NVS_READWRITE, &h) != ESP_OK) return false;
    uint8_t flag = 0;
    bool requested = nvs_get_u8(h, "setup", &flag) == ESP_OK && flag == 1;
    if (requested) {
        requested = nvs_erase_key(h, "setup") == ESP_OK && nvs_commit(h) == ESP_OK;
    }
    nvs_close(h);
    return requested;
}

static int hex(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static bool field(const char *body, const char *name, char *out, size_t cap)
{
    const size_t n = strlen(name);
    for (const char *p = body; *p;) {
        const char *end = strchr(p, '&');
        if (!end) end = p + strlen(p);
        if ((size_t)(end - p) > n && !memcmp(p, name, n) && p[n] == '=') {
            size_t i = 0;
            for (p += n + 1; p < end; ++p) {
                unsigned char c = (unsigned char)*p;
                if (c == '+') c = ' ';
                else if (c == '%') {
                    if (end - p < 3 || hex(p[1]) < 0 || hex(p[2]) < 0) return false;
                    c = (unsigned char)(16 * hex(p[1]) + hex(p[2]));
                    p += 2;
                }
                if (c < 32 || c == 127 || i + 1 >= cap) return false;
                out[i++] = (char)c;
            }
            out[i] = 0;
            return true;
        }
        p = *end ? end + 1 : end;
    }
    return false;
}

static esp_err_t page(httpd_req_t *req)
{
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    httpd_resp_set_hdr(req, "Content-Security-Policy", "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
    return httpd_resp_sendstr(req, "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
        "<title>Bansayo sensor setup</title><h1>Open Bansayo to pair</h1>"
        "<p>Scan the code on the sensor in Bansayo. Wi-Fi credentials are accepted only in encrypted setup requests.</p>");
}

static esp_err_t save(httpd_req_t *req)
{
    if (atomic_load(&saved) || req->content_len <= PAIRING_OVERHEAD || req->content_len >= FORM_MAX)
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid request");
    uint8_t encrypted[FORM_MAX];
    char body[FORM_MAX];
    size_t used = 0;
    while (used < req->content_len) {
        int n = httpd_req_recv(req, (char *)encrypted + used, req->content_len - used);
        if (n <= 0) return ESP_FAIL;
        used += (size_t)n;
    }
    size_t plain_size = 0;
    if (!pairing_decrypt(pairing_key, encrypted, used, (uint8_t *)body, sizeof(body) - 1, &plain_size))
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid encrypted setup request");
    if (memchr(body, 0, plain_size)) {
        pairing_wipe(body, sizeof(body));
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid setup fields");
    }
    body[plain_size] = 0;
    tracker_wifi_settings_t s = {0};
    char port[6], requested_id[SENSOR_ID_CAPACITY];
    char secret[65] = {0};
    const bool fields_ok = field(body, "ssid", s.ssid, sizeof(s.ssid)) &&
        field(body, "password", s.password, sizeof(s.password)) &&
        field(body, "target", s.target, sizeof(s.target)) &&
        field(body, "port", port, sizeof(port)) &&
        field(body, "sensor_id", requested_id, sizeof(requested_id)) &&
        strcmp(requested_id, station_id) == 0 &&
        field(body, "telemetry_key", secret, sizeof(secret)) && strlen(secret) == 64;
    bool key_ok = fields_ok;
    for (size_t i = 0; key_ok && i < sizeof(s.telemetry_key); ++i) {
        const int hi = hex(secret[2*i]), lo = hex(secret[2*i+1]);
        if (hi < 0 || lo < 0) key_ok = false;
        else s.telemetry_key[i] = (uint8_t)(16*hi + lo);
    }
    pairing_wipe(secret, sizeof(secret));
    pairing_wipe(body, sizeof(body));
    if (!fields_ok || !key_ok || !has_telemetry_key(&s)) {
        pairing_wipe(&s, sizeof(s));
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Missing or invalid fields");
    }
    for (const char *p = port; *p; ++p)
        if (!isdigit((unsigned char)*p)) {
            pairing_wipe(&s, sizeof(s));
            return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid port");
        }
    const unsigned long number = strtoul(port, NULL, 10);
    if (!number || number > 65535) {
        pairing_wipe(&s, sizeof(s));
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid port");
    }
    s.port = (uint16_t)number;
    if (!valid(&s)) {
        pairing_wipe(&s, sizeof(s));
        return httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "Invalid Wi-Fi or receiver settings");
    }
    uint8_t reply[PAIRING_OVERHEAD + 2];
    size_t reply_size = 0;
    if (!pairing_encrypt_reply(pairing_key, encrypted, reply, sizeof(reply), &reply_size)) {
        pairing_wipe(&s, sizeof(s));
        return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "Setup response unavailable");
    }
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS, NVS_READWRITE, &h);
    if (err == ESP_OK) {
        err = nvs_set_blob(h, "settings", &s, sizeof(s));
        if (err == ESP_OK) err = nvs_commit(h);
        nvs_close(h);
    }
    pairing_wipe(&s, sizeof(s));
    if (err != ESP_OK) return httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "Settings not saved");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    httpd_resp_set_type(req, "application/octet-stream");
    const esp_err_t sent = httpd_resp_send(req, (const char *)reply, reply_size);
    atomic_store(&saved, true);
    return sent;
}

esp_err_t tracker_provision_run(void)
{
    ESP_RETURN_ON_ERROR(esp_netif_init(), TAG, "netif");
    ESP_RETURN_ON_ERROR(esp_event_loop_create_default(), TAG, "event loop");
    if (!esp_netif_create_default_wifi_ap()) return ESP_FAIL;
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_RETURN_ON_ERROR(esp_wifi_init(&init), TAG, "wifi");
    ESP_RETURN_ON_ERROR(esp_wifi_set_storage(WIFI_STORAGE_RAM), TAG, "storage");
    uint8_t mac[6], station[6];
    ESP_RETURN_ON_ERROR(esp_wifi_get_mac(WIFI_IF_AP, mac), TAG, "MAC");
    ESP_RETURN_ON_ERROR(esp_wifi_get_mac(WIFI_IF_STA, station), TAG, "station MAC");
    snprintf(station_id, sizeof(station_id), "%02X:%02X:%02X:%02X:%02X:%02X/%u",
             station[0], station[1], station[2], station[3], station[4], station[5],
             (unsigned)TRACKER_SENSOR_NUMBER);
    wifi_config_t ap = {0};
    snprintf((char *)ap.ap.ssid, sizeof(ap.ap.ssid), "Bansayo-%02X%02X%02X", mac[3], mac[4], mac[5]);
    snprintf((char *)ap.ap.password, sizeof(ap.ap.password), "%08lx%04lx",
             (unsigned long)esp_random(), (unsigned long)(esp_random() & 0xffff));
    ap.ap.ssid_len = strlen((char *)ap.ap.ssid);
    ap.ap.channel = 1;
    ap.ap.max_connection = 1;
    ap.ap.authmode = WIFI_AUTH_WPA2_PSK;
    ESP_RETURN_ON_ERROR(esp_wifi_set_mode(WIFI_MODE_AP), TAG, "mode");
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_AP, &ap), TAG, "AP config");
    ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "AP start");
    esp_fill_random(pairing_key, sizeof(pairing_key));
    if (!pairing_ap_password(pairing_key, (char *)ap.ap.password)) {
        pairing_wipe(pairing_key, sizeof(pairing_key));
        esp_wifi_stop();
        return ESP_FAIL;
    }
    const esp_err_t updated = esp_wifi_set_config(WIFI_IF_AP, &ap);
    if (updated != ESP_OK) {
        pairing_wipe(pairing_key, sizeof(pairing_key));
        pairing_wipe(ap.ap.password, sizeof(ap.ap.password));
        esp_wifi_stop();
        return updated;
    }
    char uri[160];
    snprintf(uri, sizeof(uri), "bansayo://sensor-pair?ap=%s&id=%02X%02X%02X%02X%02X%02X#",
             (char *)ap.ap.ssid, station[0], station[1], station[2], station[3], station[4], station[5]);
    const size_t prefix = strlen(uri);
    for (size_t i = 0; i < sizeof(pairing_key); ++i)
        snprintf(uri + prefix + 2*i, 3, "%02x", (unsigned)pairing_key[i]);
    httpd_handle_t server = NULL;
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.recv_wait_timeout = 5;
    config.send_wait_timeout = 5;
    esp_err_t result = httpd_start(&server, &config);
    const httpd_uri_t get = {.uri = "/", .method = HTTP_GET, .handler = page};
    const httpd_uri_t post = {.uri = "/save", .method = HTTP_POST, .handler = save};
    if (result == ESP_OK) result = httpd_register_uri_handler(server, &get);
    if (result == ESP_OK) result = httpd_register_uri_handler(server, &post);
    if (result == ESP_OK) {
        tracker_display_pairing((char *)ap.ap.ssid, (char *)ap.ap.password, uri);
        pairing_wipe(ap.ap.password, sizeof(ap.ap.password));
        pairing_wipe(uri, sizeof(uri));
        for (unsigned i = 0; i < SETUP_SECONDS && !atomic_load(&saved); ++i)
            vTaskDelay(pdMS_TO_TICKS(1000));
    }
    if (server) httpd_stop(server);
    pairing_wipe(pairing_key, sizeof(pairing_key));
    pairing_wipe(uri, sizeof(uri));
    pairing_wipe(ap.ap.password, sizeof(ap.ap.password));
    esp_wifi_stop();
    if (atomic_load(&saved)) {
        vTaskDelay(pdMS_TO_TICKS(500));
        esp_restart();
    }
    tracker_display_setup("Setup closed", "Restart to try again");
    return result;
}
