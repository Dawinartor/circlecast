// Standby during the quiet hours of the circle (QUIET_FROM / QUIET_UNTIL in the backend).
// The display shows any of logo, time and date (nothing at all = backlight off), at its own brightness
// (default 20 %). Messages that arrive meanwhile wait and appear when the quiet hours end.
//
// Desired properties (device twin):
//   "quiet"    {"from":22,"until":7,"tz":"CET-1CEST,M3.5.0,M10.5.0/3"}   set by the backend
//   "standby"  {"parts":["logo","clock","date"],"clock":"24h|24h-seconds|12h","date":"short|weekday|full",
//               "brightness":20}  chosen on the send page; date as 24.12. / Do, 24. Dez. / 24.12.2026.
//               Older twins only have "show":"logo|clock|both" instead of "parts".
// Both are kept in flash, so standby also works while the pager is offline.
#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

void standbyBegin();                              // loads the settings and sets the time zone (before NTP)
const char* standbyTimeZone();                    // POSIX time zone for configTzTime()
bool applyStandbySettings(JsonVariantConst desired);   // "quiet" and "standby"; true = something changed
bool standbyDue();                                // now within the quiet hours (false without a valid clock)
void standbyDraw();                               // whole standby screen, dims the backlight
void standbyTick();                               // redraws the time when it changes; call often
void standbyEnd();                                // backlight back to normal, screen cleared
