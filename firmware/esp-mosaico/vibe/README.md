# Bansayo Sensor Test for Vibe Mode

This native app checks the Mosaico display and reads the BMI270 before opening
the existing encrypted Bansayo sensor setup flow. ESP-Iris over USB provides
startup logs and access to Vibe Mode.

## Build

From this directory, with ESP-IDF 6.2 and the ESP32-S31 tools installed:

```sh
git clone https://github.com/esp-mosaico/esp-mosaico-utils.git third_party/esp-mosaico-utils
git -C third_party/esp-mosaico-utils checkout f58f4f9e5363f908b17a8e1ea8fdf4dd77561ef1
git clone https://github.com/esp-mosaico/esp-mosaico-bsp.git third_party/esp-mosaico-bsp
git -C third_party/esp-mosaico-bsp checkout 5f88b91e1be055d1d3674364123b2779a1758377
idf.py --preview app partition-table
```

The image is `build/bansayo_sensor_test.bin`.

## Install and verify

This project's partition table matches the factory layout captured from Vibe
Mode 0.2.1 with Mosaico-Claw 0.6.0. Use the
[matching Vibe Mode 0.2.1 host tools](https://github.com/esp-mosaico/esp-mosaico-utils/tree/71d3dc67739ee1dd6480ea6f7f06a67dcce1c484)
for the app-only update after verifying the connected board's entire partition table. Keep a full
backup or use **Develop → Save Current Build** in Vibe Mode to retain a copy of
Mosaico-Claw. Follow [Espressif's app-only update workflow](https://github.com/esp-mosaico/esp-mosaico-vibe/blob/main/docs/mosaico-cli.md#select-an-update-method)
with this directory as the project. A full flash or system update would expand
the write scope beyond the active app slot.

On the board, check that the pairing QR is visible. In Android, open **Sensor
Lab → Add new sensor**, scan the QR and choose the training Wi-Fi. Set the board
down while it calibrates. Confirm that Sensor Lab shows **LIVE** and **Secure**,
then move the board and check that acceleration and angular velocity change.
