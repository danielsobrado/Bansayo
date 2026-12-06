idf_component_register(
    SRCS "main.c" "imu.c" "network.c" "display.c" "provision.c" "pairing_crypto.c" "secure_telemetry.c"
         "../../common/imu_protocol.c" "../../common/ahrs.c"
    INCLUDE_DIRS "." "../../common"
    PRIV_REQUIRES esp_wifi esp_event esp_netif nvs_flash esp_timer esp_hw_support lwip esp_http_server mbedtls
)
