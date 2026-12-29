#include "inbox.h"
#include <Preferences.h>
#include <time.h>
#include "vault_marks.h"

static const char* NS = "inbox";
static const time_t VALID_TIME = 1700000000;   // clock is set (NTP), same check as in main.cpp
static uint16_t keepDays = 0;                  // 0 = not loaded from NVS yet

bool loadLastMessage(PagerMessage& msg) {
  Preferences prefs;
  prefs.begin(NS, true);
  bool found = prefs.isKey("text");
  if (found) {
    msg.id      = prefs.getString("id", "");
    msg.text    = prefs.getString("text", "");
    msg.image   = prefs.getString("image", "");
    msg.own     = prefs.getBool("own", false);
    msg.at      = prefs.getUInt("at", 0);
    msg.circle.foreign = prefs.getBool("cfor", false);
    msg.circle.tag     = prefs.getString("ctag", "");
    msg.circle.color   = prefs.getUInt("ccol", 0);
    msg.circle.channel = prefs.getBool("cch", false);
    msg.vault.state = prefs.getChar("vst", 0);
    msg.vault.seats = prefs.getString("vseats", "");
  }
  prefs.end();
  return found;
}

void saveLastMessage(const PagerMessage& msg) {
  Preferences prefs;
  prefs.begin(NS, false);
  prefs.putString("id", msg.id);
  for (const char* old : {"from", "hasFrom", "acked"}) {   // sender names and acknowledging are gone; older firmware stored them
    if (prefs.isKey(old)) prefs.remove(old);
  }
  prefs.putString("text", msg.text);
  if (msg.image.length()) prefs.putString("image", msg.image);
  else if (prefs.isKey("image")) prefs.remove("image");
  prefs.putBool("own", msg.own);
  prefs.putBool("cfor", msg.circle.foreign);
  prefs.putString("ctag", msg.circle.tag);
  prefs.putUInt("ccol", msg.circle.color);
  prefs.putBool("cch", msg.circle.channel);
  if (msg.vault.state) {
    prefs.putChar("vst", msg.vault.state);
    prefs.putString("vseats", msg.vault.seats);
  } else if (prefs.isKey("vst")) {
    prefs.remove("vst");
    prefs.remove("vseats");
  }
  // Send time for the retention period: from the ID, or the receive time for plain text
  time_t now = time(nullptr);
  uint32_t at = messageTime(msg);
  if (!at && now > VALID_TIME) at = (uint32_t)now;
  prefs.putUInt("at", at);
  prefs.end();
}

void clearLastMessage() {
  Preferences prefs;
  prefs.begin(NS, false);
  for (const char* key : {"id", "from", "text", "hasFrom", "own", "at", "acked", "cfor", "ctag", "ccol", "cch", "image", "vst", "vseats"}) prefs.remove(key);
  prefs.end();
}

// Same message = same backend ID; without an ID (plain text) compare the content
bool sameMessage(const PagerMessage& a, const PagerMessage& b) {
  if (a.id.length() || b.id.length()) return a.id == b.id;
  return a.text == b.text;
}

bool isVaultUpdate(const PagerMessage& a, const PagerMessage& b) {
  if (!a.vault.state || !b.vault.state || !vault_marks::sameKey(a.id.c_str(), b.id.c_str())) return false;
  if (a.vault == b.vault || b.vault.state != 'o' || a.id < b.id) return false;
  vault_marks::Cables now, before;
  vault_marks::parse(a.vault.seats.c_str(), now);
  vault_marks::parse(b.vault.seats.c_str(), before);
  return a.vault.state != 'o' || now.done() > before.done();
}

// Backend IDs start with the send time in ms ("1764488400000-a1b2c3"), so they sort by time
bool isOlder(const PagerMessage& a, const PagerMessage& b) {
  if (!a.id.length() || !b.id.length()) return false;
  return a.id < b.id;
}

uint32_t messageTime(const PagerMessage& m) {
  if (m.id.length()) {
    unsigned long long ms = strtoull(m.id.c_str(), nullptr, 10);
    if (ms / 1000 > (unsigned long long)VALID_TIME) return (uint32_t)(ms / 1000);
  }
  return m.at;
}

bool isExpired(const PagerMessage& m) {
  time_t now = time(nullptr);
  uint32_t at = messageTime(m);
  if (now < VALID_TIME || !at || (uint32_t)now <= at) return false;
  return (uint32_t)now - at > uint32_t(retentionDays()) * 24 * 60 * 60;
}

uint16_t retentionDays() {
  if (!keepDays) {
    Preferences prefs;
    prefs.begin(NS, true);
    keepDays = prefs.getUShort("keepDays", DEFAULT_RETENTION_DAYS);
    prefs.end();
  }
  return keepDays;
}

void setRetentionDays(int days) {
  if (days < 1 || days > 365 || days == retentionDays()) return;
  keepDays = (uint16_t)days;
  Preferences prefs;
  prefs.begin(NS, false);
  prefs.putUShort("keepDays", keepDays);
  prefs.end();
  Serial.printf("Retention %u days\n", keepDays);
}
