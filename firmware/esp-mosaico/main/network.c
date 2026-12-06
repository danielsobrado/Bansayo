#include "network.h"
#include "provision.h"
#include "tracker_config.h"
#include "secure_telemetry.h"
#include "pairing_crypto.h"
#include "esp_check.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "lwip/sockets.h"
#include <arpa/inet.h>
#include <errno.h>
#include <unistd.h>
#include <string.h>

static const char *TAG = "tracker_net";
static EventGroupHandle_t events;
static const EventBits_t ip_ready = BIT0;
static struct sockaddr_in destination;
static int udp = -1;
static bool secure;
static bool broadcast_enabled;
static int64_t last_discovery;
enum { DISCOVERY_INTERVAL_US = 2000000 };

static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg; (void)data;
    if (base == WIFI_EVENT &&
        (id == WIFI_EVENT_STA_START || id == WIFI_EVENT_STA_DISCONNECTED)) {
        xEventGroupClearBits(events, ip_ready);
        esp_err_t err = esp_wifi_connect();
        if (err != ESP_OK) ESP_LOGW(TAG, "Reconnect: %s", esp_err_to_name(err));
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        xEventGroupSetBits(events, ip_ready);
        ESP_LOGI(TAG, "Wi-Fi has an IP address");
    } else if (base == IP_EVENT && id == IP_EVENT_STA_LOST_IP) {
        xEventGroupClearBits(events, ip_ready);
    }
}

esp_err_t tracker_network_init(uint8_t mac[6])
{
    tracker_wifi_settings_t settings;
    if (!tracker_settings_load(&settings)) return ESP_ERR_INVALID_ARG;
    destination.sin_family = AF_INET;
    destination.sin_port = htons(settings.port);
    if (inet_pton(AF_INET, settings.target, &destination.sin_addr) != 1) return ESP_ERR_INVALID_ARG;
    events = xEventGroupCreate();
    if (!events) return ESP_ERR_NO_MEM;
    ESP_RETURN_ON_ERROR(esp_netif_init(), TAG, "netif");
    ESP_RETURN_ON_ERROR(esp_event_loop_create_default(), TAG, "event loop");
    if (!esp_netif_create_default_wifi_sta()) return ESP_FAIL;
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_RETURN_ON_ERROR(esp_wifi_init(&init), TAG, "Wi-Fi init");
    ESP_RETURN_ON_ERROR(esp_wifi_set_storage(WIFI_STORAGE_RAM), TAG, "Wi-Fi storage");
    ESP_RETURN_ON_ERROR(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL), TAG, "Wi-Fi events");
    ESP_RETURN_ON_ERROR(esp_event_handler_register(IP_EVENT, ESP_EVENT_ANY_ID, on_event, NULL), TAG, "IP events");
    wifi_config_t config = {0};
    if (strlen(settings.ssid) > sizeof(config.sta.ssid) ||
        strlen(settings.password) >= sizeof(config.sta.password))
        return ESP_ERR_INVALID_ARG;
    memcpy(config.sta.ssid, settings.ssid, strlen(settings.ssid));
    memcpy(config.sta.password, settings.password, strlen(settings.password));
    config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    ESP_RETURN_ON_ERROR(esp_wifi_set_mode(WIFI_MODE_STA), TAG, "station mode");
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_STA, &config), TAG, "station config");
    ESP_RETURN_ON_ERROR(esp_wifi_get_mac(WIFI_IF_STA, mac), TAG, "station MAC");
    for (size_t i = 0; i < sizeof(settings.telemetry_key); ++i) secure |= settings.telemetry_key[i] != 0;
#ifdef CONFIG_BANSAYO_ALLOW_LEGACY_UDP
    const bool crypto_ready = !secure || secure_telemetry_init(settings.telemetry_key, mac, TRACKER_SENSOR_NUMBER);
#else
    const bool crypto_ready = secure && secure_telemetry_init(settings.telemetry_key, mac, TRACKER_SENSOR_NUMBER);
#endif
    pairing_wipe(settings.telemetry_key, sizeof(settings.telemetry_key));
    pairing_wipe(settings.password, sizeof(settings.password));
    pairing_wipe(config.sta.password, sizeof(config.sta.password));
    if (!crypto_ready) return ESP_FAIL;
    ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "Wi-Fi start");
    ESP_RETURN_ON_ERROR(esp_wifi_set_ps(WIFI_PS_NONE), TAG, "disable Wi-Fi power save");
    ESP_LOGI(TAG, "Tracker key %02X:%02X:%02X:%02X:%02X:%02X/%u -> %s:%d",
        mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], TRACKER_SENSOR_NUMBER,
        settings.target, settings.port);
    return ESP_OK;
}

bool tracker_network_ready(void)
{
    return events && (xEventGroupGetBits(events) & ip_ready);
}

int8_t tracker_network_rssi(void)
{
    wifi_ap_record_t ap;
    return tracker_network_ready() && esp_wifi_sta_get_ap_info(&ap) == ESP_OK ? ap.rssi : 0;
}

static bool send_packet(const uint8_t *packet, size_t size)
{
    if (!tracker_network_ready()) {
        if (udp >= 0) { close(udp); udp = -1; }
        return false;
    }
    if (udp < 0) {
        udp = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        if (udp < 0) return false;
        if (secure) {
            const int enabled = 1;
            broadcast_enabled = setsockopt(udp, SOL_SOCKET, SO_BROADCAST, &enabled, sizeof(enabled)) == 0;
            last_discovery = 0;
        }
    }
    uint8_t encrypted[SECURE_MAX_PACKET];
    if (secure) {
        // Bound inbound work per sample; address changes require a fresh authenticated discovery response.
        for (unsigned i = 0; i < 2; ++i) {
            uint8_t request[SECURE_MIGRATION_PACKET + 1];
            struct sockaddr_in source = {0};
            socklen_t source_len = sizeof(source);
            const int received = recvfrom(udp, request, sizeof(request), MSG_DONTWAIT,
                (struct sockaddr *)&source, &source_len);
            if (received <= 0) break;
            if (source.sin_port != destination.sin_port || source.sin_family != AF_INET) continue;
            if (source.sin_addr.s_addr == destination.sin_addr.s_addr)
                (void)secure_telemetry_accept_challenge(request, (size_t)received);
            if (secure_telemetry_accept_migration(request, (size_t)received,
                    (const uint8_t *)&source.sin_addr.s_addr)) {
                destination.sin_addr = source.sin_addr;
            }
        }
        const int64_t now = esp_timer_get_time();
        if (broadcast_enabled && (last_discovery == 0 || now - last_discovery >= DISCOVERY_INTERVAL_US)) {
            last_discovery = now;
            uint8_t probe[SECURE_DISCOVERY_PACKET];
            size_t length = 0;
            if (secure_telemetry_discovery(probe, &length)) {
                struct sockaddr_in broadcast = destination;
                broadcast.sin_addr.s_addr = htonl(INADDR_BROADCAST);
                (void)sendto(udp, probe, length, MSG_DONTWAIT,
                    (const struct sockaddr *)&broadcast, sizeof(broadcast));
            }
        }
        size_t written = 0;
        if (!secure_telemetry_encode(packet, size, encrypted, &written)) return false;
        packet = encrypted;
        size = written;
    }
    const int n = sendto(udp, packet, size, MSG_DONTWAIT,
                        (const struct sockaddr *)&destination, sizeof(destination));
    if (n == (int)size) return true;
    if (errno != EAGAIN && errno != EWOULDBLOCK && errno != ENOBUFS) {
        close(udp);
        udp = -1;
    }
    return false;
}

bool tracker_network_send(const bimu_sample_t *sample)
{
    uint8_t packet[BIMU_V2_PACKET_SIZE];
    bimu_encode_v2(packet, sample);
    return send_packet(packet, sizeof(packet));
}

bool tracker_network_mag(const uint8_t mac[6], uint8_t index, uint32_t seq,
                         uint32_t time_us, const int16_t values[3], uint64_t reference_id)
{
    if (reference_id == 0) return false;
    uint8_t packet[BMAG_V2_PACKET_SIZE];
    bmag_encode_v2(packet, mac, TRACKER_SENSOR_NUMBER, index, seq, time_us, values, reference_id);
    return send_packet(packet, sizeof(packet));
}
