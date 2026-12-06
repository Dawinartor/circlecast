#include "countdown.h"

#include <cstdio>
#include <cstring>
#include <initializer_list>

namespace countdown {

namespace {
bool leap(int y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; }
int daysInMonth(int y, int m) {
  static const int DAYS[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return m == 2 && leap(y) ? 29 : DAYS[m - 1];
}
}  // namespace

bool parseDate(const char* text, int& year, int& month, int& day) {
  if (!text || std::strlen(text) != 10 || text[4] != '-' || text[7] != '-') return false;
  for (int i : {0, 1, 2, 3, 5, 6, 8, 9}) {
    if (text[i] < '0' || text[i] > '9') return false;
  }
  year = (text[0] - '0') * 1000 + (text[1] - '0') * 100 + (text[2] - '0') * 10 + (text[3] - '0');
  month = (text[5] - '0') * 10 + (text[6] - '0');
  day = (text[8] - '0') * 10 + (text[9] - '0');
  return year >= 2000 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

// Howard Hinnant's days_from_civil
long dayNumber(int year, int month, int day) {
  const int y = year - (month <= 2 ? 1 : 0);
  const long era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned mp = static_cast<unsigned>(month + (month > 2 ? -3 : 9));
  const unsigned doy = (153 * mp + 2) / 5 + static_cast<unsigned>(day) - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<long>(doe) - 719468;
}

bool daysUntil(const char* target, int todayYear, int todayMonth, int todayDay, int& days) {
  int y, m, d;
  if (!parseDate(target, y, m, d)) return false;
  days = static_cast<int>(dayNumber(y, m, d) - dayNumber(todayYear, todayMonth, todayDay));
  return true;
}

bool valueText(int days, char* out, size_t size) {
  if (days < 0 || !out || !size) return false;
  if (days == 0) std::snprintf(out, size, "heute");
  else if (days == 1) std::snprintf(out, size, "noch 1 Tag");
  else std::snprintf(out, size, "noch %d Tage", days > MAX_DAYS ? MAX_DAYS : days);
  return true;
}

}  // namespace countdown
