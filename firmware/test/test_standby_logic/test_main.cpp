// Native tests for the standby logic (pio test -e native): countdown days and value line, the
// layout table generated from circle-layout.js, and the feed symbol of channel messages (v0.8.0).
#include <unity.h>
#include <cstring>
#include <initializer_list>

#include "countdown.h"
#include "standby_layout.h"
#include "feed_icon.h"
#include "rotation.h"
#include "vault_marks.h"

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

// ---------- Secret messages (v0.10.0) ----------
void test_vault_cables_from_text() {
  vault_marks::Cables c;
  TEST_ASSERT_TRUE(vault_marks::parse("0:EF9F27:1,3:00B6E7:0,10:FF699C:2", c));
  TEST_ASSERT_EQUAL_INT(3, c.n);
  TEST_ASSERT_EQUAL_INT(10, c.list[2].at);
  TEST_ASSERT_EQUAL_HEX32(0x00B6E7, c.list[1].color);
  TEST_ASSERT_EQUAL_INT(2, c.done());
  for (const char* bad : {"", "0:EF9F27", "0:EF9F27:3", "12:EF9F27:1", "0:EF9F2:1", "0:EF9F27:1;", "x", "0:EF9F27:11"}) {
    TEST_ASSERT_FALSE(vault_marks::parse(bad, c));
    TEST_ASSERT_EQUAL_INT(0, c.n);
  }
  TEST_ASSERT_FALSE(vault_marks::parse(nullptr, c));
  TEST_ASSERT_FALSE(vault_marks::parse("0:EF9F27:0,1:EF9F27:0,2:EF9F27:0,3:EF9F27:0,4:EF9F27:0,5:EF9F27:0,6:EF9F27:0,7:EF9F27:0,8:EF9F27:0", c));
}

void test_vault_letters_belong_to_the_cables_in_turn() {
  vault_marks::Cables c;
  vault_marks::parse("0:EF9F27:1,6:00B6E7:0", c);
  vault_marks::Letters l("Kä se\nab", c);
  // Drawn as "Kä s-" / "e" / "ab": the hyphen is the layout's
  TEST_ASSERT_EQUAL_HEX32(0xEF9F27, l.color("K", 1));
  TEST_ASSERT_EQUAL_HEX32(vault_marks::NOISE, l.color("ä", 2));
  TEST_ASSERT_EQUAL_HEX32(vault_marks::NOISE, l.color(" ", 1));
  TEST_ASSERT_EQUAL_HEX32(0xEF9F27, l.color("s", 1));
  TEST_ASSERT_EQUAL_HEX32(vault_marks::NOISE, l.color("-", 1));
  TEST_ASSERT_EQUAL_HEX32(vault_marks::NOISE, l.color("e", 1));
  TEST_ASSERT_EQUAL_HEX32(0xEF9F27, l.color("a", 1));
  TEST_ASSERT_EQUAL_INT(2, vault_marks::charBytes("ä"));
  TEST_ASSERT_EQUAL_INT(1, vault_marks::charBytes("\xC3"));
}

void test_vault_lines_share_the_edge() {
  vault_marks::Cables c, before;
  vault_marks::parse("4:EF9F27:1,0:00B6E7:0,8:FF699C:2", c);
  // 3 parts of 120 degrees from the top, in the order of the places
  TEST_ASSERT_EQUAL_FLOAT(275, vault_marks::arcOf(c, 1, false).from);
  TEST_ASSERT_EQUAL_FLOAT(285, vault_marks::arcOf(c, 1, false).to);
  TEST_ASSERT_EQUAL_FLOAT(395, vault_marks::arcOf(c, 0, true).from);
  TEST_ASSERT_EQUAL_FLOAT(505, vault_marks::arcOf(c, 0, true).to);
  // A quarter from the top: smooth at the edges, nothing beyond its round end
  const vault_marks::Arc a{270, 360};
  TEST_ASSERT_EQUAL_FLOAT(1, vault_marks::coverage(a, 82, -82));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.5f, vault_marks::coverage(a, 118.5f, -0.5f));
  TEST_ASSERT_EQUAL_FLOAT(1, vault_marks::coverage(a, 116, 1));
  TEST_ASSERT_EQUAL_FLOAT(0, vault_marks::coverage(a, 116, 4));
  TEST_ASSERT_EQUAL_FLOAT(0, vault_marks::coverage(a, -82, -82));
  TEST_ASSERT_EQUAL_FLOAT(0, vault_marks::coverage(a, 0, 0));
  // Only a cable that was open before grows
  vault_marks::parse("4:EF9F27:0,0:00B6E7:0,8:FF699C:0", before);
  TEST_ASSERT_TRUE(vault_marks::isNew(c, before, 0));
  TEST_ASSERT_FALSE(vault_marks::isNew(c, before, 1));
  TEST_ASSERT_FALSE(vault_marks::isNew(c, before, 2));
  TEST_ASSERT_FALSE(vault_marks::isNew(c, c, 0));
  TEST_ASSERT_FALSE(vault_marks::isNew(c, vault_marks::Cables{}, 0));
}

void test_vault_key_of_a_message() {
  TEST_ASSERT_TRUE(vault_marks::sameKey("1764488400000-1764480000000-a1b2c3", "1764499900000-1764480000000-a1b2c3"));
  TEST_ASSERT_FALSE(vault_marks::sameKey("1764488400000-1764480000000-a1b2c3", "1764488400000-1764480000000-a1b2c4"));
  TEST_ASSERT_FALSE(vault_marks::sameKey("", ""));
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
  RUN_TEST(test_vault_cables_from_text);
  RUN_TEST(test_vault_letters_belong_to_the_cables_in_turn);
  RUN_TEST(test_vault_lines_share_the_edge);
  RUN_TEST(test_vault_key_of_a_message);
  return UNITY_END();
}
