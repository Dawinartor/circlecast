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

// A secret message (v0.10.0, lib/display_logic/vault_marks.h). Its text is what may be read right now.
struct VaultMark {
  char state = 0;         // 0 = no secret message, 'o' open, 'c' cracked, 'l' lost
  String seats;           // "2:00B6E7:1,4:FF699C:0": place, colour and plug of every cable
  bool operator==(const VaultMark& v) const { return state == v.state && seats == v.seats; }
};

// "#RRGGBB" -> 0xRRGGBB, 0 for anything else
inline uint32_t parseCircleColor(const char* hex) {
  if (!hex || hex[0] != '#' || strlen(hex) != 7) return 0;
  char* end = nullptr;
  uint32_t v = strtoul(hex + 1, &end, 16);
  return end && *end == '\0' ? v : 0;
}
