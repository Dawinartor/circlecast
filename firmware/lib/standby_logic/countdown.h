// Countdown in the standby (Patch 74): the moderator sets a label and a date for the circle,
// the pager counts the days itself from its local date (Europe/Berlin, the standby's time zone).
// Plain C++ without Arduino, so it runs in the native tests (pio test -e native).
#pragma once

#include <cstddef>

namespace countdown {

constexpr int MAX_DAYS = 999;   // longest value line "noch 999 Tage" (same as COUNTDOWN_MAX_DAYS in circle-layout.js)

// "YYYY-MM-DD" -> year, month, day; false for anything else or an impossible date
bool parseDate(const char* text, int& year, int& month, int& day);

// Days since 1970-01-01 of a calendar date (proleptic Gregorian, no time zone involved)
long dayNumber(int year, int month, int day);

// Days from today (local calendar date) to the target "YYYY-MM-DD": 0 = today, negative = past.
// false: no valid target.
bool daysUntil(const char* target, int todayYear, int todayMonth, int todayDay, int& days);

// Value line as shown on the pager and in the app: "heute", "noch 1 Tag", "noch 12 Tage".
// false: the date has passed, the countdown is hidden (the standby lays out without it).
bool valueText(int days, char* out, size_t size);

}  // namespace countdown
