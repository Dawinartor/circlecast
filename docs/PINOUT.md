# Pager – Pinout-Dokumentation

Stand: 28.11.2026

## Überblick

Der Pager besteht aus einem ESP32-C3 SuperMini und einem runden GC9A01-Display, verbunden über SPI mit 7 Leitungen. Aufbau aktuell auf dem Breadboard.

| Bauteil | Details |
| --- | --- |
| Mikrocontroller | ESP32-C3 SuperMini, USB-C (USB-JTAG/Serial, VID:PID 303A:1001), nur 2,4-GHz-WLAN |
| Display | 1,28″ rundes TFT, Controller GC9A01, 240 × 240 Pixel, SPI, 7 Pins (RST, CS, DC, SDA, SCL, GND, VCC) |
| Versorgung | 3,3 V vom ESP32-Pin `3.3`, ESP32 über USB-C |
| Bedienung | BOOT-Taster auf dem ESP32 (GPIO 9): kurz = Nachricht quittieren, 5 s halten = Setup |

## Verkabelung Display → ESP32-C3

Alle sieben Display-Pins gehen direkt an den ESP32. Die Pins `SDA` und `SCL` des Displays sind trotz ihres Namens SPI-Leitungen, kein I2C.

| Display-Pin | Funktion | ESP32-C3-Pin | Kabelfarbe |
| --- | --- | --- | --- |
| VCC | Versorgung 3,3 V | 3.3 | rot |
| GND | Masse | G | grün |
| SCL | SPI-Takt (SCLK) | GPIO 4 | gelb |
| SDA | SPI-Daten (MOSI) | GPIO 6 | orange |
| CS | Chip Select | GPIO 7 | weiß |
| DC | Data/Command | GPIO 10 | schwarz |
| RST | Reset | GPIO 3 | blau |

## Farbiges Pinout

![Pinout: Display GC9A01 und ESP32-C3 SuperMini, gleiche Kabelfarbe = gleiche Verbindung](pinout.svg)

Jede Farbe entspricht einem Kabel auf dem Breadboard: Der Display-Pin und der ESP32-Pin mit derselben Farbe gehören zusammen. Hohle Kreise am ESP32 sind nicht belegt.

## Pinbelegung ESP32-C3 SuperMini

Von 16 Pins sind 7 belegt, GPIO 0, 1 und 5 sind frei für Erweiterungen. Gezählt wird jeweils vom USB-C-Ende aus.

**Reihe A (endet mit „0“)**

| Pos. | Pin | Belegung | Status |
| --- | --- | --- | --- |
| 1 | 5V | – | frei lassen (nicht fürs Display) |
| 2 | G | Display GND | belegt |
| 3 | 3.3 | Display VCC | belegt |
| 4 | GPIO 4 | Display SCL (SPI-Takt) | belegt |
| 5 | GPIO 3 | Display RST | belegt |
| 6 | GPIO 2 | – | reserviert (Strapping-Pin) |
| 7 | GPIO 1 | – | frei |
| 8 | GPIO 0 | – | frei |

**Reihe B (endet mit „21“)**

| Pos. | Pin | Belegung | Status |
| --- | --- | --- | --- |
| 1 | GPIO 5 | – | frei (Vorschlag: Buzzer oder Backlight-PWM) |
| 2 | GPIO 6 | Display SDA (SPI-Daten) | belegt |
| 3 | GPIO 7 | Display CS | belegt |
| 4 | GPIO 8 | Onboard-LED | reserviert (Strapping-Pin) |
| 5 | GPIO 9 | BOOT-Taster | reserviert (Strapping-Pin) |
| 6 | GPIO 10 | Display DC | belegt |
| 7 | GPIO 20 | UART RX | reserviert |
| 8 | GPIO 21 | UART TX | reserviert |

## Hinweise zum Aufbau

- **Nur 3,3 V:** Display-VCC an `3.3`, nie an `5V`.
- **Breadboard:** Die beiden Pinreihen des ESP32 müssen auf verschiedenen Seiten der Mittelrille stecken, sonst sind gegenüberliegende Pins kurzgeschlossen.
- **Strapping-Pins GPIO 2, 8, 9:** Sie bestimmen beim Booten den Startmodus. Keine Bauteile anschließen, die sie beim Einschalten auf einen festen Pegel ziehen.
- **Hintergrundlicht:** Das Modul hat keinen BL-Pin, die Beleuchtung ist immer an. Helligkeitssteuerung geht nur mit einem Lötpad auf der Rückseite oder einem Modul mit BL-Pin (dann an GPIO 5 per PWM).
- **WLAN:** Nur 2,4 GHz. Viele SuperMini-Boards brauchen reduzierte Sendeleistung (`WiFi.setTxPower(WIFI_POWER_8_5dBm)`), sonst scheitert die Verbindung.
- **Upload-Probleme:** BOOT gedrückt halten, RST kurz drücken, BOOT loslassen. Vorher den Serial Monitor schließen.

## Software-Konfiguration

Die Pins stehen in `src/pins.h`. Display-Library ist LovyanGFX, weil TFT_eSPI auf dem ESP32-C3 mit Arduino-Core 3.x in `tft.init()` abstürzt.

```cpp
constexpr int PIN_SCLK = 4;   // Display SCL (SPI-Takt)
constexpr int PIN_MOSI = 6;   // Display SDA (SPI-Daten)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BTN  = 9;   // BOOT-Taster
```

Panel-Einstellungen in LovyanGFX (`src/display.h`): `Panel_GC9A01`, `SPI2_HOST`, SPI-Modus 0, 40 MHz, 240 × 240, `invert = true`. Die Farbreihenfolge RGB ist bestätigt.

PlatformIO-Umgebung: `board = esp32-c3-devkitm-1`, `framework = arduino`, Build-Flags `ARDUINO_USB_MODE=1` und `ARDUINO_USB_CDC_ON_BOOT=1` für den seriellen Monitor über USB-C.
