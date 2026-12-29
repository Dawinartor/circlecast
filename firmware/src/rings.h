// Growth rings ("Jahresringe", v0.11.0): how many messages appeared in the circle this week, month,
// year or altogether, for 90 seconds, usually right before the quiet hours.
//
// Desired property (device twin), chosen on the send page:
//   "rings" {"week":"w6@night","month":"off","year":"off","total":"off"}   rules: lib/rings_logic/rings_schedule.h
// It is kept in flash. The picture itself comes over HTTPS a few minutes before
// (GET /api/device/rings?for=pager), ready to draw, with the words in the language of the person and
// the style. So nothing of this counts as an IoT Hub message except saving the setting.
#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

void ringsBegin();                                 // loads the rules
void applyRingsSettings(JsonVariantConst desired); // "rings"

// What should be on screen now or soon, checked about once a second
struct RingsPlan {
  bool today = false;       // something runs today
  int span = 0;             // 0-3
  long day = 0;             // tells one day from the next
  long untilStart = 0;      // seconds, negative = should be running
};
RingsPlan ringsPlan(int quietFrom, int quietUntil);

// Downloads the picture into memory. "" or what went wrong. Blocks for a few seconds, like a picture
String ringsLoad(int span, const String& deviceId, const String& token);
bool ringsLoaded(int span);
bool ringsEmpty();          // loaded, but no message in that time

bool ringsShow();           // clears the screen and starts growing; false = nothing loaded
void ringsTick();           // draws the next bit; call often
void ringsFree();           // forgets the picture
