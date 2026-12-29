// Display: round GC9A01 240x240 via LovyanGFX, text layout for the circle
#pragma once

#include <Arduino.h>
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "pins.h"
#include "errors.h"
#include "circle_mark.h"

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_GC9A01 _panel;
  lgfx::Bus_SPI _bus;
  lgfx::Light_PWM _light;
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

    // Backlight via PWM. On modules without a BL pin GPIO 5 stays unconnected: no effect, no harm
    auto l = _light.config();
    l.pin_bl      = PIN_BL;
    l.invert      = false;   // true if the display is dark at high brightness
    l.freq        = 12000;
    l.pwm_channel = 0;
    _light.config(l);
    _panel.setLight(&_light);

    setPanel(&_panel);
  }
};

extern LGFX tft;

// Backlight in percent (5-100). Set from the send page via the device twin, kept in flash.
constexpr uint8_t BRIGHTNESS_MIN     = 5;
constexpr uint8_t BRIGHTNESS_DEFAULT = 60;
uint8_t loadBrightness();                  // stored value, or the default
void applyBrightness(uint8_t percent);    // sets the backlight and stores the value if it changed

// Rotation in 90° steps (Patch 89c, v0.8.1): 0, 90, 180 or 270 degrees clockwise, set from the
// send page via the device twin ("rotation"), kept in flash (lib/display_logic/rotation.h)
void initRotation();                      // at boot, right after tft.init(): the stored rotation
bool applyRotation(int degrees);          // true if it changed (then redraw the screen); stores it

void showMessage(const String& text);                 // message, 20 px, falls back to 14 px
void showStatus(const String& text);                  // grey status line, 14 px
void showInfo(const String& text);                    // white hint, 14 px ('\n' = new line)
void showError(const PagerError& e, const String& detail = "");   // "Fehler Exx" in red, message, hint (see errors.h)
void showSetupQr(const String& qrText);               // QR code for the setup access point
void showCircleMessage(const String& text, bool own = false, const CircleMark& circle = CircleMark(), const VaultMark& vault = VaultMark(), const VaultMark* before = nullptr);   // circle message; own = sent by this pager (teal dot on top); another circle: its tag at the bottom and a thin ring in its colour; a channel (v0.8.0): feed symbol and tag, no ring; a secret message (v0.10.0): a line per cable on the edge, letters in the colour of their cable; before: what was shown until now, the lines of new cables grow (v0.10.1)
bool showPicture(const uint8_t* jpeg, size_t size, const CircleMark& circle = CircleMark());   // a picture (v0.9.0) over the whole display, no dot; another circle: the thin ring in its colour. false = not a readable JPEG
void showSendQr(const String& url);
void showQueued();                                    // confirmation after sending from the QR
void showAnnouncement(const String& text, const CircleMark& circle = CircleMark());   // instant announcement: amber header and countdown ring; another circle: its tag at the bottom
int drawTextLine20(const String& text, int y, uint16_t color, int padding = 0);   // one centered line, 20 px; padding overdraws that width; returns the text width
int drawTextLine14(const String& text, int y, uint16_t color, int padding = 0);   // the same in 14 px (countdown label in the standby)
void drawAnnouncementProgress(float remaining);       // 1.0 = full ring, 0.0 = empty                   // QR code to the send page
