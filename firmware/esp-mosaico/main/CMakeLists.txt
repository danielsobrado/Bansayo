set(tracker_dir "${CMAKE_CURRENT_LIST_DIR}")
set(tracker_dependencies esp_wifi esp_event esp_netif nvs_flash esp_timer esp_hw_support lwip esp_http_server mbedtls)
if(BANSAYO_MOSAICO_VIBE)
    list(APPEND tracker_dependencies esp_iris esp_mosaico_app_recovery)
endif()
idf_component_register(
    SRCS "${tracker_dir}/main.c" "${tracker_dir}/imu.c" "${tracker_dir}/network.c"
         "${tracker_dir}/display.c" "${tracker_dir}/provision.c"
         "${tracker_dir}/pairing_crypto.c" "${tracker_dir}/secure_telemetry.c"
         "${tracker_dir}/../../common/imu_protocol.c" "${tracker_dir}/../../common/ahrs.c"
    INCLUDE_DIRS "${tracker_dir}" "${tracker_dir}/../../common"
    PRIV_REQUIRES ${tracker_dependencies}
)
if(BANSAYO_MOSAICO_VIBE)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE BANSAYO_MOSAICO_VIBE=1)
endif()
