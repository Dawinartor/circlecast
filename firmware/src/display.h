// Display: round GC9A01 240x240 via LovyanGFX, text layout for the circle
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

void showMessage(const String& text);                 // message, 20 px, falls back to 14 px
void showStatus(const String& text);                  // grey status line, 14 px
void showInfo(const String& text);                    // white hint, 14 px ('\n' = new line)
void showSetupQr(const String& qrText);               // QR code for the setup access point
void showMessageFrom(const String& from, const String& text, bool own = false);   // message with sender on top, own = sent by this pager
void showSendQr(const String& url);
void showQueued(const String& when);                  // confirmation after sending from the QR
void showAnnouncement(const String& text);           // instant announcement: amber header and countdown ring
void drawAnnouncementProgress(float remaining);       // 1.0 = full ring, 0.0 = empty                   // QR code to the send page
