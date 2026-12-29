#include "standby.h"
#include "display.h"
#include "logo.h"
#include "countdown.h"        // lib/standby_logic
#include "standby_layout.h"

#include <Preferences.h>
#include <time.h>
#include "fonts/JetBrainsMonoClock48.h"
#include "fonts/JetBrainsMonoClock32.h"

namespace {

// What the standby shows: any combination, 0 = nothing (backlight off)
enum Part : uint8_t { PART_LOGO = 1, PART_CLOCK = 2, PART_DATE = 4, PART_COUNTDOWN = 8 };
constexpr uint8_t PARTS_ALL = PART_LOGO | PART_CLOCK | PART_DATE | PART_COUNTDOWN;
constexpr int PART_COUNT = 4;
constexpr uint8_t PARTS_DEFAULT = PART_LOGO | PART_CLOCK;
enum Clock : uint8_t { CLOCK_24H, CLOCK_24H_SECONDS, CLOCK_12H };
enum Date : uint8_t { DATE_SHORT, DATE_WEEKDAY, DATE_FULL };

const char* PART_NAMES[] = {"logo", "clock", "date", "countdown"};    // bit 0, 1, 2, 3
const char* SHOW_NAMES[] = {"logo", "clock", "both"};    // old twins and flash: "show" instead of "parts"
const uint8_t SHOW_PARTS[] = {PART_LOGO, PART_CLOCK, PART_LOGO | PART_CLOCK};
const char* CLOCK_NAMES[] = {"24h", "24h-seconds", "12h"};
const char* DATE_NAMES[] = {"short", "weekday", "full"};
const char* WEEKDAYS[] = {"So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"};
const char* MONTHS[] = {"Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."};
const char* DEFAULT_TZ = "CET-1CEST,M3.5.0,M10.5.0/3";   // Europe/Berlin, like the backend

constexpr uint8_t DEFAULT_BRIGHTNESS = 20;   // percent: dim at night
constexpr int MAX_W_CLOCK = 200;             // clock without the logo: width of the round display minus margin
constexpr int MAX_W_BOTH = 156;              // inside the logo, between the dots left and right
const uint16_t COLOR_DATE = lgfx::color565(0x9A, 0x97, 0x8E);   // muted grey, like hints on the send page

struct Settings {
  uint8_t parts = PARTS_DEFAULT;
  uint8_t clock = CLOCK_24H;
  uint8_t date = DATE_SHORT;
  uint8_t from = 22;                         // until the backend sends QUIET_FROM / QUIET_UNTIL
  uint8_t until = 7;
  uint8_t brightness = DEFAULT_BRIGHTNESS;   // percent, BRIGHTNESS_MIN-100, chosen on the send page
  String tz = DEFAULT_TZ;
  String cdLabel;                            // countdown of the circle ("" = none), set by the moderator
  String cdDate;                             // "YYYY-MM-DD"
} cfg;

// Text elements on screen (StandbyText bits) and the countdown's value line, decided per day
uint8_t shownText = 0;
char cdValue[24] = "";

// Last drawn time and the area it covers
int lastKey = -1;
int lastDateKey = -1;
int dateW = 0;                               // width of the drawn date, overdrawn when the day changes
bool boxValid = false;
int boxX = 0, boxY = 0, boxW = 0, boxH = 0;

void load() {
  Preferences prefs;
  prefs.begin("standby", true);
  if (prefs.isKey("parts")) {
    cfg.parts = prefs.getUChar("parts", PARTS_DEFAULT) & PARTS_ALL;
  } else {                                   // stored by firmware before the date: logo, clock or both
    uint8_t show = prefs.getUChar("show", 2);
    cfg.parts = show <= 2 ? SHOW_PARTS[show] : PARTS_DEFAULT;
  }
  cfg.clock = prefs.getUChar("clock", CLOCK_24H);
  cfg.date  = prefs.getUChar("date", DATE_SHORT);
  cfg.from  = prefs.getUChar("from", 22);
  cfg.until = prefs.getUChar("until", 7);
  cfg.brightness = prefs.getUChar("bright", DEFAULT_BRIGHTNESS);
  cfg.tz    = prefs.getString("tz", DEFAULT_TZ);
  cfg.cdLabel = prefs.getString("cdLabel", "");
  cfg.cdDate  = prefs.getString("cdDate", "");
  prefs.end();
  cfg.brightness = constrain((int)cfg.brightness, (int)BRIGHTNESS_MIN, 100);
  if (cfg.clock > CLOCK_12H) cfg.clock = CLOCK_24H;
  if (cfg.date > DATE_FULL) cfg.date = DATE_SHORT;
}

void save() {
  Preferences prefs;
  prefs.begin("standby", false);
  prefs.putUChar("parts", cfg.parts);
  prefs.putUChar("clock", cfg.clock);
  prefs.putUChar("date", cfg.date);
  prefs.putUChar("from", cfg.from);
  prefs.putUChar("until", cfg.until);
  prefs.putUChar("bright", cfg.brightness);
  prefs.putString("tz", cfg.tz);
  prefs.putString("cdLabel", cfg.cdLabel);
  prefs.putString("cdDate", cfg.cdDate);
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

// "logo+clock+date", or "nothing"
String partsText(uint8_t parts) {
  String out;
  for (int i = 0; i < PART_COUNT; i++) {
    if (!(parts & (1 << i))) continue;
    if (out.length()) out += '+';
    out += PART_NAMES[i];
  }
  return out.length() ? out : String("nothing");
}

void printSettings() {
  Serial.printf("Standby %u-%u h (%s), shows %s, clock %s, date %s, brightness %u %%, countdown %s\n", cfg.from, cfg.until,
                cfg.tz.c_str(), partsText(cfg.parts).c_str(), CLOCK_NAMES[cfg.clock], DATE_NAMES[cfg.date],
                cfg.brightness, cfg.cdDate.length() ? (cfg.cdLabel + " " + cfg.cdDate).c_str() : "none");
}

// Text elements to show today: the chosen ones; the countdown only while the circle has one
// and its date hasn't passed (it fills cdValue). Needs the local time.
uint8_t textToday(const struct tm& t) {
  uint8_t bits = 0;
  if (cfg.parts & PART_CLOCK) bits |= TEXT_CLOCK;
  if (cfg.parts & PART_DATE) bits |= TEXT_DATE;
  cdValue[0] = 0;
  int days;
  if ((cfg.parts & PART_COUNTDOWN) && cfg.cdLabel.length() &&
      countdown::daysUntil(cfg.cdDate.c_str(), t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, days) &&
      countdown::valueText(days, cdValue, sizeof(cdValue))) {
    bits |= TEXT_COUNTDOWN;
  }
  return bits;
}

void localNow(struct tm& t) {
  time_t now = time(nullptr);
  localtime_r(&now, &t);
}

}  // namespace

void standbyBegin() {
  load();
  applyTimeZone();
  printSettings();
}

const char* standbyTimeZone() {
  return cfg.tz.c_str();
}

int standbyQuietFrom() { return cfg.from; }
int standbyQuietUntil() { return cfg.until; }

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
    JsonVariantConst parts = standby["parts"];
    if (parts.is<JsonArrayConst>()) {
      uint8_t bits = 0;
      for (JsonVariantConst p : parts.as<JsonArrayConst>()) {
        int i = indexOf(PART_NAMES, PART_COUNT, p | "");
        if (i >= 0) bits |= 1 << i;
      }
      cfg.parts = bits;
    } else {                                 // twin from before the date
      int show = indexOf(SHOW_NAMES, 3, standby["show"] | "");
      if (show >= 0) cfg.parts = SHOW_PARTS[show];
    }
    int clock = indexOf(CLOCK_NAMES, 3, standby["clock"] | "");
    int date = indexOf(DATE_NAMES, 3, standby["date"] | "");
    if (clock >= 0) cfg.clock = clock;
    if (date >= 0) cfg.date = date;
    if (standby["brightness"].is<int>()) cfg.brightness = constrain(standby["brightness"].as<int>(), (int)BRIGHTNESS_MIN, 100);
  }
  JsonVariantConst cd = desired["countdown"];
  if (cd.is<JsonObjectConst>()) {            // empty strings: the moderator removed it
    cfg.cdLabel = cd["label"] | "";
    cfg.cdDate = cd["date"] | "";
  }
  bool changed = cfg.parts != before.parts || cfg.clock != before.clock || cfg.date != before.date || cfg.from != before.from ||
                 cfg.until != before.until || cfg.tz != before.tz || cfg.brightness != before.brightness ||
                 cfg.cdLabel != before.cdLabel || cfg.cdDate != before.cdDate;
  if (!changed) return false;
  save();
  if (cfg.tz != before.tz) applyTimeZone();
  printSettings();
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
  struct tm t;
  localNow(t);
  shownText = textToday(t);
  const bool logo = cfg.parts & PART_LOGO;
  // Own value, not stored as the normal brightness. Nothing to show: backlight off
  tft.setBrightness(logo || shownText ? (uint8_t)((cfg.brightness * 255 + 50) / 100) : 0);
  logoHide();
  tft.fillScreen(TFT_BLACK);
  if (logo) logoReady(!shownText);   // waves only when nothing sits in the middle
  boxValid = false;
  lastKey = -1;
  lastDateKey = -1;
  dateW = 0;
  standbyTick();
}

void standbyTick() {
  if (!shownText && !(cfg.parts & PART_COUNTDOWN)) return;   // nothing that changes by itself
  struct tm t;
  localNow(t);
  const StandbyRow& row = standbyRow(shownText);

  // Once a day: date and countdown. If the countdown appears or goes (new day, its date passed),
  // the whole layout changes: draw it again
  int dateKey = (t.tm_year % 100) * 1000 + t.tm_yday;
  if (dateKey != lastDateKey) {
    if (lastDateKey != -1 && textToday(t) != shownText) {
      standbyDraw();
      return;
    }
    lastDateKey = dateKey;
    textToday(t);                            // the countdown's value line for today
    if (row.date >= 0) {
      char d[32];
      if (cfg.date == DATE_SHORT) {
        snprintf(d, sizeof(d), "%02d.%02d.", t.tm_mday, t.tm_mon + 1);
      } else if (cfg.date == DATE_WEEKDAY) {
        snprintf(d, sizeof(d), "%s, %d. %s", WEEKDAYS[t.tm_wday], t.tm_mday, MONTHS[t.tm_mon]);
      } else {
        snprintf(d, sizeof(d), "%02d.%02d.%04d", t.tm_mday, t.tm_mon + 1, t.tm_year + 1900);
      }
      // The main thing on screen when it is alone: white like the clock, otherwise muted
      const bool alone = shownText == TEXT_DATE;
      int w = drawTextLine20(d, row.date, alone ? TFT_WHITE : COLOR_DATE, dateW);
      dateW = max(w + 4, dateW);
    }
    if (row.value >= 0) {
      drawTextLine20(cdValue, row.value, TFT_WHITE, 150);   // overdraws "noch 10 Tage" -> "noch 9 Tage", stays inside the ring
      drawTextLine14(cfg.cdLabel, row.label, COLOR_DATE);
    }
  }

  if (row.clock < 0) return;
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

  const bool first = !boxValid;   // first draw after standbyDraw(): nothing to overdraw yet

  // Largest font that fits and the row allows: 48 px, or 32 px for the longer formats
  const int maxW = (cfg.parts & PART_LOGO) ? MAX_W_BOTH : MAX_W_CLOCK;
  if (row.clockFont == 48) {
    tft.loadFont(JetBrainsMonoClock48);
    if (tft.textWidth(text) > maxW) tft.loadFont(JetBrainsMonoClock32);
  } else {
    tft.loadFont(JetBrainsMonoClock32);
  }

  const int x = 120, y = row.clock;
  const int w = tft.textWidth(text), h = tft.fontHeight();
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.setTextPadding(first ? 0 : boxW - 4);   // overdraw the old digits in place, no flicker
  tft.drawString(text, x, y);
  tft.setTextPadding(0);
  int newW = max(w + 4, first ? 0 : boxW);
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
