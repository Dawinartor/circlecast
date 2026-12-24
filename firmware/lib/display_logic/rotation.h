// Display rotation in 90° steps (Patch 89c, v0.8.1): a display mounted the wrong way round or
// sideways is turned in software. Set on the send page (desired property "rotation": 0, 90, 180
// or 270 degrees, clockwise), kept in flash. The panel turns itself in these steps, which costs
// no memory; other angles would need the whole picture drawn in RAM first.
#pragma once

namespace rotation {

// Steps for LovyanGFX setRotation (0-3) from degrees; -1 if not 0, 90, 180 or 270
constexpr int stepsOf(int degrees) {
  return degrees == 0 ? 0 : degrees == 90 ? 1 : degrees == 180 ? 2 : degrees == 270 ? 3 : -1;
}

constexpr int degreesOf(int steps) { return (steps & 3) * 90; }

}  // namespace rotation
