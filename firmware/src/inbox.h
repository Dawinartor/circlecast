// Last received message, kept in NVS so it survives a restart.
// The pager shows it until the next message arrives, also after a restart or reconnect
// (there is no acknowledging any more since v0.7.0).
// After the retention period (RETENTION_DAYS in the backend, sent as desired property
// "retentionDays") without a new message, the stored message is dropped.
#pragma once

#include <Arduino.h>
#include "circle_mark.h"

struct PagerMessage {
  String id;           // message ID from the backend (empty for plain-text messages)
  String text;
  bool own = false;    // sent from this pager (no sender names: only this is shown, as a dot)
  uint16_t showSeconds = 0;   // > 0 = instant announcement, shown this long and not stored
  uint32_t at = 0;            // send time (Unix seconds) as stored, 0 = unknown
  String image;               // a picture (v0.9.0): its reference for the download, the JPEG is in image_store.h
  VaultMark vault;            // a secret message and how far the circle is (v0.10.0)
  CircleMark circle;          // set for messages of other circles (listener pagers) and of channels
};

constexpr uint16_t DEFAULT_RETENTION_DAYS = 14;   // until the backend sends its own value

bool loadLastMessage(PagerMessage& msg);                // false = nothing stored yet
void saveLastMessage(const PagerMessage& msg);
void clearLastMessage();                                // the retention setting stays
bool sameMessage(const PagerMessage& a, const PagerMessage& b);
// a is the stored secret message b with another cable, or its end (v0.10.0): shown in place, without
// the animation. Never one that is behind what is stored
bool isVaultUpdate(const PagerMessage& a, const PagerMessage& b);
bool isOlder(const PagerMessage& a, const PagerMessage& b);   // a was sent before b (only known if both have an ID)
uint32_t messageTime(const PagerMessage& m);            // send time from the ID, else the stored time, 0 = unknown
bool isExpired(const PagerMessage& m);                  // older than the retention period (false without valid clock)
uint16_t retentionDays();
void setRetentionDays(int days);                        // 1-365, stored in NVS if it changed
