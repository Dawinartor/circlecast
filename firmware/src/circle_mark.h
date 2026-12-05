// Circle of a message on a pager that receives all circles (the operator's own pager, "listener").
// Messages of its own circle carry no mark; those of other circles show the circle's tag and
// colour, so the operator sees at a glance where a message comes from.
#pragma once

#include <Arduino.h>

struct CircleMark {
  bool foreign = false;   // message of another circle
  String tag;             // short name, e.g. "TIC" (may be empty)
  uint32_t color = 0;     // 0xRRGGBB, 0 = none (shown in light grey)
};

// "#RRGGBB" -> 0xRRGGBB, 0 for anything else
inline uint32_t parseCircleColor(const char* hex) {
  if (!hex || hex[0] != '#' || strlen(hex) != 7) return 0;
  char* end = nullptr;
  uint32_t v = strtoul(hex + 1, &end, 16);
  return end && *end == '\0' ? v : 0;
}
