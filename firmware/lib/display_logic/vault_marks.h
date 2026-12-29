// A secret message on the pager (Patch 135, v0.10.0): its cables as lines on the edge (Patch 140,
// v0.10.1, before that dots), and whose cable a letter belongs to. The same as in backend/src/web/shared/circle-layout.js (vaultSeats,
// vaultArcs, vaultLetters); the text comes from the backend with noise for everything nobody may read yet.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>

namespace vault_marks {

// Places of the cables: 0 to 11, clockwise. Only their order counts
constexpr int PLACES = 12;
constexpr bool valid(int place) { return place >= 0 && place < PLACES; }

constexpr int MAX_CABLES = 8;
constexpr int LINE_R = 116;           // middle of a line from the middle of the display
constexpr int LINE_WIDTH = 5;
constexpr int GAP = 10;               // free degrees between two parts of the edge
constexpr int STUB = 10;              // degrees an open cable shows of its part
constexpr uint32_t NOISE = 0x8F8C82;  // letters nobody may read
constexpr uint32_t ASH = 0x5C5A52;    // burnt cables, and all of them once it is lost

enum Plug : uint8_t { OPEN = 0, RIGHT = 1, BURNT = 2 };

struct Cable { int8_t at; uint32_t color; uint8_t plug; };
struct Cables {
  int n = 0;
  Cable list[MAX_CABLES];
  // Plugged in or burnt: only grows, so an update with less is an older one
  int done() const { int d = 0; for (int i = 0; i < n; i++) d += list[i].plug != OPEN; return d; }
};

// "2:00B6E7:1,4:FF699C:0" -> place, colour and plug of every cable, in the order the letters belong
// to them. false = not readable, then the message shows without dots and colours
inline bool parse(const char* text, Cables& out) {
  out.n = 0;
  while (text && *text) {
    char* end = nullptr;
    const long at = strtol(text, &end, 10);
    if (end == text || *end != ':' || !valid(int(at)) || out.n == MAX_CABLES) { out.n = 0; return false; }
    const char* hex = end + 1;
    const uint32_t color = uint32_t(strtoul(hex, &end, 16));
    if (end - hex != 6 || *end != ':' || end[1] < '0' || end[1] > '2') { out.n = 0; return false; }
    out.list[out.n++] = Cable{int8_t(at), color, uint8_t(end[1] - '0')};
    text = end + 2;
    if (*text == ',') text++;
    else if (*text) { out.n = 0; return false; }
  }
  return out.n > 0;
}

// The line of a cable, in degrees: 0 = right, clockwise
struct Arc { float from, to; };
// The edge is shared out equally, clockwise from the top in the order of the places. A cable that is
// in fills its part, any other only shows the start of it
inline Arc arcOf(const Cables& c, int i, bool full) {
  int rank = 0;
  for (int j = 0; j < c.n; j++) rank += c.list[j].at < c.list[i].at || (c.list[j].at == c.list[i].at && j < i);
  const float part = 360.0f / c.n, from = 270 + part * rank + GAP / 2.0f;
  return Arc{from, from + (full ? part - GAP : float(STUB))};
}
// How much of a pixel the line covers, 0 to 1; dx, dy: from the middle of the display. Round ends
inline float coverage(const Arc& a, float dx, float dy) {
  constexpr float RAD = 3.14159265f / 180;
  const float r = sqrtf(dx * dx + dy * dy);
  float d = fabsf(r - LINE_R);
  const float reach = LINE_WIDTH / 2.0f + 0.5f;
  if (d >= reach) return 0;
  const float past = fmodf(atan2f(dy, dx) / RAD - a.from + 1080, 360);
  if (past > a.to - a.from) {
    const float x0 = dx - LINE_R * cosf(a.from * RAD), y0 = dy - LINE_R * sinf(a.from * RAD);
    const float x1 = dx - LINE_R * cosf(a.to * RAD), y1 = dy - LINE_R * sinf(a.to * RAD);
    d = sqrtf(fminf(x0 * x0 + y0 * y0, x1 * x1 + y1 * y1));
  }
  return fmaxf(0, fminf(1, reach - d));
}
// Whether the cable went in since the display showed "before"
inline bool isNew(const Cables& now, const Cables& before, int i) {
  return now.list[i].plug == RIGHT && i < before.n && before.list[i].at == now.list[i].at && before.list[i].plug == OPEN;
}

// Bytes of the UTF-8 character at s
inline size_t charBytes(const char* s) {
  const uint8_t c = uint8_t(*s);
  const size_t n = c < 0x80 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : 4;
  size_t have = 0;
  while (have < n && s[have]) have++;   // never past the end of a cut text
  return have;
}

// Goes through the text together with the lines that are drawn: the i-th character that is no space
// belongs to cable i % n. A hyphen the layout put in at the end of a line belongs to none.
class Letters {
public:
  Letters(const char* text, const Cables& cables) : p_(text), cables_(cables) {}
  // Colour of the next drawn character (n bytes at ch)
  uint32_t color(const char* ch, size_t n) {
    if (*ch == ' ' || !cables_.n) return NOISE;
    while (*p_ == ' ' || *p_ == '\n') p_++;
    if (strncmp(p_, ch, n) != 0) return NOISE;
    p_ += n;
    const Cable& c = cables_.list[i_++ % cables_.n];
    return c.plug == RIGHT ? c.color : NOISE;
  }
private:
  const char* p_;
  const Cables& cables_;
  int i_ = 0;
};

// "1764488400000-1764480000000-a1b2c3" -> "1764480000000-a1b2c3": the message without the time it was
// sent at. The end of a game comes as a new message (older firmware shows it then) with the same key.
inline const char* messageKey(const char* id) {
  const char* dash = id ? strchr(id, '-') : nullptr;
  return dash ? dash + 1 : "";
}
inline bool sameKey(const char* a, const char* b) {
  const char* k = messageKey(a);
  return *k && strcmp(k, messageKey(b)) == 0;
}

}  // namespace vault_marks
