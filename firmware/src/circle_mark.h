// Circle of a message on a pager that receives all circles (the operator's own pager, "listener").
// Messages of its own circle carry no mark; those of other circles show the circle's tag and
// colour, so the operator sees at a glance where a message comes from. A channel message
// (Patch 79) shows the channel's tag and colour with a feed symbol instead, and no ring.
#pragma once

#include <Arduino.h>

struct CircleMark {
  bool foreign = false;   // message of another circle, or of a channel (then channel is set too)
  bool channel = false;   // message of a channel (v0.8.0): feed symbol before the tag, no ring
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
