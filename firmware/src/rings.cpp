#include "rings.h"
#include "display.h"
#include "image_load.h"
#include "rings_draw.h"        // lib/rings_logic
#include "rings_schedule.h"

#include <Preferences.h>
#include <time.h>
#include <memory>
#include <vector>
#include "fonts/JetBrainsMonoClock48.h"
#include "fonts/JetBrainsMonoRings32.h"
#include "fonts/JetBrainsMono20.h"
#include "fonts/JetBrainsMono14.h"

namespace {

const char* SPAN_NAMES[rings::SPANS] = {"week", "month", "year", "total"};
const char* NS = "rings";
rings::Rule rules[rings::SPANS];

struct Picture {
  int span = -1;
  bool wave = false;
  int total = 0;
  int best = -1;
  struct { String big, small; } words[3];              // which time, how many, the strongest
  std::vector<std::vector<uint16_t>> strokes;          // per ring, from inside
  std::vector<uint16_t> bars;
};
std::unique_ptr<Picture> picture;

// ---------- On screen ----------
constexpr uint32_t WORDS_MS[3] = {4000, 6000, 6000};   // then from the start
constexpr uint32_t RING_MS = 1000;                      // one ring grows, the next ones start meanwhile
constexpr uint32_t ALL_MS = 3000;
constexpr uint32_t FRAME_MS = 40;
constexpr uint32_t BUDGET_MS = 12;                      // drawing per call, so button and MQTT go on
constexpr int DIM = 64;                                 // of 256: the others while the strongest is named
const uint16_t COLOR_SMALL = lgfx::color565(0xC8, 0xC5, 0xBC);

rings::Wave wave;
std::unique_ptr<uint8_t[]> solid;
std::vector<uint16_t> drawn;     // strokes of every ring that stand
uint32_t started = 0;
uint32_t wordsAt = 0;
int wordsNow = -1;
int bigWidth = 0, smallWidth = 0;   // what stands in the middle
uint32_t lastFrame = 0;
// Going over the other rings again, darker or bright
int repaintRing = -1;
size_t repaintStroke = 0;
int repaintAlpha = 256;

void put(void*, int x, int y, int count, const uint16_t* pixels) {
  tft.pushImage(x, y, count, 1, reinterpret_cast<const lgfx::rgb565_t*>(pixels));
}

uint32_t ringColor(int i) {
  return i == picture->best ? rings::AMBER : rings::shade(i, picture->strokes.size());
}

void drawOne(int ring, size_t stroke, int alpha) {
  const auto& all = picture->strokes[ring];
  const rings::Geometry g = rings::geometry(rings::Span(picture->span), picture->strokes.size(), ring);
  rings::drawStroke(g, rings::strokeWidth(g, all.size()), all[stroke], ringColor(ring), alpha, solid.get(), put, nullptr);
}

// One line in the middle with the loaded font. Clears no more than the letters and the word before
// need: the smallest ring is close, and a font's background is higher than its letters.
void drawWord(const String& text, int y, int top, int height, uint32_t color, int& before) {
  const int width = min(104, (int)tft.textWidth(text) + 2);
  const int clear = max(width, before);
  before = width;
  tft.setClipRect(120 - clear / 2, top, clear, height);
  tft.fillRect(120 - clear / 2, top, clear, height, TFT_BLACK);
  tft.setTextColor(color, TFT_BLACK);
  tft.drawString(text, 120, y);
  tft.clearClipRect();
}

void drawWords(int which) {
  const String& big = picture->words[which].big;
  const String& small = picture->words[which].small;
  tft.setTextDatum(MC_DATUM);
  bool digits = true;
  for (char c : big) digits = digits && isDigit(c);
  tft.loadFont(JetBrainsMonoClock48);
  if (!digits || tft.textWidth(big) > 96) tft.loadFont(JetBrainsMonoRings32);
  if (tft.textWidth(big) > 98) tft.loadFont(JetBrainsMono20);
  drawWord(big, 109, 91, 37, TFT_WHITE, bigWidth);
  tft.loadFont(JetBrainsMono14);
  drawWord(small, 138, 131, 17, COLOR_SMALL, smallWidth);
}

void tickWords() {
  const uint32_t now = millis();
  if (wordsNow >= 0 && now - wordsAt < WORDS_MS[wordsNow]) return;
  const int before = wordsNow;
  wordsNow = (wordsNow + 1) % 3;
  wordsAt = now;
  drawWords(wordsNow);
  if (picture->wave || picture->strokes.size() < 2 || picture->best < 0) return;
  if (wordsNow == 2 || before == 2) {
    repaintRing = 0;
    repaintStroke = 0;
    repaintAlpha = wordsNow == 2 ? DIM : 256;
  }
}

// false = every stroke stands
bool grow() {
  const uint32_t start = millis(), age = start - started;
  const int n = picture->strokes.size();
  bool open = false;
  for (int i = 0; i < n; i++) {
    const uint32_t from = i * ALL_MS / n;
    const size_t all = picture->strokes[i].size();
    const size_t want = age <= from ? 0 : size_t(rings::ease(float(age - from) / RING_MS) * all + 0.5f);
    while (drawn[i] < want) {
      drawOne(i, drawn[i]++, 256);
      if (millis() - start >= BUDGET_MS) return true;
    }
    if (drawn[i] < all) open = true;
  }
  return open;
}

void repaint() {
  const uint32_t start = millis();
  while (repaintRing >= 0) {
    if (repaintRing >= (int)picture->strokes.size()) {
      repaintRing = -1;
      return;
    }
    if (repaintRing == picture->best || repaintStroke >= picture->strokes[repaintRing].size()) {
      repaintRing++;
      repaintStroke = 0;
      continue;
    }
    drawOne(repaintRing, repaintStroke++, repaintAlpha);
    if (millis() - start >= BUDGET_MS) return;
  }
}

}  // namespace

// ---------- Rules ----------
void ringsBegin() {
  Preferences prefs;
  prefs.begin(NS, true);
  for (int i = 0; i < rings::SPANS; i++) {
    if (prefs.isKey(SPAN_NAMES[i])) rings::parseRule(prefs.getString(SPAN_NAMES[i], "off").c_str(), rules[i]);
  }
  prefs.end();
}

void applyRingsSettings(JsonVariantConst desired) {
  JsonVariantConst v = desired["rings"];
  if (!v.is<JsonObjectConst>()) return;
  Preferences prefs;
  prefs.begin(NS, false);
  for (int i = 0; i < rings::SPANS; i++) {
    const char* text = v[SPAN_NAMES[i]] | "";
    rings::Rule rule;
    if (!*text || !rings::parseRule(text, rule)) continue;
    rules[i] = rule;
    if (prefs.isKey(SPAN_NAMES[i]) && prefs.getString(SPAN_NAMES[i], "") == text) continue;   // spare the flash
    prefs.putString(SPAN_NAMES[i], text);
    Serial.printf("Rings %s: %s\n", SPAN_NAMES[i], text);
  }
  prefs.end();
}

RingsPlan ringsPlan(int quietFrom, int quietUntil) {
  RingsPlan out;
  const time_t now = time(nullptr);
  if (now < 1700000000) return out;
  struct tm t;
  localtime_r(&now, &t);
  rings::Run run;
  if (!rings::runOn(rules, t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, quietFrom, quietUntil, run)) return out;
  out.today = true;
  out.span = run.span;
  out.day = (t.tm_year + 1900) * 1000L + t.tm_yday;
  out.untilStart = run.start - (t.tm_hour * 3600L + t.tm_min * 60 + t.tm_sec);
  return out;
}

// ---------- Loading ----------
String ringsLoad(int span, const String& deviceId, const String& token) {
  ringsFree();
  if (span < 0 || span >= rings::SPANS) return "span";
  JsonDocument doc;
  {
    ImageData body;            // its TLS connection and the text are gone before the strokes are unpacked
    String error = imageDownload(String("/api/device/rings?for=pager&span=") + SPAN_NAMES[span], deviceId, token, body);
    if (error.length()) return error;
    if (deserializeJson(doc, (const char*)body.data, body.size) != DeserializationError::Ok) return "not readable";
  }
  std::unique_ptr<Picture> p(new (std::nothrow) Picture);
  if (!p) return "no memory";
  p->span = span;
  p->wave = strcmp(doc["style"] | "", "wave") == 0;
  p->total = doc["total"] | 0;
  p->best = doc["best"] | -1;
  for (int i = 0; i < 3; i++) {
    p->words[i].big = doc["words"][i][0] | "";
    p->words[i].small = doc["words"][i][1] | "";
  }
  for (JsonVariantConst r : doc["rings"].as<JsonArrayConst>()) {
    if (p->strokes.size() < 12) p->strokes.push_back(rings::readTurns(r | ""));
  }
  for (JsonVariantConst b : doc["bars"].as<JsonArrayConst>()) {
    if (p->bars.size() < 64) p->bars.push_back(constrain(b.as<int>(), 0, 65535));
  }
  if (p->strokes.empty()) return "no rings";
  picture = std::move(p);
  Serial.printf("Rings loaded: %s, %d messages, heap %u\n", SPAN_NAMES[span], picture->total, (unsigned)ESP.getFreeHeap());
  return "";
}

bool ringsLoaded(int span) { return picture && picture->span == span; }
bool ringsEmpty() { return picture && picture->total <= 0; }

void ringsFree() {
  if (!picture) return;
  picture.reset();
  wave.end();
  solid.reset();
  drawn.clear();
  drawn.shrink_to_fit();
}

// ---------- Showing ----------
bool ringsShow() {
  if (!picture) return false;
  tft.fillScreen(TFT_BLACK);
  started = millis();
  lastFrame = 0;
  wordsNow = -1;
  bigWidth = smallWidth = 0;
  repaintRing = -1;
  if (picture->wave && !wave.begin(picture->bars)) picture->wave = false;   // nothing to show, or no memory: rings
  if (!picture->wave) {
    drawn.assign(picture->strokes.size(), 0);
    solid.reset(new (std::nothrow) uint8_t[rings::SOLID_BYTES]());
    for (size_t i = 0; i < picture->strokes.size(); i++) {
      const rings::Geometry g = rings::geometry(rings::Span(picture->span), picture->strokes.size(), i);
      tft.drawCircle(120, 120, (int)(g.r + 0.5f), rings::rgb565(ringColor(i), 72));
    }
  }
  ringsTick();
  return true;
}

void ringsTick() {
  if (!picture) return;
  tft.startWrite();
  tickWords();
  if (picture->wave) {
    if (!lastFrame || millis() - lastFrame >= FRAME_MS) {
      lastFrame = millis();
      wave.draw((millis() - started) / 1000.0f, put, nullptr);
    }
  } else if (!grow()) {
    repaint();
  }
  tft.endWrite();
}
