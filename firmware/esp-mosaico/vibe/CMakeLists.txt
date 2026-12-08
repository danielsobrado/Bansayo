cmake_minimum_required(VERSION 3.16)
set(MOSAICO_UTILS_ROOT "${CMAKE_CURRENT_LIST_DIR}/third_party/esp-mosaico-utils")
set(MOSAICO_BSP_ROOT "${CMAKE_CURRENT_LIST_DIR}/third_party/esp-mosaico-bsp")
set(mosaico_tools "${MOSAICO_UTILS_ROOT}/mosaico-tools")
set(SDKCONFIG "${CMAKE_BINARY_DIR}/sdkconfig")
set(SDKCONFIG_DEFAULTS
    "${CMAKE_CURRENT_LIST_DIR}/../sdkconfig.defaults"
    "${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults")
list(APPEND EXTRA_COMPONENT_DIRS
    "${mosaico_tools}/components/esp_mosaico_app_recovery"
    "${MOSAICO_UTILS_ROOT}/ESP-Iris/components/esp_iris")
include("${mosaico_tools}/cmake/mosaico_idf_project.cmake")
project(bansayo_sensor_test VERSION 0.1.4)
