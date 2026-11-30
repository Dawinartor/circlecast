# Pinout und Verkabelung

[English](PINOUT.md) · **Deutsch**

## Überblick

Ein CircleCast-Pager besteht aus einem ESP32-C3 SuperMini und einem runden GC9A01-Display, verbunden per SPI. Die Firmware unterstützt zwei Display-Module: das 8-Pin-Modul mit Pin fürs Hintergrundlicht (empfohlen) und das ältere 7-Pin-Modul ohne.

| Teil | Details |
| --- | --- |
| Mikrocontroller | ESP32-C3 SuperMini, USB-C (USB-JTAG/Serial, VID:PID 303A:1001), nur 2,4-GHz-WLAN |
| Display | 1,28″ rundes TFT, Controller GC9A01, 240 × 240 Pixel, SPI, 8 Pins (mit `BLK`) oder 7 Pins |
| Versorgung | 3,3 V vom ESP32-Pin `3.3`, ESP32 über USB-C versorgt |
| Bedienung | BOOT-Taster am ESP32 (GPIO 9): kurz = Nachricht quittieren, 2 s halten = Sende-QR / zurück, 8 s halten = Setup |

## Display-Module

Beide Module nutzen denselben Controller und dieselben ESP32-Pins, aber **die Pin-Reihenfolge auf der Platine ist verschieden**. Immer nach der aufgedruckten Beschriftung verbinden, nie nach Position und nie die Verkabelung eines anderen Moduls übernehmen.

| Position | 8-Pin-Modul (mit Hintergrundlicht) | 7-Pin-Modul |
| --- | --- | --- |
| 1 | GND | VCC |
| 2 | VCC | GND |
| 3 | SCL | SCL |
| 4 | SDA | SDA |
| 5 | RES | DC |
| 6 | DC | CS |
| 7 | CS | RST |
| 8 | BLK | – |

`RES` und `RST` sind dasselbe Signal (Reset). Andere Händler verwenden womöglich noch eine andere Reihenfolge, also die Beschriftung deiner Platine prüfen, auch wenn sie wie eines dieser Module aussieht.

| | 8-Pin-Modul | 7-Pin-Modul |
| --- | --- | --- |
| Versorgung | 3–5 V (Spannungsregler auf der Platine) | nur 3,3 V |
| Hintergrundlicht | `BLK` an GPIO 5, Helligkeit über die Firmware | immer an, volle Helligkeit |
| Platine | ca. 38 × 45,5 mm, 4 Befestigungslöcher | kleiner, rund mit Lasche |

## Verkabelung Display → ESP32-C3

Trotz ihrer Namen sind die Pins `SDA` und `SCL` des Displays SPI-Leitungen, kein I2C.

| Display-Pin | Funktion | ESP32-C3-Pin | Kabelfarbe |
| --- | --- | --- | --- |
| VCC | Versorgung | 3.3 | rot |
| GND | Masse | G | grün |
| SCL | SPI-Takt (SCLK) | GPIO 4 | gelb |
| SDA | SPI-Daten (MOSI) | GPIO 6 | orange |
| RES / RST | Reset | GPIO 3 | blau |
| DC | Daten/Befehl | GPIO 10 | schwarz |
| CS | Chip Select | GPIO 7 | lila |
| BLK | Hintergrundlicht (PWM), nur 8-Pin-Modul | GPIO 5 | pink |

Die Kabelfarben sind ein Vorschlag passend zum Diagramm unten. Jede Farbe geht, solange jeder Display-Pin am richtigen ESP32-Pin landet.

## Farbiges Pinout

![Pinout: 8-Pin-Display GC9A01 und ESP32-C3 SuperMini](pinout.de.png)

Jede Farbe ist ein Kabel: Display-Pin und ESP32-Pin mit derselben Farbe gehören zusammen. Hohle Kreise am ESP32 sind nicht verbunden. Beim 7-Pin-Modul das pinke `BLK`-Kabel weglassen und der Beschriftung auf seiner Platine folgen.

Das Diagramm wird erzeugt, auf Englisch und Deutsch (aus `firmware/` heraus):

```bash
python3 tools/make_pinout.py docs/pinout.svg
python3 tools/make_pinout.py docs/pinout.de.svg de
rsvg-convert -z 2 docs/pinout.svg -o docs/pinout.png
rsvg-convert -z 2 docs/pinout.de.svg -o docs/pinout.de.png
```

## Pin-Belegung ESP32-C3 SuperMini

8 der 16 Pins sind belegt (7 beim 7-Pin-Modul), GPIO 0 und 1 sind frei für Erweiterungen. Positionen gezählt vom USB-C-Ende.

**Reihe A (endet mit „0“)**

| Pos. | Pin | Verwendet für | Status |
| --- | --- | --- | --- |
| 1 | 5V | – | frei lassen |
| 2 | G | Display GND | belegt |
| 3 | 3.3 | Display VCC | belegt |
| 4 | GPIO 4 | Display SCL (SPI-Takt) | belegt |
| 5 | GPIO 3 | Display RES/RST | belegt |
| 6 | GPIO 2 | – | reserviert (Strapping-Pin) |
| 7 | GPIO 1 | – | frei |
| 8 | GPIO 0 | – | frei |

**Reihe B (endet mit „21“)**

| Pos. | Pin | Verwendet für | Status |
| --- | --- | --- | --- |
| 1 | GPIO 5 | Display BLK (Hintergrundlicht, PWM) | belegt (8-Pin-Modul) |
| 2 | GPIO 6 | Display SDA (SPI-Daten) | belegt |
| 3 | GPIO 7 | Display CS | belegt |
| 4 | GPIO 8 | Onboard-LED | reserviert (Strapping-Pin) |
| 5 | GPIO 9 | BOOT-Taster | reserviert (Strapping-Pin) |
| 6 | GPIO 10 | Display DC | belegt |
| 7 | GPIO 20 | UART RX | reserviert |
| 8 | GPIO 21 | UART TX | reserviert |

## Hinweise zum Aufbau

- **Versorgung:** Display-VCC an `3.3`. Das 8-Pin-Modul verträgt auch `5V`, das 7-Pin-Modul nicht.
- **GND und VCC prüfen, bevor USB eingesteckt wird.** Vertauscht schließen sie die 3,3-V-Versorgung kurz: Der ESP32 startet nicht, und sein USB-Port verschwindet vom Rechner.
- **Steckbrett:** Die beiden Pin-Reihen des ESP32 müssen auf verschiedenen Seiten der Mittelrinne sitzen, sonst sind gegenüberliegende Pins kurzgeschlossen.
- **Strapping-Pins GPIO 2, 8, 9:** Sie bestimmen beim Einschalten den Boot-Modus. Nichts anschließen, was sie beim Start auf einen festen Pegel zieht.
- **Hintergrundlicht:** Das 8-Pin-Modul hat einen Pull-up an `BLK`, das Licht ist also an, wenn `BLK` nicht verbunden ist. An GPIO 5 stellt die Firmware die Helligkeit ein. Firmware mit Helligkeitssteuerung läuft unverändert auf dem 7-Pin-Modul: GPIO 5 bleibt dann einfach unbeschaltet.
- **WLAN:** nur 2,4 GHz. Viele SuperMini-Boards brauchen reduzierte Sendeleistung (`WiFi.setTxPower(WIFI_POWER_8_5dBm)`, in der Firmware bereits gesetzt), sonst klappt die Verbindung nicht.
- **Upload-Probleme:** BOOT halten, RST kurz drücken, BOOT loslassen. Vorher den Serial Monitor schließen.

## Fehlersuche bei der Verkabelung

| Symptom | Ursache und Lösung |
| --- | --- |
| ESP32 mit angeschlossenem Display nicht am USB zu finden, ohne Display schon | GND und VCC vertauscht oder Kurzschluss auf dem Steckbrett. Abstecken, beide mit der Platinenbeschriftung vergleichen. |
| Display leuchtet, aber kein Bild | Hintergrundlicht geht, Datenleitungen falsch. Meist sind `RES`, `DC` und `CS` verschoben, weil die Verkabelung des anderen Moduls übernommen wurde. Nach Beschriftung neu verkabeln. |
| Display dunkel, Bild von der Seite sichtbar | Hintergrundlicht aus: `BLK` ist verbunden, wird aber nicht angesteuert, oder das Modul schaltet das Licht bei LOW ein (`l.invert = true` in `src/display.h` setzen). |
| Altes 7-Pin-Modul geht, neues Modul nicht | Nicht die Firmware. Verkabelung des neuen Moduls nach Beschriftung prüfen. |

## Software-Konfiguration

Die Pins sind in `src/pins.h` definiert. Die Display-Library ist LovyanGFX, weil TFT_eSPI auf dem ESP32-C3 mit Arduino-Core 3.x in `tft.init()` abstürzt.

```cpp
constexpr int PIN_SCLK = 4;   // display SCL (SPI clock)
constexpr int PIN_MOSI = 6;   // display SDA (SPI data)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BL   = 5;   // display BL/BLK (backlight, PWM). Unused on 7-pin modules
constexpr int PIN_BTN  = 9;   // BOOT button
```

Panel-Einstellungen in LovyanGFX (`src/display.h`): `Panel_GC9A01`, `SPI2_HOST`, SPI-Modus 0, 40 MHz, 240 × 240, `invert = true`. Farbreihenfolge RGB ist bestätigt.

Hintergrundlicht: `Light_PWM` an `PIN_BL`, 12 kHz. Die Helligkeit wird auf der Sende-Seite eingestellt (Tab *Einstellungen*, 5–100 %) und erreicht den Pager über die desired property `brightness` seines Device Twins, live und nach jedem Verbinden. Der Pager speichert den letzten Wert im Flash (NVS-Namespace `display`) und startet damit auch ohne WLAN. Standard: `BRIGHTNESS_DEFAULT` (60 %) in `src/display.h`.

PlatformIO-Umgebung: `board = esp32-c3-devkitm-1`, `framework = arduino`, Build-Flags `ARDUINO_USB_MODE=1` und `ARDUINO_USB_CDC_ON_BOOT=1` für den Serial Monitor über USB-C.
