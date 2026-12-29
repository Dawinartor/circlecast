// When the growth rings come on by themselves (v0.11.0). The backend writes one rule per span into the
// twin, so the pager needs no idea of what "start day" or "first day after" means:
//   "w6@night"     every Sunday, right before the quiet hours (weekdays 0 = Monday to 6 = Sunday)
//   "w4@1140"      every Friday at minute 1140 of the day (19:00)
//   "ml@night"     the last day of every month      "m1@1140"      the first
//   "y12-31@night" every 31 December
//   "off"          not at all
// Plain C++ without Arduino, tested on the computer (pio test -e native).
#pragma once

namespace rings {

constexpr int SPANS = 4;                 // week, month, year, total: a later one wins on the same day
constexpr int RUN_SECONDS = 90;
constexpr int NIGHT = -1;                // minute: ends when the quiet hours begin

struct Rule {
  char kind = 0;                         // 0 = off, 'w', 'm' or 'y'
  int a = 0;                             // weekday | 1 = first, 0 = last | month
  int b = 0;                             // day (kind 'y')
  int minute = NIGHT;
};

// false: not a rule (then "out" is off)
bool parseRule(const char* text, Rule& out);

// month 1-12, day 1-31
bool onDay(const Rule& rule, int year, int month, int day);

// Second of the day it starts at, -1 = never (before the quiet hours while there are none)
int startSecond(const Rule& rule, int quietFrom, int quietUntil);

struct Run {
  int span = -1;
  int start = -1;                        // second of the day
};
// What runs on this day: the longest span that is due, only one a day. false = nothing
bool runOn(const Rule (&rules)[SPANS], int year, int month, int day, int quietFrom, int quietUntil, Run& out);

}  // namespace rings
