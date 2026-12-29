#include "rings_schedule.h"

#include <cstring>

namespace rings {

namespace {
int daysInMonth(int y, int m) {
  static const int DAYS[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return m == 2 && ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) ? 29 : DAYS[m - 1];
}
// 0 = Monday (Sakamoto)
int weekday(int y, int m, int d) {
  static const int T[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
  if (m < 3) y--;
  return (y + y / 4 - y / 100 + y / 400 + T[m - 1] + d + 6) % 7;
}
// 1 to "most" digits, moves on behind them; -1 = none
int number(const char*& p, int most) {
  int out = -1;
  for (; most > 0 && *p >= '0' && *p <= '9'; p++, most--) out = (out < 0 ? 0 : out * 10) + (*p - '0');
  return out;
}
bool skip(const char*& p, char c) {
  if (*p != c) return false;
  p++;
  return true;
}
}  // namespace

bool parseRule(const char* text, Rule& out) {
  out = Rule();
  if (!text || !std::strcmp(text, "off")) return text != nullptr;
  Rule r;
  const char* p = text;
  r.kind = *p;
  if (skip(p, 'w')) {
    r.a = number(p, 1);
    if (r.a < 0 || r.a > 6) return false;
  } else if (skip(p, 'm')) {
    r.a = *p == '1';
    if (!skip(p, '1') && !skip(p, 'l')) return false;
  } else if (skip(p, 'y')) {
    r.a = number(p, 2);
    if (!skip(p, '-')) return false;
    r.b = number(p, 2);
    if (r.a < 1 || r.a > 12 || r.b < 1 || r.b > 31) return false;
  } else {
    return false;
  }
  if (!skip(p, '@')) return false;
  if (std::strcmp(p, "night")) {
    r.minute = number(p, 4);
    if (*p || r.minute < 0 || r.minute > 1435) return false;
  }
  out = r;
  return true;
}

bool onDay(const Rule& rule, int year, int month, int day) {
  switch (rule.kind) {
    case 'w': return weekday(year, month, day) == rule.a;
    case 'm': return day == (rule.a ? 1 : daysInMonth(year, month));
    case 'y': return month == rule.a && day == rule.b;
    default: return false;
  }
}

int startSecond(const Rule& rule, int quietFrom, int quietUntil) {
  if (!rule.kind) return -1;
  if (rule.minute != NIGHT) return rule.minute * 60;
  if (quietFrom == quietUntil) return -1;
  return (quietFrom ? quietFrom : 24) * 3600 - RUN_SECONDS;   // quiet from midnight: the end of the day
}

bool runOn(const Rule (&rules)[SPANS], int year, int month, int day, int quietFrom, int quietUntil, Run& out) {
  out = Run();
  for (int i = SPANS - 1; i >= 0; i--) {
    if (!onDay(rules[i], year, month, day)) continue;
    const int start = startSecond(rules[i], quietFrom, quietUntil);
    if (start < 0) continue;
    out.span = i;
    out.start = start;
    return true;
  }
  return false;
}

}  // namespace rings
