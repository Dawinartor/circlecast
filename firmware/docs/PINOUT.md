# Pinout and wiring

**English** · [Deutsch](PINOUT.de.md)

## Overview

A CircleCast pager is an ESP32-C3 SuperMini and a round GC9A01 display, connected via SPI. The firmware supports two display modules: the 8-pin module with a backlight pin (recommended) and the older 7-pin module without one.

| Part | Details |
| --- | --- |
| Microcontroller | ESP32-C3 SuperMini, USB-C (USB-JTAG/serial, VID:PID 303A:1001), 2.4 GHz Wi-Fi only |
| Display | 1.28″ round TFT, GC9A01 controller, 240 × 240 pixels, SPI, 8 pins (with `BLK`) or 7 pins |
| Power | 3.3 V from the ESP32 pin `3.3`, ESP32 powered via USB-C |
| Controls | BOOT button on the ESP32 (GPIO 9): short = acknowledge message, hold 2 s = send QR / back, hold 8 s = setup |

## Display modules

Both modules use the same controller and the same ESP32 pins, but **the pin order on the board is different**. Always connect by the label printed on the board, never by position or by copying the wiring of another module.

| Position | 8-pin module (with backlight) | 7-pin module |
| --- | --- | --- |
| 1 | GND | VCC |
| 2 | VCC | GND |
| 3 | SCL | SCL |
| 4 | SDA | SDA |
| 5 | RES | DC |
| 6 | DC | CS |
| 7 | CS | RST |
| 8 | BLK | – |

`RES` and `RST` are the same signal (reset). Other sellers may use yet another order, so check the labels on your board even if it looks like one of these.

| | 8-pin module | 7-pin module |
| --- | --- | --- |
| Supply | 3–5 V (voltage regulator on the board) | 3.3 V only |
| Backlight | `BLK` on GPIO 5, brightness set by the firmware | always on, full brightness |
| Board | about 38 × 45.5 mm, 4 mounting holes | smaller, round with a tab |

## Wiring display → ESP32-C3

Despite their names, the display's `SDA` and `SCL` pins are SPI lines, not I2C.

| Display pin | Function | ESP32-C3 pin | Wire color |
| --- | --- | --- | --- |
| VCC | power | 3.3 | red |
| GND | ground | G | green |
| SCL | SPI clock (SCLK) | GPIO 4 | yellow |
| SDA | SPI data (MOSI) | GPIO 6 | orange |
| RES / RST | reset | GPIO 3 | blue |
| DC | data/command | GPIO 10 | black |
| CS | chip select | GPIO 7 | purple |
| BLK | backlight (PWM), 8-pin module only | GPIO 5 | pink |

The wire colors are a suggestion that matches the diagram below. Any colors work as long as each display pin reaches the right ESP32 pin.

## Color pinout

![Pinout: 8-pin GC9A01 display and ESP32-C3 SuperMini](pinout.png)

Each color is one wire: the display pin and the ESP32 pin with the same color belong together. Hollow circles on the ESP32 are not connected. With the 7-pin module, leave out the pink `BLK` wire and follow the labels on its board.

The diagram is generated in English and German (run from `firmware/`):

```bash
python3 tools/make_pinout.py docs/pinout.svg
python3 tools/make_pinout.py docs/pinout.de.svg de
rsvg-convert -z 2 docs/pinout.svg -o docs/pinout.png
rsvg-convert -z 2 docs/pinout.de.svg -o docs/pinout.de.png
```

## ESP32-C3 SuperMini pin map

8 of the 16 pins are used (7 with the 7-pin module), GPIO 0 and 1 are free for extensions. Positions count from the USB-C end.

**Row A (ends with "0")**

| Pos. | Pin | Used for | Status |
| --- | --- | --- | --- |
| 1 | 5V | – | leave free |
| 2 | G | display GND | used |
| 3 | 3.3 | display VCC | used |
| 4 | GPIO 4 | display SCL (SPI clock) | used |
| 5 | GPIO 3 | display RES/RST | used |
| 6 | GPIO 2 | – | reserved (strapping pin) |
| 7 | GPIO 1 | – | free |
| 8 | GPIO 0 | – | free |

**Row B (ends with "21")**

| Pos. | Pin | Used for | Status |
| --- | --- | --- | --- |
| 1 | GPIO 5 | display BLK (backlight PWM) | used (8-pin module) |
| 2 | GPIO 6 | display SDA (SPI data) | used |
| 3 | GPIO 7 | display CS | used |
| 4 | GPIO 8 | onboard LED | reserved (strapping pin) |
| 5 | GPIO 9 | BOOT button | reserved (strapping pin) |
| 6 | GPIO 10 | display DC | used |
| 7 | GPIO 20 | UART RX | reserved |
| 8 | GPIO 21 | UART TX | reserved |

## Build notes

- **Power:** display VCC goes to `3.3`. The 8-pin module also accepts `5V`, the 7-pin module does not.
- **Check GND and VCC before plugging in USB.** Reversed, they short the 3.3 V supply: the ESP32 doesn't start and its USB port disappears from the computer.
- **Breadboard:** the two pin rows of the ESP32 must sit on different sides of the center channel, otherwise opposite pins are shorted.
- **Strapping pins GPIO 2, 8, 9:** they select the boot mode at power-up. Don't connect anything that pulls them to a fixed level at startup.
- **Backlight:** the 8-pin module has a pull-up on `BLK`, so the backlight is on when `BLK` is not connected. On GPIO 5, the firmware sets the brightness. Firmware with backlight control runs unchanged on the 7-pin module: GPIO 5 just stays unconnected.
- **Wi-Fi:** 2.4 GHz only. Many SuperMini boards need reduced transmit power (`WiFi.setTxPower(WIFI_POWER_8_5dBm)`, already set in the firmware), otherwise the connection fails.
- **Upload problems:** hold BOOT, press RST briefly, release BOOT. Close the serial monitor first.

## Troubleshooting the wiring

| Symptom | Cause and fix |
| --- | --- |
| ESP32 not found on USB once the display is connected, found without it | GND and VCC reversed, or a short on the breadboard. Unplug, check both against the board labels. |
| Display lit but no picture | Backlight works, data lines are wrong. Usually `RES`, `DC` and `CS` are shifted because the wiring of the other module was copied. Rewire by label. |
| Display dark, picture visible from the side | Backlight off: `BLK` is connected but nothing drives it, or the module switches the backlight on LOW (set `l.invert = true` in `src/display.h`). |
| Old 7-pin module works, new module doesn't | Not the firmware. Check the wiring of the new module by label. |

## Software configuration

The pins are defined in `src/pins.h`. The display library is LovyanGFX, because TFT_eSPI crashes in `tft.init()` on the ESP32-C3 with Arduino core 3.x.

```cpp
constexpr int PIN_SCLK = 4;   // display SCL (SPI clock)
constexpr int PIN_MOSI = 6;   // display SDA (SPI data)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BL   = 5;   // display BL/BLK (backlight, PWM). Unused on 7-pin modules
constexpr int PIN_BTN  = 9;   // BOOT button
```

Panel settings in LovyanGFX (`src/display.h`): `Panel_GC9A01`, `SPI2_HOST`, SPI mode 0, 40 MHz, 240 × 240, `invert = true`. RGB color order is confirmed.

Backlight: `Light_PWM` on `PIN_BL`, 12 kHz. The brightness is set on the send page (tab *Einstellungen*, 5–100 %) and reaches the pager through the desired property `brightness` of its device twin, live and after every connect. The pager keeps the last value in flash (NVS namespace `display`), so it starts with it even without Wi-Fi. Default: `BRIGHTNESS_DEFAULT` (60 %) in `src/display.h`.

PlatformIO environment: `board = esp32-c3-devkitm-1`, `framework = arduino`, build flags `ARDUINO_USB_MODE=1` and `ARDUINO_USB_CDC_ON_BOOT=1` for the serial monitor over USB-C.
