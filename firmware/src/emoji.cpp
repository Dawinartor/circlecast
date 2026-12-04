#include "emoji.h"
#include "emoji/Emoji.h"
#ifndef EMOJI_HOST_TEST
#include "display.h"
#endif

static_assert(EMOJI_INLINE_20 == EMOJI_PX_20 && EMOJI_INLINE_14 == EMOJI_PX_14 && EMOJI_BIG == EMOJI_PX_BIG,
              "emoji.h sizes must match tools/make_emoji.py");

// Decodes one UTF-8 code point at i. Returns its length in bytes (0 = invalid or cut off)
static size_t decodeUtf8(const char* s, size_t len, size_t i, uint32_t* cp) {
  const uint8_t c = (uint8_t)s[i];
  size_t n;
  if (c < 0x80) { *cp = c; return 1; }
  else if ((c & 0xE0) == 0xC0) { n = 2; *cp = c & 0x1F; }
  else if ((c & 0xF0) == 0xE0) { n = 3; *cp = c & 0x0F; }
  else if ((c & 0xF8) == 0xF0) { n = 4; *cp = c & 0x07; }
  else return 0;
  if (i + n > len) return 0;
  for (size_t k = 1; k < n; k++) {
    const uint8_t b = (uint8_t)s[i + k];
    if ((b & 0xC0) != 0x80) return 0;
    *cp = (*cp << 6) | (b & 0x3F);
  }
  return n;
}

int emojiAt(const char* text, size_t len, size_t i, size_t* bytes) {
  if (i >= len || (uint8_t)text[i] < 0xE0) return -1;   // all of them are 3 or 4 bytes long
  uint32_t cp;
  size_t n = decodeUtf8(text, len, i, &cp);
  if (!n) return -1;
  for (int e = 0; e < EMOJI_COUNT; e++) {
    if (EMOJIS[e].codepoint != cp) continue;
    uint32_t next;
    size_t m = i + n < len ? decodeUtf8(text, len, i + n, &next) : 0;
    if (m && next == 0xFE0F) n += m;                    // ❤️ ☀️ ☕️ ⭕️ often come with it
    if (bytes) *bytes = n;
    return e;
  }
  return -1;
}

int emojiOnly(const char* text, size_t len) {
  size_t a = 0, b = len;
  while (a < b && (text[a] == ' ' || text[a] == '\n')) a++;
  while (b > a && (text[b - 1] == ' ' || text[b - 1] == '\n')) b--;
  size_t n;
  int e = emojiAt(text, b, a, &n);
  return e >= 0 && a + n == b ? e : -1;
}

// Feeds the run-length data pixel by pixel (format: see include/emoji/Emoji.h)
struct RleReader {
  const uint16_t* p;
  uint16_t left = 0;     // pixels left in the current run or literal block
  bool run = false;
  uint16_t next() {
    if (!left) {
      uint16_t t = *p++;
      run = t & 0x8000;
      left = t & 0x7FFF;
    }
    left--;
    return run ? (left ? *p : *p++) : *p++;
  }
};

#ifndef EMOJI_HOST_TEST
void drawEmoji(int index, int px, int x, int y) {
  if (index < 0 || index >= EMOJI_COUNT) return;
  const EmojiDef& d = EMOJIS[index];
  const EmojiImage& img = px == EMOJI_PX_BIG ? d.big : px == EMOJI_PX_14 ? d.px14 : d.px20;
  RleReader rle{img.rle};
  lgfx::rgb565_t row[EMOJI_PX_BIG];
  tft.startWrite();
  for (int r = 0; r < img.size; r++) {             // one row at a time: no large buffer in RAM
    for (int c = 0; c < img.size; c++) row[c] = rle.next();
    tft.pushImage(x, y + r, img.size, 1, row);
  }
  tft.endWrite();
}
#endif
