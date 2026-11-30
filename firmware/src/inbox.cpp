#include "inbox.h"
#include <Preferences.h>

static const char* NS = "inbox";

bool loadLastMessage(PagerMessage& msg, bool& acked) {
  Preferences prefs;
  prefs.begin(NS, true);
  bool found = prefs.isKey("text");
  if (found) {
    msg.id      = prefs.getString("id", "");
    msg.from    = prefs.getString("from", "");
    msg.text    = prefs.getString("text", "");
    msg.hasFrom = prefs.getBool("hasFrom", false);
    msg.own     = prefs.getBool("own", false);
    acked       = prefs.getBool("acked", false);
  }
  prefs.end();
  return found;
}

void saveLastMessage(const PagerMessage& msg) {
  Preferences prefs;
  prefs.begin(NS, false);
  prefs.putString("id", msg.id);
  prefs.putString("from", msg.from);
  prefs.putString("text", msg.text);
  prefs.putBool("hasFrom", msg.hasFrom);
  prefs.putBool("own", msg.own);
  prefs.putBool("acked", false);
  prefs.end();
}

void markLastMessageAcked() {
  Preferences prefs;
  prefs.begin(NS, false);
  if (prefs.isKey("text")) prefs.putBool("acked", true);
  prefs.end();
}

// Same message = same backend ID; without an ID (plain text) compare the content
bool sameMessage(const PagerMessage& a, const PagerMessage& b) {
  if (a.id.length() || b.id.length()) return a.id == b.id;
  return a.from == b.from && a.text == b.text;
}

// Backend IDs start with the send time in ms ("1764488400000-a1b2c3"), so they sort by time
bool isOlder(const PagerMessage& a, const PagerMessage& b) {
  if (!a.id.length() || !b.id.length()) return false;
  return a.id < b.id;
}
