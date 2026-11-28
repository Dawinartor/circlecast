// Display: GC9A01 rund 240x240 über LovyanGFX, Textlayout für den Kreis
#pragma once

#include <Arduino.h>
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "pins.h"

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_GC9A01 _panel;
  lgfx::Bus_SPI _bus;
public:
  LGFX() {
    auto b = _bus.config();
    b.spi_host   = SPI2_HOST;
    b.spi_mode   = 0;
    b.freq_write = 40000000;
    b.pin_sclk   = PIN_SCLK;
    b.pin_mosi   = PIN_MOSI;
    b.pin_miso   = -1;
    b.pin_dc     = PIN_DC;
    _bus.config(b);
    _panel.setBus(&_bus);

    auto p = _panel.config();
    p.pin_cs       = PIN_CS;
    p.pin_rst      = PIN_RST;
    p.panel_width  = 240;
    p.panel_height = 240;
    p.invert       = true;
    _panel.config(p);
    setPanel(&_panel);
  }
};

extern LGFX tft;

void showMessage(const String& text);                 // Nachricht, 20 px, Fallback 14 px
void showStatus(const String& text);                  // Statuszeile grau, 14 px
void showInfo(const String& text);                    // Hinweis weiß, 14 px ('\n' = neue Zeile)
void showSetupQr(const String& qrText);               // QR-Code für das Setup-WLAN
void showMessageFrom(const String& from, const String& text);   // Nachricht mit Absender oben
void showSendQr(const String& url);                   // QR-Code zur Sende-Seite
