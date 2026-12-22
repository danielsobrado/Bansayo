# ESP-Mosaico and Android Sensor Lab

## Hardware and recovery

The bench unit is an ESP-Mosaico with an ESP32-S31, a 480 × 480 CO5300 display,
and a BMI270 IMU. The factory flash contained Vibe Mode 0.2.1 and Mosaico-Claw
0.6.0. USB provides power and access to ESP-Iris. The phone pairs over Wi-Fi.

The first standalone Bansayo image started its setup network while the display
stayed black after the logo. The original 16 MiB NOR image was restored and
verified. The owner confirmed that the factory screen worked again. The two
boot paths explain why Windows changed serial ports during recovery. The ROM
download interface and the running app's ESP-Iris interfaces enumerate as
different USB devices. Confirm the current port before using a serial tool.

The original image is stored locally at
`%LOCALAPPDATA%/Bansayo/mosaico-backups/mosaico-20261207-050126/original-flash.bin`.
Its SHA-256 is
`eb50fdc9566cf40b21c7c14fc9ae97c7d90537d038e7c7568fc3172cd66e5fc6`.
Keep the backup local because a full flash image can contain device settings.

To bring up Vibe Mode when the native app is stuck, leave USB connected and
hold the AI/function button while pressing POWER from off. The Vibe screen and
an ESP-Iris device identifying as `vibe-mode` 0.2.1 confirm recovery. Use ROM
download mode and the verified backup only when restoring the original full
flash. The [ESP-Mosaico user guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s31/esp-mosaico/user_guide.html)
covers the board controls and USB modes.

## Native Bansayo test app

Build and install from [firmware/esp-mosaico/vibe](../../firmware/esp-mosaico/vibe/README.md)
using the matching Vibe Mode 0.2.1 host tools. The app-only update replaces
`main_app` at `0x210000`. Vibe Mode and the bootloader remain available. The
factory partition table at `0x8000` has this SHA-256 over all 4,096 bytes,
including erased padding.

```text
637a8e4adf741b8a612a10937096c024e102dcdfebb809d879656b8fe9a2b0ad
```

Use the `app` and `partition-table` build targets, confirm the generated table
matches the saved factory table, and inspect the binary with `esptool image-info`.
Use `iris app-update --skip-build` for the app-only write. After the update,
confirm the running version and ELF hash with `iris device-status`. For an
update that loses USB after writing, check the operation and running image
before retrying. The 0.1.2 write returned an uncertain outcome and a subsequent
live status request identified the installed image.

## Display and QR findings

| Build | Evidence |
| --- | --- |
| 0.1.0 | ESP-Iris identified the native app. The physical display stayed on the Mosaico logo. |
| 0.1.1 | Forcing a CO5300 reset cleared the logo. The panel then stayed black. A retained crash record reported an interrupt watchdog reset and contained no valid core dump. |
| 0.1.2 | Disabling tearing synchronization alone still left the panel black. USB verified the app version and observed a watchdog reset. |
| 0.1.3 | Limiting each LVGL transfer to eight rows allowed the setup screen and pairing QR to appear. The owner confirmed the QR was visible. USB logs recorded a successful BMI270 sample and setup Wi-Fi startup. The board stayed up on the same boot for over three minutes after an earlier watchdog reset. The phone's in-app scanner did not pick up the QR. |
| 0.1.4 | Installed through Vibe Mode and verified over USB. Enlarges the QR canvas and gives it a wider white margin. USB reported an interrupt watchdog reset after installation and confirmed that the app booted again. The owner confirmed the phone could read the QR. The older Android build rejected the decoded link at Step 1. |

The BSP sizes the SPI DMA transactions for eight rows of RGB565. The LVGL
adapter default could send the full 480 × 480 image at once, exceeding that
limit. Older USB logs recorded failed bitmap writes with `ESP_ERR_INVALID_ARG`.
The eight-row buffer produces transfers of at most 7,680 bytes on a full-width
region. The visible QR and the successful IMU read confirmed that the app
reached the setup screen. The precise source of the watchdog
reset remains unconfirmed.

The original QR canvas was 220 pixels wide with an 8-pixel styled border.
`0.1.4` uses a 280-pixel canvas on a 336-pixel white square. The padding and
the canvas's own margin provide room for at least four clear modules on each
edge at the size used by the pairing payload. Android's ZXing decoder accepted
a synthetic QR generated with the firmware's encoder and the new layout. The
synthetic image used 6-pixel modules and a 33-pixel white margin. The pairing
payload format stays the same. [DENSO WAVE QR code area guidance](https://www.qrcode.com/en/howto/code.html/index.html)

## Phone test

On the test phone, USB inspection showed **Invalid sensor pairing code** on
Step 1. The installed APK only supported the older `bansayo://sensor-pair#…`
format. The deployed firmware supplies the setup network and sensor ID in the
link so the app can join the temporary network and bind secure telemetry to
the right sensor. Both Android builds had the same displayed version, so the
comparison used the APK contents. The current debug APK was built from the
repo, installed in place using the matching signing certificate, and verified
against the installed APK hash. That APK accepted a synthetic pairing link
and opened **2 of 3 · Training network** in an Android emulator.

1. Leave the phone on the training Wi-Fi. Open Android Bansayo and go to
   **Sensor Lab → Add new sensor**. Scan the QR on the Mosaico.
2. Enter the training Wi-Fi password in the app or scan the network's Wi-Fi
   sharing QR. **Use current Wi-Fi** can fill the name with Android's
   permission. Tap **Connect sensor** and approve the temporary connection.
3. Sensor Lab opens mounting when the paired sensor sends authenticated
   data. Keep the Mosaico still while its IMU calibrates. Open the advanced
   diagnostics to verify **LIVE** and **Secure**, then move the unit and
   confirm that acceleration and angular velocity change.

The setup QR expires after five minutes. Restart the Bansayo app on the
Mosaico to start a new session. The pairing QR and Wi-Fi details contain keys
or passwords and should stay on the device and phone.

The ESP-IDF app and partition build, host `firmware_imu` test, and Android
`SensorPairingCryptoTest` passed. A fresh power-on of 0.1.4 completed the display
refresh, read the BMI270 and started the setup network. If the in-app scan
returns to the pairing form, the phone's regular camera can open Bansayo from the detected
link on phones that support this action. Android pairing and live authenticated
telemetry remain open until confirmed on the phone.
