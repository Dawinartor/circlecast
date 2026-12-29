// Drawing the growth rings (v0.11.0), the same picture as on the phone (backend/src/web/shared/rings.js).
// Neither style needs a picture in memory (240 x 240 x 16 bit = 115 KB don't fit in one piece):
//   rings  every stroke goes straight to the display, smoothed against the black behind it
//   wave   is worked out pixel by pixel, one line at a time, from a table of angles (14 KB)
// Both hand finished pixels (RGB565) to a callback. Plain C++, tested on the computer.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <vector>

namespace rings {

enum class Span : uint8_t { Week, Month, Year, Total };

// count pixels from (x, y) to the right
using Pixels = void (*)(void* context, int x, int y, int count, const uint16_t* pixels);

constexpr uint32_t AMBER = 0xEF9F27;
constexpr uint32_t TEAL = 0x1D9E75;

uint16_t rgb565(uint32_t rgb, int alpha = 256);   // alpha 0-256 over black
uint32_t shade(int i, int n);                     // colour of ring i of n, dark teal inside to light teal

// Ring i of n: radius, half the length of a stroke, its width when there is room for it
struct Geometry { float r, h, w; };
Geometry geometry(Span span, int n, int i);
float strokeWidth(const Geometry& g, int strokes);

// One stroke with round ends. turn: 0-65535 = once around, 0 = top, clockwise
// solid: SOLID_BYTES, zeroed before the first stroke; keeps the soft edge of one stroke from darkening
// its neighbour. nullptr: drawn without
constexpr int SOLID_BYTES = 240 * 240 / 8;
void drawStroke(const Geometry& g, float width, uint16_t turn, uint32_t color, int alpha, uint8_t* solid, Pixels out, void* context);

// base64 of little-endian 16 bit numbers -> turns (empty if it isn't that)
std::vector<uint16_t> readTurns(const char* base64);

float ease(float v);                              // 0-1 -> 0-1, fast first

class Wave {
public:
  static constexpr int STEPS = 1024;              // angles once around
  static constexpr int INNER = 61;                // nothing is drawn closer to the middle, the words are there
  static constexpr int OUTER = 117;

  // bars: messages per day, month or quarter, 0 at the top. false = no memory, or nothing to show
  bool begin(const std::vector<uint16_t>& bars);
  void end();
  // One frame, seconds since it began to grow
  void draw(float seconds, Pixels out, void* context);
  // How far it swings out at this angle, 0 to 1
  float swing(int step) const { return swing_ ? swing_[step & (STEPS - 1)] / 4096.0f : 0; }

private:
  struct Line { std::unique_ptr<uint16_t[]> r; std::unique_ptr<uint8_t[]> steep; };   // 1/16 pixel; 1/16, 16 = along the circle
  std::unique_ptr<uint8_t[]> angle_;              // a quarter of the display, 0-255
  std::unique_ptr<uint16_t[]> swing_;
  Line lines_[3];                                 // from outside to inside
  int peak_ = 0;
};

}  // namespace rings
