#include "rings_draw.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <new>

namespace rings {

namespace {
constexpr float TAU = 6.28318531f;
constexpr int MIDDLE = 120;

uint32_t mix(uint32_t under, uint32_t over, int alpha) {   // alpha 0-256
  uint32_t out = 0;
  for (int s = 0; s <= 16; s += 8) {
    const int a = (under >> s) & 0xFF, b = (over >> s) & 0xFF;
    out |= uint32_t(a + ((b - a) * alpha >> 8)) << s;
  }
  return out;
}
}  // namespace

uint16_t rgb565(uint32_t rgb, int alpha) {
  if (alpha < 256) rgb = mix(0, rgb, alpha);
  return uint16_t((rgb >> 8 & 0xF800) | (rgb >> 5 & 0x07E0) | (rgb >> 3 & 0x001F));
}

uint32_t shade(int i, int n) {
  return mix(TEAL, 0x9BECCB, n > 1 ? i * 256 / (n - 1) : 128);
}

Geometry geometry(Span span, int n, int i) {
  if (span == Span::Week) return {60 + i * 9.0f, 3.8f, 6.0f};
  if (span == Span::Year) return {60 + i * 4.8f, 1.6f, 1.3f};
  const float step = 58.0f / n;
  return {56 + step * (i + 0.5f), std::min(14.0f, step * 0.34f), span == Span::Month ? 3.0f : 1.7f};
}

float strokeWidth(const Geometry& g, int strokes) {
  return strokes ? std::min(g.w, TAU * g.r / (strokes * 1.6f)) : g.w;
}

float ease(float v) {
  v = std::max(0.0f, std::min(1.0f, v));
  return 1 - (1 - v) * (1 - v) * (1 - v);
}

void drawStroke(const Geometry& g, float width, uint16_t turn, uint32_t color, int alpha, uint8_t* solid, Pixels out, void* context) {
  const float a = turn * (TAU / 65536.0f);
  const float ux = std::sin(a), uy = -std::cos(a);
  const float x0 = MIDDLE + (g.r - g.h) * ux, y0 = MIDDLE + (g.r - g.h) * uy;
  const float x1 = MIDDLE + (g.r + g.h) * ux, y1 = MIDDLE + (g.r + g.h) * uy;
  // At least one pixel wide, thinner ones only get darker
  const float half = std::max(width, 1.0f) / 2;
  const int full = int(alpha * std::min(width, 1.0f));
  const float reach = half + 0.5f;
  const int left = std::max(0, int(std::min(x0, x1) - reach)), right = std::min(239, int(std::max(x0, x1) + reach));
  const int top = std::max(0, int(std::min(y0, y1) - reach)), bottom = std::min(239, int(std::max(y0, y1) + reach));
  // From here on whole numbers: the ESP32-C3 has no floating point unit
  const int fx = int(ux * 1024), fy = int(uy * 1024), length = int(2 * g.h * 256);
  const int sx = int(x0 * 256), sy = int(y0 * 256), reach256 = int(reach * 256);
  uint16_t row[64];
  for (int y = top; y <= bottom; y++) {
    int first = 0, count = 0;
    for (int x = left; x <= right; x++) {
      const int dx = x * 256 + 128 - sx, dy = y * 256 + 128 - sy;
      const int along = (dx * fx + dy * fy) / 1024;
      int away;
      if (along >= 0 && along <= length) {
        away = std::abs(dx * fy - dy * fx) / 1024;
      } else {                                    // round end
        const int ex = along < 0 ? dx : dx - length * fx / 1024, ey = along < 0 ? dy : dy - length * fy / 1024;
        away = std::abs(ex) > reach256 || std::abs(ey) > reach256 ? reach256 : int(std::sqrt(float(ex * ex + ey * ey)));
      }
      const int cover = std::min(256, reach256 - away);
      bool draw = cover > 0;
      if (draw && solid) {
        uint8_t& bits = solid[(y * 240 + x) >> 3];
        const uint8_t bit = 1 << (x & 7);
        if (cover >= 128) bits |= bit;
        else draw = !(bits & bit);                // the edge of a neighbour
      }
      if (draw && count < 64) {
        if (!count) first = x;
        row[count++] = rgb565(color, full * cover >> 8);
      } else if (count) {
        out(context, first, y, count, row);
        count = 0;
      }
    }
    if (count) out(context, first, y, count, row);
  }
}

std::vector<uint16_t> readTurns(const char* base64) {
  std::vector<uint16_t> out;
  if (!base64) return out;
  uint32_t bits = 0;
  int have = 0, low = -1;
  for (const char* p = base64; *p && *p != '='; p++) {
    const char c = *p;
    int v;
    if (c >= 'A' && c <= 'Z') v = c - 'A';
    else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
    else if (c >= '0' && c <= '9') v = c - '0' + 52;
    else if (c == '+') v = 62;
    else if (c == '/') v = 63;
    else return {};
    bits = bits << 6 | uint32_t(v);
    have += 6;
    if (have < 8) continue;
    have -= 8;
    const int byte = bits >> have & 0xFF;
    if (low < 0) { low = byte; continue; }
    out.push_back(uint16_t(low | byte << 8));
    low = -1;
  }
  return out;
}

// ---------- The wave ----------
// Three closed lines around the middle: one swings out fully, the others by two and one thirds
namespace {
constexpr float BASE = 66;
constexpr float SWING[3] = {42, 28, 14};
constexpr float WOBBLE[3] = {1.2f, 1.6f, 2.0f};
constexpr int HALF_WIDTH[3] = {24, 16, 12};                    // 1/16 pixel
constexpr uint32_t LINE_COLOR[3] = {0x5FD3A8, TEAL, TEAL};
constexpr int LINE_ALPHA[3] = {256, 205, 180};
constexpr uint32_t FILL[4] = {0, 0x06221A, 0x0B3D2D, 0};       // outside, between the lines, inside
constexpr int DOT = 88;                                        // radius of the amber dot, 1/16 pixel
}  // namespace

bool Wave::begin(const std::vector<uint16_t>& bars) {
  end();
  const int n = int(bars.size());
  if (!n) return false;
  const int max = *std::max_element(bars.begin(), bars.end());
  if (!max) return false;
  const float low = *std::min_element(bars.begin(), bars.end()) * 0.7f;
  angle_.reset(new (std::nothrow) uint8_t[MIDDLE * MIDDLE]);
  swing_.reset(new (std::nothrow) uint16_t[STEPS]);
  bool ok = angle_ && swing_;
  for (Line& l : lines_) {
    l.r.reset(new (std::nothrow) uint16_t[STEPS]);
    l.steep.reset(new (std::nothrow) uint8_t[STEPS]);
    ok = ok && l.r && l.steep;
  }
  if (!ok) {
    end();
    return false;
  }
  for (int y = 0; y < MIDDLE; y++) {
    for (int x = 0; x < MIDDLE; x++) {
      const int away = x * x + y * y;
      const bool used = away >= (INNER - 2) * (INNER - 2) && away <= OUTER * OUTER;
      angle_[y * MIDDLE + x] = used ? uint8_t(std::min(255.0f, std::atan2(x + 0.5f, y + 0.5f) * (1024 / TAU))) : 0;
    }
  }
  for (int s = 0; s < STEPS; s++) {
    const float at = float(s) * n / STEPS;
    const int i = int(at);
    const float k = (1 - std::cos((at - i) * TAU / 2)) / 2;
    swing_[s] = uint16_t((bars[i] * (1 - k) + bars[(i + 1) % n] * k - low) / (max - low) * 4096 + 0.5f);
  }
  peak_ = int((std::max_element(bars.begin(), bars.end()) - bars.begin()) * STEPS / n);
  return true;
}

void Wave::end() {
  angle_.reset();
  swing_.reset();
  for (Line& l : lines_) { l.r.reset(); l.steep.reset(); }
}

void Wave::draw(float seconds, Pixels out, void* context) {
  if (!angle_) return;
  const float grown = ease(seconds / 3.2f);
  const int phase = int(std::fmod(seconds * 1.4f, TAU) * (STEPS / TAU));
  for (int j = 0; j < 3; j++) {
    const int swing = int(SWING[j] * grown * 16);
    // One wobble is a fifth of the way around: only that much sine is worked out
    int16_t sine[STEPS / 4 + 1];
    for (int s = 0; s <= STEPS / 4; s++) sine[s] = int16_t(std::sin(s * (TAU / STEPS)) * WOBBLE[j] * 16);
    uint16_t* r = lines_[j].r.get();
    for (int s = 0; s < STEPS; s++) {
      const int a = (5 * s + phase - 5 * STEPS / 4) & (STEPS - 1), q = a & (STEPS / 4 - 1);
      const int v = a & STEPS / 4 ? sine[STEPS / 4 - q] : sine[q];
      r[s] = uint16_t(int(BASE * 16) + (swing * swing_[s] >> 12) + (a & STEPS / 2 ? -v : v));
    }
    // Where the line runs outwards a pixel's distance along the radius is longer than the real one
    for (int s = 0; s < STEPS; s++) {
      const int rise = r[(s + 4) & (STEPS - 1)] - r[(s - 4) & (STEPS - 1)];
      const int along = r[s] * 50 / 1024;           // 8 steps of the circle: 8 * 2 pi / 1024
      const int slope = std::min(64, std::abs(rise) * 16 / std::max(1, along));
      lines_[j].steep[s] = uint8_t(slope < 4 ? 16 : int(std::sqrt(float(256 + slope * slope))));
    }
  }
  const float at = peak_ * (TAU / STEPS);
  const int dotX = int(std::sin(at) * lines_[0].r[peak_]), dotY = int(-std::cos(at) * lines_[0].r[peak_]);
  const int dotAlpha = int(256 * grown);

  uint16_t row[2 * MIDDLE];
  for (int y = MIDDLE - OUTER; y < MIDDLE + OUTER; y++) {
    const int dy = 2 * (y - MIDDLE) + 1;            // half pixels
    const int qy = y < MIDDLE ? MIDDLE - 1 - y : y - MIDDLE;
    int from = -1;
    for (int x = MIDDLE - OUTER; x <= MIDDLE + OUTER; x++) {
      const int dx = 2 * (x - MIDDLE) + 1;
      const int away = dx * dx + dy * dy;           // 4 r²
      if (away < 4 * INNER * INNER || away > 4 * OUTER * OUTER || x == MIDDLE + OUTER) {
        if (from >= 0) out(context, from, y, x - from, row + from);
        from = -1;
        continue;
      }
      if (from < 0) from = x;
      const int qx = x < MIDDLE ? MIDDLE - 1 - x : x - MIDDLE;
      const int a = angle_[qy * MIDDLE + qx];
      const int s = y < MIDDLE ? (x < MIDDLE ? 1023 - a : a) : (x < MIDDLE ? 512 + a : 511 - a);
      uint32_t color = 0;
      int side[3];                                  // distance to each line, 1/16 pixel, outside positive
      int zone = 0;
      for (int j = 0; j < 3; j++) {
        const int r = lines_[j].r[s];
        // (r² - R²) / 2R: no root needed, exact enough close to the line
        side[j] = (away * 64 - r * r) / (2 * r) * 16 / lines_[j].steep[s];
        if (side[j] < 0) zone = j + 1;
      }
      color = FILL[zone];
      for (int j = 0; j < 3; j++) {
        if (side[j] >= 0 && side[j] < 8 && j == zone) color = mix(FILL[zone], FILL[zone + 1], (8 - side[j]) * 16);
      }
      for (int j = 2; j >= 0; j--) {
        const int cover = HALF_WIDTH[j] + 8 - std::abs(side[j]);
        if (cover > 0) color = mix(color, LINE_COLOR[j], LINE_ALPHA[j] * std::min(16, cover) >> 4);
      }
      const int ex = dx * 8 - dotX, ey = dy * 8 - dotY;
      if (std::abs(ex) < DOT + 16 && std::abs(ey) < DOT + 16) {
        const int cover = (DOT * DOT - ex * ex - ey * ey) / (2 * DOT) + 8;
        if (cover > 0) color = mix(color, AMBER, dotAlpha * std::min(16, cover) >> 4);
      }
      row[x] = rgb565(color);
    }
  }
}

}  // namespace rings
