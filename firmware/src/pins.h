// Pin mapping ESP32-C3 SuperMini -> GC9A01 (see pinout docs)
#pragma once

constexpr int PIN_SCLK = 4;   // display SCL (SPI clock)
constexpr int PIN_MOSI = 6;   // display SDA (SPI data)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BL   = 5;   // display BL/BLK (backlight, PWM). Unused on 7-pin modules
constexpr int PIN_BTN  = 9;   // BOOT button: short = acknowledge, 2 s = send QR / back, 8 s = setup
