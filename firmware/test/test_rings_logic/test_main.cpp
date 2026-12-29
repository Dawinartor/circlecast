// Native tests for the growth rings (pio test -e native): when they come on, and what is drawn.
#include <unity.h>
#include <algorithm>
#include <cmath>
#include <cstring>

#include "rings_draw.h"
#include "rings_schedule.h"

using namespace rings;

void setUp() {}
void tearDown() {}

static Rule rule(const char* text) {
  Rule r;
  TEST_ASSERT_TRUE_MESSAGE(parseRule(text, r), text);
  return r;
}
static bool due(const char* text, int y, int m, int d) { return onDay(rule(text), y, m, d); }

void test_rules_from_text() {
  Rule r = rule("w4@1140");
  TEST_ASSERT_EQUAL_INT('w', r.kind);
  TEST_ASSERT_EQUAL_INT(4, r.a);
  TEST_ASSERT_EQUAL_INT(1140, r.minute);
  r = rule("y05-01@night");
  TEST_ASSERT_EQUAL_INT(5, r.a);
  TEST_ASSERT_EQUAL_INT(1, r.b);
  TEST_ASSERT_EQUAL_INT(NIGHT, r.minute);
  TEST_ASSERT_EQUAL_INT(0, rule("off").kind);
  for (const char* bad : {"", "w", "w7@night", "w6", "w6@", "w6@soon", "m2@night", "ml", "y13-01@night", "y1231@night", "w6@1440", "w6@600x", "x1@600"}) {
    TEST_ASSERT_FALSE_MESSAGE(parseRule(bad, r), bad);
    TEST_ASSERT_EQUAL_INT(0, r.kind);
  }
  TEST_ASSERT_FALSE(parseRule(nullptr, r));
}

void test_weekdays() {
  TEST_ASSERT_TRUE(due("w6@night", 2026, 12, 27));    // Sunday
  TEST_ASSERT_FALSE(due("w6@night", 2026, 12, 28));
  TEST_ASSERT_TRUE(due("w0@600", 2026, 12, 28));
  TEST_ASSERT_TRUE(due("w4@1140", 2027, 1, 1));       // Friday
  TEST_ASSERT_TRUE(due("w1@600", 2028, 2, 29));       // Tuesday
}

void test_first_and_last_day_of_the_month() {
  TEST_ASSERT_TRUE(due("ml@night", 2026, 12, 31));
  TEST_ASSERT_TRUE(due("ml@night", 2026, 11, 30));
  TEST_ASSERT_FALSE(due("ml@night", 2028, 2, 28));    // leap year
  TEST_ASSERT_TRUE(due("ml@night", 2028, 2, 29));
  TEST_ASSERT_TRUE(due("ml@night", 2026, 2, 28));
  TEST_ASSERT_TRUE(due("m1@600", 2026, 12, 1));
  TEST_ASSERT_FALSE(due("m1@600", 2026, 12, 31));
}

void test_once_a_year() {
  TEST_ASSERT_TRUE(due("y12-31@night", 2026, 12, 31));
  TEST_ASSERT_FALSE(due("y12-31@night", 2026, 12, 30));
  TEST_ASSERT_TRUE(due("y01-01@600", 2027, 1, 1));
}

void test_right_before_the_quiet_hours() {
  TEST_ASSERT_EQUAL_INT(22 * 3600 - 90, startSecond(rule("w6@night"), 22, 6));
  TEST_ASSERT_EQUAL_INT(24 * 3600 - 90, startSecond(rule("w6@night"), 0, 6));   // same day, not the next
  TEST_ASSERT_EQUAL_INT(-1, startSecond(rule("w6@night"), 7, 7));               // no quiet hours
  TEST_ASSERT_EQUAL_INT(19 * 3600, startSecond(rule("w4@1140"), 7, 7));
  TEST_ASSERT_EQUAL_INT(-1, startSecond(rule("off"), 22, 6));
}

void test_only_the_longest_time_on_one_day() {
  // Sunday 31 December 2028: all four
  Rule rules[SPANS] = {rule("w6@night"), rule("ml@night"), rule("y12-31@night"), rule("y05-01@1080")};
  Run run;
  TEST_ASSERT_TRUE(runOn(rules, 2028, 12, 31, 22, 6, run));
  TEST_ASSERT_EQUAL_INT(2, run.span);
  TEST_ASSERT_TRUE(runOn(rules, 2028, 12, 24, 22, 6, run));
  TEST_ASSERT_EQUAL_INT(0, run.span);
  TEST_ASSERT_EQUAL_INT(22 * 3600 - 90, run.start);
  TEST_ASSERT_TRUE(runOn(rules, 2028, 5, 1, 22, 6, run));
  TEST_ASSERT_EQUAL_INT(3, run.span);
  TEST_ASSERT_EQUAL_INT(1080 * 60, run.start);
  TEST_ASSERT_FALSE(runOn(rules, 2028, 12, 30, 22, 6, run));
  // Without quiet hours only the ones with a time of their own are left
  TEST_ASSERT_FALSE(runOn(rules, 2028, 12, 31, 0, 0, run));
}

// ---------- Drawing ----------
static uint16_t screen[240 * 240];
static bool outside;
static void put(void*, int x, int y, int count, const uint16_t* pixels) {
  if (x < 0 || y < 0 || count < 1 || x + count > 240 || y > 239) { outside = true; return; }
  std::copy(pixels, pixels + count, screen + y * 240 + x);
}
static void clear() { std::fill(screen, screen + 240 * 240, 0); outside = false; }
static float farthest(bool nearest = false) {
  float out = nearest ? 1000 : 0;
  for (int y = 0; y < 240; y++) for (int x = 0; x < 240; x++) {
    if (!screen[y * 240 + x]) continue;
    const float r = std::hypot(x - 119.5f, y - 119.5f);
    out = nearest ? std::min(out, r) : std::max(out, r);
  }
  return out;
}

void test_turns_from_base64() {
  const std::vector<uint16_t> t = readTurns("AAAAQP//");   // 0, 16384, 65535
  TEST_ASSERT_EQUAL_UINT32(3, t.size());
  TEST_ASSERT_EQUAL_UINT16(16384, t[1]);
  TEST_ASSERT_EQUAL_UINT16(65535, t[2]);
  TEST_ASSERT_EQUAL_UINT32(1, readTurns("AEA=").size());
  TEST_ASSERT_EQUAL_UINT32(0, readTurns("").size());
  TEST_ASSERT_EQUAL_UINT32(0, readTurns("A?A=").size());
  TEST_ASSERT_EQUAL_UINT32(0, readTurns(nullptr).size());
}

void test_a_stroke_stands_where_its_turn_says() {
  const Geometry g = geometry(Span::Week, 7, 0);
  const struct { uint16_t turn; int x, y; } at[] = {{0, 120, 60}, {16384, 180, 120}, {32768, 120, 180}, {49152, 60, 120}};
  for (auto& a : at) {
    clear();
    drawStroke(g, g.w, a.turn, 0xFFFFFF, 256, nullptr, put, nullptr);
    TEST_ASSERT_EQUAL_HEX16(0xFFFF, screen[a.y * 240 + a.x]);
    TEST_ASSERT_EQUAL_HEX16(0, screen[(239 - a.y) * 240 + 239 - a.x]);
  }
}

void test_every_ring_stays_on_the_display_and_clear_of_the_words() {
  static uint8_t solid[SOLID_BYTES];
  const struct { Span span; int n; } all[] = {{Span::Week, 7}, {Span::Month, 4}, {Span::Month, 5}, {Span::Month, 6}, {Span::Year, 12}, {Span::Total, 1}, {Span::Total, 5}};
  for (auto& s : all) {
    clear();
    std::memset(solid, 0, sizeof(solid));
    for (int i = 0; i < s.n; i++) {
      const Geometry g = geometry(s.span, s.n, i);
      for (int k = 0; k < 240; k++) drawStroke(g, strokeWidth(g, 240), k * 273, shade(i, s.n), 256, solid, put, nullptr);
      drawStroke(g, g.w, 12345, AMBER, 256, solid, put, nullptr);
    }
    TEST_ASSERT_FALSE(outside);
    TEST_ASSERT_TRUE(farthest() < 121);
    TEST_ASSERT_TRUE(farthest(true) > 52);
  }
}

void test_painting_again_darker_changes_only_the_brightness() {
  static uint8_t solid[SOLID_BYTES];
  static uint16_t bright[240 * 240];
  clear();
  std::memset(solid, 0, sizeof(solid));
  const Geometry g = geometry(Span::Total, 2, 0);
  auto paint = [&](int alpha) { for (int k = 0; k < 200; k++) drawStroke(g, strokeWidth(g, 200), k * 327, TEAL, alpha, solid, put, nullptr); };
  paint(256);
  paint(256);
  std::copy(screen, screen + 240 * 240, bright);
  paint(64);
  int same = 0;
  for (int i = 0; i < 240 * 240; i++) if ((bright[i] & 0x07E0) > 0x0300 && bright[i] == screen[i]) same++;
  TEST_ASSERT_EQUAL_INT(0, same);
  paint(256);
  TEST_ASSERT_EQUAL_INT(0, std::memcmp(bright, screen, sizeof(bright)));
}

void test_the_wave_peaks_where_most_messages_are() {
  Wave w;
  TEST_ASSERT_FALSE(w.begin({}));
  TEST_ASSERT_FALSE(w.begin({0, 0, 0}));
  TEST_ASSERT_TRUE(w.begin({4, 6, 3, 9, 5, 7, 4}));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 1, w.swing(3 * Wave::STEPS / 7));
  for (int s = 0; s < Wave::STEPS; s++) TEST_ASSERT_TRUE(w.swing(s) >= 0 && w.swing(s) <= 1.001f);
}

void test_a_frame_of_the_wave_leaves_the_words_alone() {
  std::vector<uint16_t> month;
  for (int i = 0; i < 31; i++) month.push_back(i % 5 == 0 ? 60000 : i * 7);
  for (const std::vector<uint16_t>& bars : {std::vector<uint16_t>{1}, std::vector<uint16_t>{0, 5}, month}) {
    Wave w;
    TEST_ASSERT_TRUE(w.begin(bars));
    for (float t : {0.0f, 0.7f, 5.0f, 89.9f}) {
      clear();
      std::fill(screen + 100 * 240, screen + 101 * 240, 0x1234);
      w.draw(t, put, nullptr);
      TEST_ASSERT_FALSE(outside);
      for (int x = 80; x < 160; x++) TEST_ASSERT_EQUAL_HEX16(0x1234, screen[100 * 240 + x]);
      std::fill(screen + 100 * 240, screen + 101 * 240, 0);
      TEST_ASSERT_TRUE(farthest() < 118);
    }
  }
}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_rules_from_text);
  RUN_TEST(test_weekdays);
  RUN_TEST(test_first_and_last_day_of_the_month);
  RUN_TEST(test_once_a_year);
  RUN_TEST(test_right_before_the_quiet_hours);
  RUN_TEST(test_only_the_longest_time_on_one_day);
  RUN_TEST(test_turns_from_base64);
  RUN_TEST(test_a_stroke_stands_where_its_turn_says);
  RUN_TEST(test_every_ring_stays_on_the_display_and_clear_of_the_words);
  RUN_TEST(test_painting_again_darker_changes_only_the_brightness);
  RUN_TEST(test_the_wave_peaks_where_most_messages_are);
  RUN_TEST(test_a_frame_of_the_wave_leaves_the_words_alone);
  return UNITY_END();
}
