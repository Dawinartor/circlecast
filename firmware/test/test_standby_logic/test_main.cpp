// Native tests for the standby logic (pio test -e native): countdown days and value line, the
// layout table generated from circle-layout.js, and the feed symbol of channel messages (v0.8.0).
#include <unity.h>
#include <cstring>
#include <initializer_list>

#include "countdown.h"
#include "standby_layout.h"
#include "feed_icon.h"
#include "rotation.h"

void setUp() {}
void tearDown() {}

static int days(const char* target, int y, int m, int d) {
  int out = -12345;
  TEST_ASSERT_TRUE(countdown::daysUntil(target, y, m, d, out));
  return out;
}

void test_same_day_is_today() {
  TEST_ASSERT_EQUAL_INT(0, days("2026-12-31", 2026, 12, 31));
}

void test_tomorrow_and_later() {
  TEST_ASSERT_EQUAL_INT(1, days("2026-12-07", 2026, 12, 6));
  TEST_ASSERT_EQUAL_INT(25, days("2026-12-31", 2026, 12, 6));
}

void test_across_the_new_year_and_leap_day() {
  TEST_ASSERT_EQUAL_INT(2, days("2027-01-01", 2026, 12, 30));
  TEST_ASSERT_EQUAL_INT(2, days("2028-03-01", 2028, 2, 28));   // 29 Feb in between
  TEST_ASSERT_EQUAL_INT(365, days("2027-12-06", 2026, 12, 6));
}

void test_daylight_saving_change_counts_whole_days() {
  // Calendar dates only: the night of 29 March 2026 (23 hours) is still one day
  TEST_ASSERT_EQUAL_INT(1, days("2026-03-30", 2026, 3, 29));
  TEST_ASSERT_EQUAL_INT(1, days("2026-10-26", 2026, 10, 25));
}

void test_past_is_negative() {
  TEST_ASSERT_EQUAL_INT(-1, days("2026-12-05", 2026, 12, 6));
}

void test_invalid_dates() {
  int out;
  TEST_ASSERT_FALSE(countdown::daysUntil("", 2026, 1, 1, out));
  TEST_ASSERT_FALSE(countdown::daysUntil("2026-02-30", 2026, 1, 1, out));
  TEST_ASSERT_FALSE(countdown::daysUntil("2026-13-01", 2026, 1, 1, out));
  TEST_ASSERT_FALSE(countdown::daysUntil("31.12.2026", 2026, 1, 1, out));
  TEST_ASSERT_FALSE(countdown::daysUntil(nullptr, 2026, 1, 1, out));
}

void test_value_text() {
  char buf[24];
  TEST_ASSERT_TRUE(countdown::valueText(0, buf, sizeof(buf)));
  TEST_ASSERT_EQUAL_STRING("heute", buf);
  TEST_ASSERT_TRUE(countdown::valueText(1, buf, sizeof(buf)));
  TEST_ASSERT_EQUAL_STRING("noch 1 Tag", buf);
  TEST_ASSERT_TRUE(countdown::valueText(12, buf, sizeof(buf)));
  TEST_ASSERT_EQUAL_STRING("noch 12 Tage", buf);
  TEST_ASSERT_TRUE(countdown::valueText(5000, buf, sizeof(buf)));
  TEST_ASSERT_EQUAL_STRING("noch 999 Tage", buf);
  TEST_ASSERT_FALSE(countdown::valueText(-1, buf, sizeof(buf)));   // past: hidden, laid out without it
}

void test_layout_rows() {
  // Nothing chosen: no row
  const StandbyRow& none = standbyRow(0);
  TEST_ASSERT_EQUAL_INT(-1, none.clock);
  TEST_ASSERT_EQUAL_INT(-1, none.value);
  // Clock alone sits in the middle, as before Patch 74
  TEST_ASSERT_EQUAL_INT(120, standbyRow(TEXT_CLOCK).clock);
  TEST_ASSERT_EQUAL_INT(48, standbyRow(TEXT_CLOCK).clockFont);
  // Every combination: only its elements, top to bottom clock, date, countdown value, label
  for (uint8_t bits = 1; bits < 8; bits++) {
    const StandbyRow& r = standbyRow(bits);
    TEST_ASSERT_EQUAL((bits & TEXT_CLOCK) != 0, r.clock >= 0);
    TEST_ASSERT_EQUAL((bits & TEXT_DATE) != 0, r.date >= 0);
    TEST_ASSERT_EQUAL((bits & TEXT_COUNTDOWN) != 0, r.value >= 0);
    TEST_ASSERT_EQUAL((bits & TEXT_COUNTDOWN) != 0, r.label >= 0);
    int last = 0;
    for (int y : {r.clock, r.date, r.value, r.label}) {
      if (y < 0) continue;
      TEST_ASSERT_TRUE(y > last);
      TEST_ASSERT_TRUE(y > 40 && y < 200);
      last = y;
    }
    if (r.clock >= 0) TEST_ASSERT_TRUE(r.clockFont == 48 || r.clockFont == 32);
  }
}

void test_feed_icon_centred_with_its_tag() {
  // Symbol alone: 12 px around the centre
  TEST_ASSERT_EQUAL_INT(12, feed_icon::width(0));
  TEST_ASSERT_EQUAL_INT(114, feed_icon::startX(0));
  // "NEWS" in the 14 px font (8.4 px a character, 34 px): 12 + 5 + 34 = 51, odd widths round
  // like Math.round in circle-layout.js
  TEST_ASSERT_EQUAL_INT(51, feed_icon::width(34));
  TEST_ASSERT_EQUAL_INT(95, feed_icon::startX(34));
  // Tag of 10 characters still inside the circle at the footer line (y = 210: 79 px each side)
  const int w = feed_icon::width(84);
  TEST_ASSERT_TRUE(feed_icon::startX(84) >= 120 - 79);
  TEST_ASSERT_TRUE(feed_icon::startX(84) + w <= 120 + 79);
}


// Display rotation (Patch 89c, v0.8.1): only the four steps the panel can do
void test_rotation_steps() {
  TEST_ASSERT_EQUAL_INT(0, rotation::stepsOf(0));
  TEST_ASSERT_EQUAL_INT(1, rotation::stepsOf(90));
  TEST_ASSERT_EQUAL_INT(2, rotation::stepsOf(180));
  TEST_ASSERT_EQUAL_INT(3, rotation::stepsOf(270));
  TEST_ASSERT_EQUAL_INT(-1, rotation::stepsOf(45));
  TEST_ASSERT_EQUAL_INT(-1, rotation::stepsOf(360));
  TEST_ASSERT_EQUAL_INT(270, rotation::degreesOf(3));
}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_same_day_is_today);
  RUN_TEST(test_tomorrow_and_later);
  RUN_TEST(test_across_the_new_year_and_leap_day);
  RUN_TEST(test_daylight_saving_change_counts_whole_days);
  RUN_TEST(test_past_is_negative);
  RUN_TEST(test_invalid_dates);
  RUN_TEST(test_value_text);
  RUN_TEST(test_layout_rows);
  RUN_TEST(test_feed_icon_centred_with_its_tag);
  RUN_TEST(test_rotation_steps);
  return UNITY_END();
}
