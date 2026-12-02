// Errors on the pager display: one look for all of them, each with a code.
// Documented in docs/ERRORS.md (keep both in step when adding or changing one).
//
// Screen: "Fehler E31" in red at the top, the message in the middle (plus a detail line,
// e.g. the Wi-Fi name), and what happens next or what to do at the bottom.
// Codes by area: E1x Wi-Fi and time, E2x pairing, E3x IoT Hub, E4x update, E5x display.
#pragma once

#include <Arduino.h>

struct PagerError {
  uint8_t code;
  const char* text;   // what went wrong (German, shown on the display)
  const char* hint;   // what happens next or what to do (bottom line, max. 18 characters)
};

namespace Err {
  constexpr const char* SETUP_HINT = "BOOT 8 s = Setup";

  constexpr PagerError WIFI_UNREACHABLE  {10, "WLAN nicht erreichbar",       SETUP_HINT};
  constexpr PagerError NO_TIME           {11, "Keine Uhrzeit",               "Versuche weiter"};
  constexpr PagerError PIN_REJECTED      {20, "PIN abgelehnt",               SETUP_HINT};
  constexpr PagerError PIN_REJECTED_KEPT {21, "PIN abgelehnt",               "Bleibt gekoppelt"};
  constexpr PagerError CLAIM_FAILED      {22, "Kopplung nicht möglich",      "Nochmal in 30 s"};
  constexpr PagerError NO_CREDENTIALS    {23, "Keine Zugangsdaten",          SETUP_HINT};
  constexpr PagerError HUB_REJECTED      {30, "IoT Hub lehnt Zugang ab",     SETUP_HINT};
  constexpr PagerError HUB_UNREACHABLE   {31, "IoT Hub nicht erreichbar",    "Nochmal in 5 s"};
  constexpr PagerError UPDATE_FAILED     {40, "Update fehlgeschlagen",       "Alte Version aktiv"};
  constexpr PagerError MESSAGE_TOO_LONG  {50, "Nachricht zu lang",           ""};
}
