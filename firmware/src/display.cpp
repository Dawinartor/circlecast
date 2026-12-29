#include "display.h"
#include "feed_icon.h"
#include "rotation.h"
#include "vault_marks.h"
#include "logo.h"
#include "emoji.h"
#include <vector>
#include <Preferences.h>
#include "fonts/JetBrainsMono20.h"
#include "fonts/JetBrainsMono14.h"

LGFX tft;

// ---------- Backlight ----------
static uint8_t currentBrightness = 0;

static uint8_t clampBrightness(int percent) {
  return (uint8_t)constrain(percent, (int)BRIGHTNESS_MIN, 100);
}

uint8_t loadBrightness() {
  Preferences prefs;
  prefs.begin("display", true);   // own namespace: survives a setup reset
  uint8_t p = prefs.getUChar("bright", BRIGHTNESS_DEFAULT);
  prefs.end();
  return clampBrightness(p);
}

void applyBrightness(uint8_t percent) {
  percent = clampBrightness(percent);
  tft.setBrightness((uint8_t)((percent * 255 + 50) / 100));
  if (percent == currentBrightness) return;
  bool first = currentBrightness == 0;   // boot: value comes from flash, nothing to store
  currentBrightness = percent;
  if (first) return;
  Preferences prefs;
  prefs.begin("display", false);
  prefs.putUChar("bright", percent);
  prefs.end();
  Serial.printf("Brightness %u %%\n", percent);
}

// ---------- Rotation ----------
// The panel turns itself in 90° steps (LovyanGFX setRotation), nothing else changes: same
// 240 x 240, same drawing code. Stored as steps 0-3 next to the brightness.
static int currentRotation = 0;

void initRotation() {
  Preferences prefs;
  prefs.begin("display", true);
  currentRotation = prefs.getUChar("rot", 0) & 3;
  prefs.end();
  tft.setRotation(currentRotation);
  if (currentRotation) Serial.printf("Rotation %d degrees\n", rotation::degreesOf(currentRotation));
}

bool applyRotation(int degrees) {
  int steps = rotation::stepsOf(degrees);
  if (steps < 0 || steps == currentRotation) return false;
  currentRotation = steps;
  tft.setRotation(steps);
  Preferences prefs;
  prefs.begin("display", false);
  prefs.putUChar("rot", (uint8_t)steps);
  prefs.end();
  Serial.printf("Rotation %d degrees\n", degrees);
  return true;
}

// ---------- Text layout in the round display ----------
// Each line gets as much width as the circle allows at its height.
// Words that are too long are hyphenated. If the text doesn't fit in
// 20 px, it switches to 14 px. Font: JetBrains Mono (tools/make_vlw.py).
// The emojis are pictures two characters wide (emoji.h); one emoji alone is drawn big.
// backend/src/web/shared/circle-layout.js does the same for the preview and the length check.

static int emojiPx = EMOJI_INLINE_20;           // picture size that goes with the loaded font

// Width of text in the loaded font, an emoji counts as two characters
static int textWidthE(const String& s) {
  const int cell = tft.textWidth("00");
  int w = 0;
  String run;
  for (size_t i = 0; i < s.length();) {
    size_t n;
    if (emojiAt(s.c_str(), s.length(), i, &n) >= 0) { w += cell; i += n; continue; }
    run += s[i++];
  }
  return w + (run.length() ? tft.textWidth(run) : 0);
}

static uint16_t color565(uint32_t rgb) {
  return lgfx::color565((rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
}

// A secret message (v0.10.0): every letter in the colour of its cable. The font has one width.
static void drawLineVault(const String& line, int y, vault_marks::Letters& letters) {
  const int cell = tft.textWidth("00") / 2;
  int x = 120 - textWidthE(line) / 2;
  tft.setTextDatum(ML_DATUM);
  for (size_t i = 0; i < line.length();) {
    size_t n;
    const int e = emojiAt(line.c_str(), line.length(), i, &n);
    if (e < 0) n = vault_marks::charBytes(line.c_str() + i);
    const uint32_t color = letters.color(line.c_str() + i, n);
    if (e >= 0) {
      drawEmoji(e, emojiPx, x + (2 * cell - emojiPx) / 2, y - emojiPx / 2);
      x += 2 * cell;
    } else {
      tft.setTextColor(color565(color), TFT_BLACK);
      tft.drawString(line.substring(i, i + n), x, y);
      x += cell;
    }
    i += n;
  }
  tft.setTextDatum(MC_DATUM);
}

// Draws one line centered at x = 120, with the emojis as pictures
static void drawLineE(const String& line, int y) {
  bool plain = true;
  for (size_t i = 0; i < line.length() && plain; i++) plain = emojiAt(line.c_str(), line.length(), i, nullptr) < 0;
  if (plain) { tft.drawString(line, 120, y); return; }

  const int cell = tft.textWidth("00");
  int x = 120 - textWidthE(line) / 2;
  tft.setTextDatum(ML_DATUM);
  String run;
  auto flush = [&]() {
    if (!run.length()) return;
    tft.drawString(run, x, y);
    x += tft.textWidth(run);
    run = "";
  };
  for (size_t i = 0; i < line.length();) {
    size_t n;
    int e = emojiAt(line.c_str(), line.length(), i, &n);
    if (e < 0) { run += line[i++]; continue; }
    flush();
    drawEmoji(e, emojiPx, x + (cell - emojiPx) / 2, y - emojiPx / 2);
    x += cell;
    i += n;
  }
  flush();
  tft.setTextDatum(MC_DATUM);
}

// Usable width of a text line whose center is yCenter pixels from the circle center
static int chordWidth(int yCenter, int halfHeight) {
  const int r = 116;   // radius 120 minus margin
  int d = abs(yCenter) + halfHeight;
  if (d >= r) return 0;
  return int(2 * sqrtf(float(r * r - d * d))) - 8;
}

// Longest word prefix that fits in maxW with a hyphen (never splits inside an umlaut)
static int splitPoint(const String& word, int maxW) {
  int best = 0;
  for (int i = 1; i <= (int)word.length(); i++) {
    if (i < (int)word.length() && (word[i] & 0xC0) == 0x80) continue;
    if (textWidthE(word.substring(0, i) + "-") > maxW) break;
    best = i;
  }
  return best;
}

// Tries to set text in exactly n lines. true = everything fits.
static bool layoutText(const String& text, int n, int yShift, std::vector<String>& out) {
  const int lh = tft.fontHeight() + 4, half = tft.fontHeight() / 2;

  std::vector<String> words;
  String w;
  for (size_t i = 0; i <= text.length(); i++) {
    char c = i < text.length() ? text[i] : ' ';
    if (c == ' ' || c == '\n') {
      if (w.length()) words.push_back(w);
      w = "";
      if (c == '\n') words.push_back("\n");
    } else {
      w += c;
    }
  }

  out.clear();
  size_t wi = 0;
  for (int li = 0; li < n; li++) {
    int cap = chordWidth((li * 2 - (n - 1)) * lh / 2 + yShift, half);
    String line;
    while (wi < words.size()) {
      String& cur = words[wi];
      if (cur == "\n") { wi++; break; }
      String cand = line.isEmpty() ? cur : line + " " + cur;
      if (textWidthE(cand) <= cap) { line = cand; wi++; continue; }
      if (line.isEmpty()) {              // single word too long -> hyphenate
        int sp = splitPoint(cur, cap);
        if (sp == 0) return false;
        line = cur.substring(0, sp) + "-";
        cur = cur.substring(sp);
      }
      break;
    }
    out.push_back(line);
  }
  return wi >= words.size();
}

// Draws text with the fewest lines that fit. false = doesn't fit in this font.
// maxLines and yShift leave room for a header line (sender)
// vault: the cables of an open secret message, for the colours of its letters
static bool drawFitted(const String& rawText, uint16_t color, const uint8_t* font,
                       int maxLines = 8, int yShift = 0, const vault_marks::Cables* vault = nullptr) {
  logoHide();                                   // text screens replace the logo
  String text = rawText;
  text.replace("\xEF\xB8\x8F", "");             // variation selector U+FE0F, never drawn on its own
  const int big = emojiOnly(text.c_str(), text.length());
  if (big >= 0) {                               // one emoji alone: big in the middle
    tft.fillScreen(TFT_BLACK);
    drawEmoji(big, EMOJI_BIG, 120 - EMOJI_BIG / 2, 120 + yShift - EMOJI_BIG / 2);
    return true;
  }
  tft.loadFont(font);
  emojiPx = font == JetBrainsMono20 ? EMOJI_INLINE_20 : EMOJI_INLINE_14;
  std::vector<String> lines;
  for (int n = 1; n <= maxLines; n++) {
    if (!layoutText(text, n, yShift, lines)) continue;
    tft.fillScreen(TFT_BLACK);
    tft.setTextColor(color, TFT_BLACK);
    tft.setTextDatum(MC_DATUM);
    const int lh = tft.fontHeight() + 4;
    static const vault_marks::Cables NONE{};
    vault_marks::Letters letters(text.c_str(), vault ? *vault : NONE);
    for (int i = 0; i < n; i++) {
      const int y = 120 + yShift + (i * 2 - (n - 1)) * lh / 2;
      if (vault) drawLineVault(lines[i], y, letters);
      else drawLineE(lines[i], y);
    }
    return true;
  }
  return false;
}

// One centered line in the 20 px font, e.g. the date in the standby. Doesn't clear the screen.
// padding > 0 fills that width with black first, so a shorter text replaces a longer one in place.
int drawTextLine20(const String& text, int y, uint16_t color, int padding) {
  tft.loadFont(JetBrainsMono20);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(color, TFT_BLACK);
  tft.setTextPadding(padding);
  tft.drawString(text, 120, y);
  tft.setTextPadding(0);
  return tft.textWidth(text);
}

int drawTextLine14(const String& text, int y, uint16_t color, int padding) {
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(color, TFT_BLACK);
  tft.setTextPadding(padding);
  tft.drawString(text, 120, y);
  tft.setTextPadding(0);
  return tft.textWidth(text);
}

static void showFull(const String& text, const vault_marks::Cables* vault) {
  if (drawFitted(text, TFT_WHITE, JetBrainsMono20, 8, 0, vault)) return;
  if (drawFitted(text, TFT_WHITE, JetBrainsMono14, 8, 0, vault)) return;
  showError(Err::MESSAGE_TOO_LONG, String(text.length()) + " Bytes");
}

void showMessage(const String& text) { showFull(text, nullptr); }

// Dot for own messages: the logo's teal (brand color #1D9E75)
static const uint16_t COLOR_OWN = lgfx::color565(0x1D, 0x9E, 0x75);

// ---------- Messages of other circles ----------
// On a pager that receives all circles: the circle's tag at the bottom in its colour (same
// spot as "Durchsage" on top, mirrored) and a thin ring in that colour along the edge. The
// text moves up by the same amount an own message moves down, so the backend's length check
// (web/shared/circle-layout.js) holds for both.
static uint16_t circleColor(const CircleMark& c) {
  if (!c.color) return TFT_LIGHTGREY;
  return lgfx::color565((c.color >> 16) & 0xFF, (c.color >> 8) & 0xFF, c.color & 0xFF);
}

static void drawCircleTag(const CircleMark& c) {
  if (!c.tag.length()) return;
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(circleColor(c), TFT_BLACK);
  tft.drawString(c.tag, 120, 210);
}

// A channel message (Patch 79): feed symbol and tag centred together on the same line, in the
// channel's colour (lib/display_logic/feed_icon.h, same as circle-layout.js drawChannelTag)
static void drawChannelTag(const CircleMark& c) {
  const uint16_t color = circleColor(c);
  tft.loadFont(JetBrainsMono14);
  const int tagW = c.tag.length() ? tft.textWidth(c.tag) : 0;
  const int x = feed_icon::startX(tagW);
  const int top = 210 - feed_icon::SIZE / 2;
  const int bottom = top + feed_icon::SIZE;
  tft.fillSmoothCircle(x + feed_icon::DOT_X, top + feed_icon::DOT_Y, feed_icon::DOT_R, color);
  tft.fillArc(x, bottom, feed_icon::ARC1_IN, feed_icon::ARC1_OUT, -90, 0, color);
  tft.fillArc(x, bottom, feed_icon::ARC2_IN, feed_icon::ARC2_OUT, -90, 0, color);
  if (!tagW) return;
  tft.setTextDatum(ML_DATUM);
  tft.setTextColor(color, TFT_BLACK);
  tft.drawString(c.tag, x + feed_icon::SIZE + feed_icon::GAP, 210);
  tft.setTextDatum(MC_DATUM);
}

// Circle message. Pagers have no names: the sender's own pager marks the message with a teal
// dot on top (text leaves room for it), every other pager uses the whole circle for the text.
// Same layout as layout() in backend/src/web/shared/circle-layout.js.
// secret: the lines of its cables take the place of another circle's ring, the tag stays
static void drawCircleMessage(const String& text, bool own, const CircleMark& circle, const vault_marks::Cables* vault, bool secret) {
  if (circle.foreign) {
    bool ok = drawFitted(text, TFT_WHITE, JetBrainsMono20, 5, -14, vault)
           || drawFitted(text, TFT_WHITE, JetBrainsMono14, 7, -12, vault);
    if (!ok) {
      showError(Err::MESSAGE_TOO_LONG, String(text.length()) + " Bytes");
      return;
    }
    if (circle.channel) {                 // channel: feed symbol and tag, no ring
      drawChannelTag(circle);
      return;
    }
    drawCircleTag(circle);
    if (!secret) tft.fillArc(120, 120, 117, 119, 0, 360, circleColor(circle));
    return;
  }
  if (!own) {
    showFull(text, vault);
    return;
  }
  bool ok = drawFitted(text, TFT_WHITE, JetBrainsMono20, 5, 14, vault)
         || drawFitted(text, TFT_WHITE, JetBrainsMono14, 7, 12, vault);
  if (!ok) {
    showError(Err::MESSAGE_TOO_LONG, String(text.length()) + " Bytes");
    return;
  }
  tft.fillCircle(120, 30, 4, COLOR_OWN);
}

// The part of a cable's line between two angles, with smooth edges on the black background. "line" ends
// at "to", so the line can grow: the next call goes on from there
static void drawCableLine(const vault_marks::Arc& line, float from, float to, uint32_t color) {
  constexpr float STEP = 6;   // degrees at once, so the box around them stays small
  const int margin = vault_marks::LINE_WIDTH / 2 + 2;
  tft.startWrite();
  for (float a = from; a < to || a == from; a += STEP) {
    const float a0 = a * DEG_TO_RAD, a1 = fminf(a + STEP, to) * DEG_TO_RAD;
    const float x0 = 120 + vault_marks::LINE_R * cosf(a0), y0 = 120 + vault_marks::LINE_R * sinf(a0);
    const float x1 = 120 + vault_marks::LINE_R * cosf(a1), y1 = 120 + vault_marks::LINE_R * sinf(a1);
    const int right = min(239, int(fmaxf(x0, x1)) + margin), bottom = min(239, int(fmaxf(y0, y1)) + margin);
    for (int y = max(0, int(fminf(y0, y1)) - margin); y <= bottom; y++) {
      for (int x = max(0, int(fminf(x0, x1)) - margin); x <= right; x++) {
        const float c = vault_marks::coverage(line, x + 0.5f - 120, y + 0.5f - 120);
        if (c <= 0) continue;
        tft.drawPixel(x, y, lgfx::color565(uint8_t((color >> 16 & 0xFF) * c), uint8_t((color >> 8 & 0xFF) * c), uint8_t((color & 0xFF) * c)));
      }
    }
  }
  tft.endWrite();
}

// A secret message (Patch 135): on top of the usual layout a line per cable on the edge (Patch 140),
// only its start while it is open, the whole part once it is in, the start in ash when it burnt out.
// Letters whose cable is in have its colour, the noise is grey. Cracked: the text in white. Lost:
// everything stays grey. before: what the display showed until now, then the lines of the cables
// that went in since grow to their full length
void showCircleMessage(const String& text, bool own, const CircleMark& circle, const VaultMark& vault, const VaultMark* before) {
  vault_marks::Cables cables, old;
  if (!vault.state || !vault_marks::parse(vault.seats.c_str(), cables)) {
    drawCircleMessage(text, own, circle, nullptr, false);
    return;
  }
  if (before) vault_marks::parse(before->seats.c_str(), old);
  const bool lost = vault.state == 'l';
  if (lost) for (int i = 0; i < cables.n; i++) cables.list[i].plug = vault_marks::BURNT;
  drawCircleMessage(text, own, circle, vault.state == 'c' ? nullptr : &cables, true);
  bool growing = false;
  for (int i = 0; i < cables.n; i++) {
    const vault_marks::Cable& c = cables.list[i];
    const bool fresh = vault_marks::isNew(cables, old, i);
    growing |= fresh;
    const vault_marks::Arc line = vault_marks::arcOf(cables, i, c.plug == vault_marks::RIGHT && !fresh);
    drawCableLine(line, line.from, line.to, c.plug == vault_marks::BURNT ? vault_marks::ASH : c.color);
  }
  if (!growing) return;
  constexpr uint32_t GROW_MS = 500;
  const uint32_t start = millis();
  float shown = 0;
  while (shown < 1) {
    const float t = min(1.0f, float(millis() - start) / GROW_MS);
    const float next = 1 - (1 - t) * (1 - t);   // slower towards the end
    for (int i = 0; i < cables.n; i++) {
      if (!vault_marks::isNew(cables, old, i)) continue;
      const vault_marks::Arc open = vault_marks::arcOf(cables, i, false), full = vault_marks::arcOf(cables, i, true);
      const float from = open.to + (full.to - open.to) * shown, to = open.to + (full.to - open.to) * next;
      drawCableLine(vault_marks::Arc{open.from, to}, from, to, cables.list[i].color);
    }
    shown = next;
    delay(10);
  }
}

// A picture (Patch 93) fills the display, the corners of the JPEG are outside the circle. No dot for
// own ones. Another circle: only its thin ring, the tag would cover the picture.
bool showPicture(const uint8_t* jpeg, size_t size, const CircleMark& circle) {
  if (!tft.drawJpg(jpeg, size, 0, 0, tft.width(), tft.height())) return false;
  if (circle.foreign) tft.fillArc(120, 120, 117, 119, 0, 360, circleColor(circle));
  return true;
}

void showStatus(const String& text) {
  Serial.println(text);
  if (logoVisible()) return;                    // while the logo is shown, its animation is the status
  drawFitted(text, TFT_DARKGREY, JetBrainsMono14);
}

void showInfo(const String& text) {
  drawFitted(text, TFT_WHITE, JetBrainsMono14);
}

// ---------- Errors ----------
// Same layout as the announcement and the send confirmation: header line on top, text in the
// middle, plus a grey hint at the bottom. Red like the error color of the web pages (#E24B4A).
static const uint16_t COLOR_ERROR = lgfx::color565(0xE2, 0x4B, 0x4A);

void showError(const PagerError& e, const String& detail) {
  char code[8];
  snprintf(code, sizeof(code), "E%02u", e.code);
  Serial.printf("Error %s: %s%s%s\n", code, e.text, detail.length() ? " - " : "", detail.c_str());
  String body = e.text;
  if (detail.length()) body += "\n" + detail;
  // Room for the header and the hint: 3 lines in 20 px or 5 in 14 px; a detail that doesn't
  // fit (e.g. a long server message) is left out on the display, the log above has it
  if (!drawFitted(body, TFT_WHITE, JetBrainsMono20, 3, 0) &&
      !drawFitted(body, TFT_WHITE, JetBrainsMono14, 5, 0)) {
    drawFitted(e.text, TFT_WHITE, JetBrainsMono14, 5, 0);
  }
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COLOR_ERROR, TFT_BLACK);
  tft.drawString(String("Fehler ") + code, 120, 30);
  if (*e.hint) {
    tft.setTextColor(TFT_DARKGREY, TFT_BLACK);
    tft.drawString(e.hint, 120, 208);
  }
}

// QR code centered (155 px, corners stay inside the circle), text above and below
void showSetupQr(const String& qrText) {
  logoHide();
  tft.fillScreen(TFT_BLACK);
  tft.qrcode(qrText.c_str(), 42, 42, 155, 1, false);   // 29 modules x 5 px + 1 module white border
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("Einrichtung", 120, 30);
  tft.drawString("QR scannen", 120, 212);
}

// Send QR: the phone scans it and lands on this pager's send page
void showSendQr(const String& url) {
  logoHide();
  tft.fillScreen(TFT_BLACK);
  tft.qrcode(url.c_str(), 42, 42, 155, 1, false);
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("Senden", 120, 30);
  tft.drawString("mit Handy scannen", 120, 212);
}

// ---------- Instant announcement ----------
// Amber like the sender dot of the logo, so it stands apart from normal messages
static const uint16_t COLOR_ANNOUNCE = lgfx::color565(0xEF, 0x9F, 0x27);
constexpr int RING_IN = 116, RING_OUT = 119;   // countdown ring along the display edge
static int ringErasedTo = 0;                   // degrees of the ring already removed

void showAnnouncement(const String& text, const CircleMark& circle) {
  // Another circle's announcement: header on top and tag at the bottom, text in the middle
  bool ok = circle.foreign
      ? drawFitted(text, TFT_WHITE, JetBrainsMono20, 5, 0) || drawFitted(text, TFT_WHITE, JetBrainsMono14, 6, 0)
      : drawFitted(text, TFT_WHITE, JetBrainsMono20, 5, 14) || drawFitted(text, TFT_WHITE, JetBrainsMono14, 7, 12);
  if (!ok) {
    showError(Err::MESSAGE_TOO_LONG, String(text.length()) + " Bytes");
    return;
  }
  if (circle.foreign) drawCircleTag(circle);
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COLOR_ANNOUNCE, TFT_BLACK);
  tft.drawString("Durchsage", 120, 30);
  tft.fillArc(120, 120, RING_IN, RING_OUT, 0, 360, COLOR_ANNOUNCE);
  ringErasedTo = 0;
}

// The ring shrinks clockwise from 12 o'clock; only the newly elapsed part is erased
void drawAnnouncementProgress(float remaining) {
  int erase = int((1.0f - constrain(remaining, 0.0f, 1.0f)) * 360);
  if (erase <= ringErasedTo) return;
  tft.fillArc(120, 120, RING_IN, RING_OUT, -90 + ringErasedTo, -90 + erase, TFT_BLACK);
  ringErasedTo = erase;
}

// ---------- Send confirmation ----------
// Teal like the own-message marker: "this was you"
static const uint16_t COLOR_CONFIRM = lgfx::color565(0x1D, 0x9E, 0x75);

void showQueued() {
  drawFitted("In der Warteschlange", TFT_WHITE, JetBrainsMono20, 3, 0);
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COLOR_CONFIRM, TFT_BLACK);
  tft.drawString("Gesendet", 120, 30);
  tft.fillArc(120, 120, 116, 119, 0, 360, COLOR_CONFIRM);
}
