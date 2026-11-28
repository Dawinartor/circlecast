// Pinbelegung ESP32-C3 SuperMini -> GC9A01 (siehe Pinout-Dokumentation)
#pragma once

constexpr int PIN_SCLK = 4;   // Display SCL (SPI-Takt)
constexpr int PIN_MOSI = 6;   // Display SDA (SPI-Daten)
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BTN  = 9;   // BOOT-Taster: kurz = quittieren, 5 s = Setup
