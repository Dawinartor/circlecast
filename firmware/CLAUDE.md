# Pager-Firmware

Hardware-Pager, der Cloud-to-Device-Nachrichten aus Azure IoT Hub empfängt und auf einem runden Display anzeigt. Der Code ist öffentlich, Zugangsdaten stehen nie im Repo.

## Hardware
- ESP32-C3 SuperMini (USB-JTAG/Serial, Port meist `/dev/cu.usbmodem…`), kann nur 2,4-GHz-WLAN
- Rundes 1,28″-TFT, GC9A01, 240x240, SPI; kein Pin fürs Hintergrundlicht (immer an)

| Display | ESP32-C3 |
|---|---|
| VCC | 3.3 |
| GND | G |
| SCL (SPI-Takt) | GPIO 4 |
| SDA (SPI-Daten) | GPIO 6 |
| CS | GPIO 7 |
| DC | GPIO 10 |
| RST | GPIO 3 |

- GPIO 9 = BOOT-Taster, wird als „Nachricht quittieren“ genutzt
- Frei: GPIO 0, 1, 5 (z. B. Buzzer). GPIO 2/8/9 sind Strapping-Pins, 20/21 sind UART.

## Toolchain
- PlatformIO in CLion (macOS), Arduino-Core 3.3.x (Plattform espressif32 8.0.0)
- Code-Aufteilung: `pins.h`, `display.*` (LovyanGFX, Layout), `config.*` (NVS), `portal.*` (Setup), `main.cpp` (WLAN, SAS, MQTT)
- Display-Library: **LovyanGFX**. TFT_eSPI stürzte auf dem C3 in `tft.init()` ab (Store access fault an 0x10), deshalb verworfen.
- MQTT: PubSubClient, TLS mit DigiCert Global Root G2 (`certs/DigiCertGlobalRootG2.crt.pem`, per `board_build.embed_txtfiles` eingebettet)
- Vor jedem Upload den Serial Monitor schließen, sonst ist der Port belegt.

## Azure
- Subscription `sub-dav-prod-001`, Resource Group `rg-pager-dev-gwc-001` (Germany West Central)
- IoT Hub `iot-pager-dev-gwc-001`, Free-Tier F1 (8.000 Nachrichten/Tag), Tags app=pager, env=dev, client=privat
- Gerät `pager-01`, Symmetric Key
- Anmeldung: SAS-Token aus dem Device Connection String, selbst erzeugt (HMAC-SHA256 via mbedtls), 1 h gültig, danach Reconnect. Braucht NTP-Zeit.
- MQTT-Topic: `devices/pager-01/messages/devicebound/#`
- Test: Portal → Device `pager-01` → Message to Device

## Geheimnisse und Einrichtung
- Keine Zugangsdaten im Code. WLAN und Device Connection String werden im Setup-Portal eingegeben und im NVS gespeichert (`src/config.cpp`, Namespace `pager`).
- Setup-Portal (`src/portal.cpp`): startet beim ersten Start oder wenn BOOT 5 s gehalten wird. Eigenes WLAN `Pager-Setup-XXXX` mit zufälligem 8-stelligem Passwort, QR-Code auf dem Display, Captive Portal unter 192.168.4.1.
- `include/secrets.h` wird nicht mehr verwendet, bleibt aber in `.gitignore`.

## Stand (28.11.2026)
- Display läuft (Farbtest ok, Reihenfolge RGB korrekt, `invert = true`)
- WLAN läuft mit `WiFi.setTxPower(WIFI_POWER_8_5dBm)` (bekanntes SuperMini-Antennenproblem)
- IoT Hub -> Display funktioniert, Schrift JetBrains Mono SemiBold (20/14 px, VLW via `tools/make_vlw.py`, Umlaute ok)
- Kreisangepasster Umbruch mit Worttrennung: bis ca. 75 Zeichen in 20 px, darüber 14 px
- Setup-Portal läuft auf der Hardware (QR 155 px, Texte weiß)
- Kopplung per 6-stelliger PIN: Portal speichert PIN, nach dem Neustart tauscht `src/claim.cpp` sie per HTTPS bei `/api/claim` gegen den Connection String (Backend: Repo `pager-backend`, Function App `func-pager-dev-gwc-001`, Managed Identity, Tabellen Pairings/Devices/Throttle). Connection String bleibt als Experten-Option im Portal.

## Geplant
- Flash-Verschlüsselung für das NVS
- Senden in die Runde: Sende-QR (HMAC-Token), /api/send, Warteschlange mit 1 h Abstand, max. 2 Nachrichten/Tag und 1 wartend pro Gerät, Nachtruhe 22–7 Uhr, kein Verfall, eigener Pager zeigt eigene Nachricht
- Ggf. Buzzer/Vibration, Helligkeitssteuerung nur mit Hardware-Umbau oder anderem Modul möglich