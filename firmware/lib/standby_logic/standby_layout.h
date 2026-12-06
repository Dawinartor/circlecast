// Where the standby puts its text elements (Patch 74). The numbers are not written here: they
// come from STANDBY_LAYOUT in backend/src/web/shared/circle-layout.js, which the app and the send
// page use too. tools/standby_layout.py copies them into standby_layout_data.h before every build.
// Plain C++ without Arduino (native tests).
#pragma once

#include <cstdint>

// Text elements of the standby, as bits (the logo is the ring along the edge and takes no row)
enum StandbyText : uint8_t { TEXT_CLOCK = 1, TEXT_DATE = 2, TEXT_COUNTDOWN = 4 };

// Centre line (y) of each element, -1 = not shown; clockFont = largest clock font (48 or 32 px)
struct StandbyRow {
  int16_t clock;
  int16_t date;
  int16_t value;   // countdown: "noch 12 Tage" (20 px)
  int16_t label;   // countdown: its label (14 px)
  uint8_t clockFont;
};

#include "standby_layout_data.h"   // STANDBY_ROWS[8], index = StandbyText bits

// Row for the shown text elements (0 = none: an all -1 row)
inline const StandbyRow& standbyRow(uint8_t textBits) { return STANDBY_ROWS[textBits & 7]; }
