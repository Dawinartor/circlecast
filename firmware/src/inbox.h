// Last received message, kept in NVS so it survives a restart.
// The pager shows it again after boot until the next message arrives or it is acknowledged.
#pragma once

#include <Arduino.h>

struct PagerMessage {
  String id;           // message ID from the backend (empty for plain-text messages)
  String from;
  String text;
  bool hasFrom = false;
  bool own = false;    // sent from this pager
  uint16_t showSeconds = 0;   // > 0 = instant announcement, shown this long and not stored
};

bool loadLastMessage(PagerMessage& msg, bool& acked);   // false = nothing stored yet
void saveLastMessage(const PagerMessage& msg);          // stores it as not acknowledged
void markLastMessageAcked();
bool sameMessage(const PagerMessage& a, const PagerMessage& b);
bool isOlder(const PagerMessage& a, const PagerMessage& b);   // a was sent before b (only known if both have an ID)
