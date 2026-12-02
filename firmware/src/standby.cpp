#include "standby.h"
#include "display.h"
#include "logo.h"

#include <Preferences.h>
#include <time.h>
#include "fonts/JetBrainsMonoClock48.h"
#include "fonts/JetBrainsMonoClock32.h"

namespace {

enum Show : uint8_t { SHOW_LOGO, SHOW_CLOCK, SHOW_BOTH };
enum Clock : uint8_t { CLOCK_24H, CLOCK_24H_SECONDS, CLOCK_12H };

const char* SHOW_NAMES[] = {"logo", "clock", "both"};
const char* CLOCK_NAMES[] = {"24h", "24h-seconds", "12h"};
const char* DEFAULT_TZ = "CET-1CEST,M3.5.0,M10.5.0/3";   // Europe/Berlin, like the backend

constexpr uint8_t DEFAULT_BRIGHTNESS = 20;   // percent: dim at night, also against burn-in
constexpr int MAX_W_CLOCK = 200;             // clock alone: width of the round display minus margin
constexpr int MAX_W_BOTH = 156;              // inside the logo, between the dots left and right

struct Settings {
  uint8_t show = SHOW_BOTH;
  uint8_t clock = CLOCK_24H;
  uint8_t from = 22;                         // until the backend sends QUIET_FROM / QUIET_UNTIL
  uint8_t until = 7;
  uint8_t brightness = DEFAULT_BRIGHTNESS;   // percent, BRIGHTNESS_MIN-100, chosen on the send page
  String tz = DEFAULT_TZ;
} cfg;

// Last drawn time: what, where, and the area to clear
int lastKey = -1;
int lastMinute = -1;
int shiftX = 0, shiftY = 0;
bool boxValid = false;
int boxX = 0, boxY = 0, boxW = 0, boxH = 0;

void load() {
  Preferences prefs;
  prefs.begin("standby", true);
  cfg.show  = prefs.getUChar("show", SHOW_BOTH);
  cfg.clock = prefs.getUChar("clock", CLOCK_24H);
  cfg.from  = prefs.getUChar("from", 22);
  cfg.until = prefs.getUChar("until", 7);
  cfg.brightness = prefs.getUChar("bright", DEFAULT_BRIGHTNESS);
  cfg.tz    = prefs.getString("tz", DEFAULT_TZ);
  prefs.end();
  cfg.brightness = constrain((int)cfg.brightness, (int)BRIGHTNESS_MIN, 100);
  if (cfg.show > SHOW_BOTH) cfg.show = SHOW_BOTH;
  if (cfg.clock > CLOCK_12H) cfg.clock = CLOCK_24H;
}

void save() {
  Preferences prefs;
  prefs.begin("standby", false);
  prefs.putUChar("show", cfg.show);
  prefs.putUChar("clock", cfg.clock);
  prefs.putUChar("from", cfg.from);
  prefs.putUChar("until", cfg.until);
  prefs.putUChar("bright", cfg.brightness);
  prefs.putString("tz", cfg.tz);
  prefs.end();
}

void applyTimeZone() {
  setenv("TZ", cfg.tz.c_str(), 1);
  tzset();
}

int indexOf(const char* const* names, int count, const char* value) {
  for (int i = 0; i < count; i++) {
    if (strcmp(names[i], value) == 0) return i;
  }
  return -1;
}

}  // namespace

void standbyBegin() {
  load();
  applyTimeZone();
  Serial.printf("Standby %u-%u h (%s), show %s, clock %s, brightness %u %%\n", cfg.from, cfg.until, cfg.tz.c_str(),
                SHOW_NAMES[cfg.show], CLOCK_NAMES[cfg.clock], cfg.brightness);
}

const char* standbyTimeZone() {
  return cfg.tz.c_str();
}

bool applyStandbySettings(JsonVariantConst desired) {
  Settings before = cfg;
  JsonVariantConst quiet = desired["quiet"];
  if (quiet.is<JsonObjectConst>()) {
    int from = quiet["from"] | int(cfg.from);
    int until = quiet["until"] | int(cfg.until);
    if (from >= 0 && from <= 23) cfg.from = from;
    if (until >= 0 && until <= 23) cfg.until = until;
    const char* tz = quiet["tz"] | "";
    if (*tz) cfg.tz = tz;
  }
  JsonVariantConst standby = desired["standby"];
  if (standby.is<JsonObjectConst>()) {
    int show = indexOf(SHOW_NAMES, 3, standby["show"] | "");
    int clock = indexOf(CLOCK_NAMES, 3, standby["clock"] | "");
    if (show >= 0) cfg.show = show;
    if (clock >= 0) cfg.clock = clock;
    if (standby["brightness"].is<int>()) cfg.brightness = constrain(standby["brightness"].as<int>(), (int)BRIGHTNESS_MIN, 100);
  }
  bool changed = cfg.show != before.show || cfg.clock != before.clock || cfg.from != before.from ||
                 cfg.until != before.until || cfg.tz != before.tz || cfg.brightness != before.brightness;
  if (!changed) return false;
  save();
  if (cfg.tz != before.tz) applyTimeZone();
  Serial.printf("Standby %u-%u h (%s), show %s, clock %s, brightness %u %%\n", cfg.from, cfg.until, cfg.tz.c_str(),
                SHOW_NAMES[cfg.show], CLOCK_NAMES[cfg.clock], cfg.brightness);
  return true;
}

// Same rule as isQuiet() in the backend (lib/rules.js)
bool standbyDue() {
  time_t now = time(nullptr);
  if (now < 1700000000 || cfg.from == cfg.until) return false;   // no clock yet, or quiet hours off
  struct tm t;
  localtime_r(&now, &t);
  int h = t.tm_hour;
  if (cfg.from > cfg.until) return h >= cfg.from || h < cfg.until;   // across midnight, e.g. 22–7
  return h >= cfg.from && h < cfg.until;
}

void standbyDraw() {
  tft.setBrightness((uint8_t)((cfg.brightness * 255 + 50) / 100));   // own value, not stored as the normal brightness
  logoHide();
  tft.fillScreen(TFT_BLACK);
  if (cfg.show != SHOW_CLOCK) logoReady(cfg.show == SHOW_LOGO);   // waves only without the clock
  boxValid = false;
  lastKey = -1;
  lastMinute = -1;
  standbyTick();
}

void standbyTick() {
  if (cfg.show == SHOW_LOGO) return;
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  const bool seconds = cfg.clock == CLOCK_24H_SECONDS;
  int key = t.tm_hour * 3600 + t.tm_min * 60 + (seconds ? t.tm_sec : 0);
  if (key == lastKey) return;
  lastKey = key;

  char text[12];
  if (cfg.clock == CLOCK_12H) {
    int h = t.tm_hour % 12;
    snprintf(text, sizeof(text), "%d:%02d %s", h ? h : 12, t.tm_min, t.tm_hour < 12 ? "AM" : "PM");
  } else if (seconds) {
    snprintf(text, sizeof(text), "%02d:%02d:%02d", t.tm_hour, t.tm_min, t.tm_sec);
  } else {
    snprintf(text, sizeof(text), "%02d:%02d", t.tm_hour, t.tm_min);
  }

  // Moves a few pixels once a minute, so the digits don't burn in over the night
  bool moved = !boxValid;
  if (t.tm_min != lastMinute) {
    lastMinute = t.tm_min;
    int r = cfg.show == SHOW_BOTH ? 2 : 4;
    shiftX = int(esp_random() % (2 * r + 1)) - r;
    shiftY = int(esp_random() % (2 * r + 1)) - r;
    moved = true;
  }

  // Largest font that fits: 48 px, or 32 px for the longer formats
  const int maxW = cfg.show == SHOW_BOTH ? MAX_W_BOTH : MAX_W_CLOCK;
  tft.loadFont(JetBrainsMonoClock48);
  if (tft.textWidth(text) > maxW) tft.loadFont(JetBrainsMonoClock32);

  if (moved && boxValid) tft.fillRect(boxX, boxY, boxW, boxH, TFT_BLACK);
  const int x = 120 + shiftX, y = 120 + shiftY;
  const int w = tft.textWidth(text), h = tft.fontHeight();
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.setTextPadding(moved ? 0 : boxW - 4);   // same place: overdraw the old digits, no flicker
  tft.drawString(text, x, y);
  tft.setTextPadding(0);
  int newW = max(w + 4, moved ? 0 : boxW);
  boxX = x - newW / 2;
  boxY = y - h / 2 - 2;
  boxW = newW;
  boxH = h + 4;
  boxValid = true;
}

void standbyEnd() {
  applyBrightness(loadBrightness());   // back to the brightness from the send page
  logoHide();                          // clears the clock; the caller draws the normal screen
  tft.fillScreen(TFT_BLACK);
  boxValid = false;
}
