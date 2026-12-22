# ESP-Mosaico native Bansayo tracker

Experimental ESP32-S31 firmware. Streams the onboard BMI270 directly over Wi-Fi
to the existing Rust `esp32_udp` adapter; SlimeVR is not required.

For a board with the factory Vibe Mode layout, use the
[Bansayo Sensor Test app](vibe/README.md) and its app-only installation workflow.

## Install and flash

Use ESP-IDF 6.2 or later with ESP32-S31 target support. Confirm your board
revision and follow Espressif's USB flashing instructions. Flashing replaces
the factory application; back it up first if you need to restore it.

From this directory, with ESP-IDF activated:

```sh
git clone https://github.com/esp-mosaico/esp-mosaico-bsp.git third_party/esp-mosaico-bsp
git -C third_party/esp-mosaico-bsp checkout dbb7509e1be19c35fd091e6a81ac52826a8c58d6
idf.py --preview set-target esp32s31
idf.py menuconfig
idf.py build
idf.py -p PORT flash monitor
```

If reusing a saved `sdkconfig`, select the custom `partitions.csv` in menuconfig.
Its 2 MiB app partition fits the display and pairing firmware.

For legacy PC diagnostics only, explicitly enable **Allow unencrypted legacy PC telemetry**
under **Bansayo tracker**, then enter the 2.4 GHz Wi-Fi SSID/password and PC LAN
IPv4 address. For secure Android operation keep this option disabled and use QR provisioning. Select 100 or 200 Hz (default 200), port 7710, optionally enable
both BMM150 live diagnostics. Use a WPA2/WPA3 personal network. Credentials
are in the ignored local sdkconfig and are compiled into the firmware: do not
share binaries or sdkconfig containing real credentials. Runtime setup is available on display-enabled firmware after the initial flash. Use USB power for long bench tests.

The board prints its station MAC and sensor number (0). Copy
`../../config/mosaico.example.yaml` to `../../config/local-mosaico.yaml` and
substitute that MAC; match rate and port. Start the engine from repository root:

```sh
cargo run -p bansayo-engine --release -- --config config/local-mosaico.yaml --check
cargo run -p bansayo-engine --release -- --config config/local-mosaico.yaml
```

Allow inbound UDP 7710 on the PC's private network only. The HTTP API can stay
on loopback. Legacy native UDP (compiled or older saved settings) is unauthenticated, with a configured MAC
allowlist, not a security boundary; never expose it to the internet.

Keep the board still at startup until calibration finishes. In Studio, assign
the device and perform the normal mounting calibration in the reference pose.
The touch screen displays actual read rate, quaternion, raw IMU, RSSI, battery
and local send counters. Recalibrate while stationary; then repeat the engine's
mounting calibration. A successful UDP send is not a backend acknowledgment.
For headless operation disable the diagnostic display in menuconfig.

## Design

- Shared C11 serializer and gravity-aided six-axis quaternion filter in
  `../common`. Sensor frame follows the BMI270's right-handed axes; reference
  is +Y up and yaw is arbitrary at calibration. Gyro is rad/s; specific force
  is m/s² including gravity. Both raw vectors are uncorrected by the filter.
- BMI270 uses ±16 g and ±2000 degrees/s, combined sensor register read and
  actual host-side sample-read time (not BMI270 hardware FIFO timestamps).
- Packet format exactly matches
  `crates/bansayo-engine/src/sources/esp32.rs`: little-endian 72 bytes (v1 prefix + reference ID),
  XYZW quaternion, 32-bit wrapping device time and sequence. No magnetometer
  fields exist in BIMU v1. Optional BMAG v1 auxiliary packets carry compensated
  integer readings from both magnetometers, not AHRS inputs. Each sensor is
  polled at approximately 10 Hz; BMAG is diagnostic-only, using receive time
  on the backend. See [device inspection](../../docs/guides/device-inspection.md). Yaw drifts; camera heading correction can be tested later.
- Sampling uses a periodic RTOS task, with diagnostics at lower rate and
  measured rate reporting; a blocked I2C or UI operation can cause skipped
  intervals. The current firmware is not a hard real-time or FIFO implementation.
- Calibration stops transmission until stationary bias/tilt is available;
  the backend marks stale input naturally. Sequence increments on successful
  sensor reads, so gaps also include periods when calibration suppresses sends.

## Validation

Run portable tests from repository root (CMake and C compiler required):

```sh
cmake -S firmware/common/tests -B firmware/common/tests/build
cmake --build firmware/common/tests/build
ctest --test-dir firmware/common/tests/build --output-on-failure
cargo test -p bansayo-engine --test esp32_source
```

Hardware acceptance remains pending:

1. Check IMU initialization, MAC, sample rate, display, Wi-Fi reconnect and
   engine device status. Confirm rotation, raw vectors and timing diagnostics.
2. Hold the board on each of six faces; compare expected acceleration sign
   and tilt. Rotate 90 degrees about each axis; verify quaternion convention.
3. Keep still for ten minutes; record heading drift, measured sample rate,
   packet gaps and jitter. Reboot device and check engine recovery.
4. Mount securely on the shin, calibrate mounting, perform slow controlled
   movement, then test faster motions without impacts.
5. Add a calibrated camera and test hybrid mode and optical heading correction.
   Use a rigid optical marker and compare timestamps and orientation.
6. Measure power and latency with USB and battery, display enabled/disabled.

TODO: validate build and hardware on both revisions, add FIFO/data-ready
sampling if rate/jitter warrant it, address measured reboot handling issues,
magnetometer calibration/interference rejection. Validate runtime provisioning on hardware and add acknowledged telemetry later.

Upstream: https://github.com/esp-mosaico/esp-mosaico-bsp (pinned above).

The firmware sends BIMU v2 (72 bytes): the v1 fields followed by a nonzero 64-bit reference identifier. On startup, local AHRS recalibration or recovery from a long sampling gap, the identifier changes. The engine invalidates old mounting profiles before accepting samples in the new reference. It conservatively requires a new mounting capture after engine restart when the first v2 sample arrives. Legacy BIMU v1 (64 bytes) remains supported, but reboot detection is heuristic and cannot prove reference continuity. Upgrade the backend before flashing the v2 firmware.

For a memory soak, save the serial monitor output after warm-up and run `node scripts/check-mosaico-resources.mjs SERIAL.log LIMITS.json OUTPUT.json` from the repository root. Use the example limits under `docs/validation/examples/` only as initial proposed engineering limits. Resource lines include internal heap and current sampling task's stack high-water mark in bytes, not all BSP task stacks. Record the firmware build and board identity separately.

## Runtime Wi-Fi setup

Tap **Wi-Fi setup** on the display-enabled sensor, then open Sensor Lab → Add new sensor.
Scan the one-time sensor QR or paste its pairing link. While connected to your training Wi-Fi,
scan its sharing QR or enter its credentials. The phone derives the receiver IPv4 and configured
UDP port. Tap **Connect sensor** and approve Android's local Wi-Fi request (Android 10+ with
the updated sensor QR). The temporary WPA2 password is derived from the optical key and
is never transmitted as setup payload. Older phones or denied permissions can use
**Join sensor Wi-Fi manually** and enter the temporary network name and password
shown on the sensor. The setup endpoint rejects plaintext forms; there is no plaintext
fallback. Older firmware must be reflashed or configured locally via USB/menuconfig.

The optical code is a random 256-bit setup key, valid only in the five-minute setup window and
consumed on successful configuration. Treat it as confidential. AES-256-GCM authenticates the
request and confirmation (bound to the request nonce); HTTP carries ciphertext only for setup data.
Do not share the QR or screenshot it. Rejoin the original training network after setup if needed.
When the paired sensor sends authenticated data, assign its mounting location and capture a stationary reference in the guided Sensor
Lab wizard. Existing sensors can start that wizard without provisioning again. For authenticated BIMU v2 sensors the Android app saves a reference candidate. Reuse requires explicit confirmation that the mounting is unchanged, matching sensor reference ID, stationarity and a neutral orientation within the configured tolerance. Reboot, re-pair or changed mounting requires capture again. This is not an anatomical calibration and does not yet drive fusion.
Paired secure sensors can rediscover the phone after a receiver IPv4 change on the same broadcast-capable training network. Re-pair if the Wi-Fi network credentials change or broadcast discovery is blocked.

Current Android provisioning requires the updated QR with station identity. It installs a random
256-bit telemetry key using the encrypted setup request. Android stores the key wrapped by
Android Keystore; firmware stores it alongside Wi-Fi settings in NVS. ESP flash/NVS encryption
requires device configuration. Re-pair after lost credentials, or after a failed re-key.
Android rejects legacy packets by default (explicit allow_legacy_udp in sensor-lab.yaml is
for diagnostics only and never allows plaintext from an enrolled identity). Desktop direct
BIMU/BMAG input remains legacy and cannot decode the secure Android stream. Desktop HTTP
pairing is separate. Physical interoperability, performance and firmware target build remain required.

### Secure UDP framing (BSE1/BCH1)

Both messages have an 11-byte authenticated header (4-byte ASCII magic, six station MAC bytes,
one sensor number), a 12-byte random GCM nonce, ciphertext and a 16-byte GCM tag.
BSE1 plaintext is the 16-byte receiver challenge, little-endian uint64 counter, and unchanged
BIMU or BMAG payload. BCH1 plaintext is the 16-byte fresh receiver challenge. Before receiving
a valid challenge the device sends only encrypted probes; Android does not expose them as data.
A receiver challenge is per sensor, per receiver lifetime and renewed after a stale gap.
Only authenticated matching-challenge packets with increasing counters are accepted.
The sensor accepts challenges only from its configured receiver IP/UDP port. MAC and traffic
metadata are visible, but motion data is encrypted. Authenticated replay of an old challenge
can disrupt delivery, not expose plaintext or make stale samples pass the current challenge.
Android currently consumes BIMU only; encrypted BMAG is not yet processed there.
This experimental protocol requires target-device security and latency acceptance before production.

### Address rediscovery

Secure firmware sends a rate-limited BSD1 authenticated discovery probe containing the encrypted four-byte marker "find"; no motion samples are broadcast. The phone replies with BCH2 containing its receiver challenge, the probe nonce and its routed IPv4 address, all authenticated and encrypted. The sensor accepts only a matching unexpired, single-use probe response from the configured UDP port and matching source address, and updates its destination in RAM. The fixed configured port is retained; DHCP changes do not require manual IP entry on broadcast-capable LANs. Legacy telemetry is not broadcast. Router/client isolation, broadcast filtering and VPN routing can prevent discovery; physical network acceptance is required.

### Fail-closed provisioning

Legacy unencrypted Mosaico streaming is disabled by default at firmware build time. Enable
BANSAYO_ALLOW_LEGACY_UDP only for intentional PC diagnostics. A corrupt, unreadable, or
obsolete stored settings record never triggers fallback to compiled credentials; the device
enters setup instead. New secure provisioning verifies the station identity from the encrypted
request against the actual sensor. Update both Android and the Mosaico firmware together.

Re-pairing stages a separate Android Keystore-wrapped credential rather than replacing the
active credential before the sensor has committed. An authenticated setup reply or a live
sample answering a fresh challenge under the staged key confirms it; the previous credential
is then removed. If confirmation is lost after the sensor restarts, open Sensor Lab on the
training Wi-Fi to recover. Forgetting a sensor clears both active and staged keys.
