// Feed symbol before a channel's tag at the bottom of a channel message (Patch 79, v0.8.0):
// a dot and two quarter rings around the bottom-left corner of a SIZE px box, GAP px to the tag.
// The same values as FEED_ICON in backend/src/web/shared/circle-layout.js (a backend test
// compares them), so the preview on the pages looks like the pager.
#pragma once

namespace feed_icon {

constexpr int SIZE = 12;
constexpr int GAP = 5;
constexpr float DOT_X = 2.5f, DOT_Y = 9.5f, DOT_R = 2.0f;   // dot, from the box's top-left corner
constexpr int ARC1_IN = 5, ARC1_OUT = 7;                    // rings around the bottom-left corner
constexpr int ARC2_IN = 9, ARC2_OUT = 11;

// Width of symbol and tag together (tagWidth 0: the symbol alone)
constexpr int width(int tagWidth) { return SIZE + (tagWidth > 0 ? GAP + tagWidth : 0); }

// Left edge of the box when symbol and tag are centred together on x = center
// (circle-layout.js: Math.round(120 - width / 2), the same for whole widths)
constexpr int startX(int tagWidth, int center = 120) { return center - width(tagWidth) / 2; }

}  // namespace feed_icon
