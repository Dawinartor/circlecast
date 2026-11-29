# Pinout and wiring

## Overview

A CircleCast pager is an ESP32-C3 SuperMini and a round GC9A01 display, connected via SPI with 7 wires.

| Part | Details |
| --- | --- |
| Microcontroller | ESP32-C3 SuperMini, USB-C (USB-JTAG/serial, VID:PID 303A:1001), 2.4 GHz Wi-Fi only |
| Display | 1.28″ round TFT, GC9A01 controller, 240 × 240 pixels, SPI, 7 pins (RST, CS, DC, SDA, SCL, GND, VCC) |
| Power | 3.3 V from the ESP32 pin `3.3`, ESP32 powered via USB-C |
| Controls | BOOT button on the ESP32 (GPIO 9): short = acknowledge message, hold 2 s = send QR / back, hold 8 s = setup |

## Wiring display → ESP32-C3

All seven display pins go straight to the ESP32. Despite their names, the display's `SDA` and `SCL` pins are SPI lines, not I2C.

| Display pin | Function | ESP32-C3 pin | Wire color |
| --- | --- | --- | --- |
| VCC | power 3.3 V | 3.3 | red |
| GND | ground | G | green |
| SCL | SPI clock (SCLK) | GPIO 4 | yellow |
| SDA | SPI data (MOSI) | GPIO 6 | orange |
| CS | chip select | GPIO 7 | purple |
| DC | data/command | GPIO 10 | black |
| RST | reset | GPIO 3 | blue |

## Color pinout

![Pinout: GC9A01 display and ESP32-C3 SuperMini](pinout.png)

Each color is one wire: the display pin and the ESP32 pin with the same color belong together. Hollow circles on the ESP32 are not connected.

## ESP32-C3 SuperMini pin map

7 of the 16 pins are used, GPIO 0, 1 and 5 are free for extensions. Positions count from the USB-C end.

**Row A (ends with "0")**

| Pos. | Pin | Used for | Status |
| --- | --- | --- | --- |
| 1 | 5V | – | leave free (not for the display) |
| 2 | G | display GND | used |
| 3 | 3.3 | display VCC | used |
| 4 | GPIO 4 | display SCL (SPI clock) | used |
| 5 | GPIO 3 | display RST | used |
| 6 | GPIO 2 | – | reserved (strapping pin) |
| 7 | GPIO 1 | – | free |
| 8 | GPIO 0 | – | free |

**Row B (ends with "21")**

| Pos. | Pin | Used for | Status |
| --- | --- | --- | --- |
| 1 | GPIO 5 | – | free (planned: backlight PWM) |
| 2 | GPIO 6 | display SDA (SPI data) | used |
| 3 | GPIO 7 | display CS | used |
| 4 | GPIO 8 | onboard LED | reserved (strapping pin) |
| 5 | GPIO 9 | BOOT button | reserved (strapping pin) |
| 6 | GPIO 10 | display DC | used |
| 7 | GPIO 20 | UART RX | reserved |
| 8 | GPIO 21 | UART TX | reserved |

## Build notes

- **3.3 V only:** display VCC goes to `3.3`, never to `5V`.
- **Breadboard:** the two pin rows of the ESP32 must sit on different sides of the center channel, otherwise opposite pins are shorted.
- **Strapping pins GPIO 2, 8, 9:** they select the boot mode at power-up. Don't connect anything that pulls them to a fixed level at startup.
- **Backlight:** the 7-pin module has no BL pin, the backlight is always on. Modules with an 8th `BL` pin allow brightness control later (planned on GPIO 5 via PWM); until then connect `BL` to 3.3 V.
- **Wi-Fi:** 2.4 GHz only. Many SuperMini boards need reduced transmit power (`WiFi.setTxPower(WIFI_POWER_8_5dBm)`, already set in the firmware), otherwise the connection fails.
- **Upload problems:** hold BOOT, press RST briefly, release BOOT. Close the serial monitor first.

## Software configuration

The pins are defined in `src/pins.h`. The display library is LovyanGFX, because TFT_eSPI crashes in `tft.init()` on the ESP32-C3 with Arduino core 3.x.

```cpp
constexpr int PIN_SCLK = 4;   // display SCL (SPI clock)
constexpr int PIN_MOSI = 6;   // display SDA (SPI data)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BTN  = 9;   // BOOT button
```

Panel settings in LovyanGFX (`src/display.h`): `Panel_GC9A01`, `SPI2_HOST`, SPI mode 0, 40 MHz, 240 × 240, `invert = true`. RGB color order is confirmed.

PlatformIO environment: `board = esp32-c3-devkitm-1`, `framework = arduino`, build flags `ARDUINO_USB_MODE=1` and `ARDUINO_USB_CDC_ON_BOOT=1` for the serial monitor over USB-C.
