// CircleCast firmware: ESP32-C3 SuperMini + GC9A01 (round, 240x240)
// Receives cloud-to-device messages from Azure IoT Hub via MQTT and displays them.
//
// BOOT button: hold 2 s = send QR for the phone (again = back), 8 s = setup. A short press only
// ends an announcement, the send confirmation or the standby preview early (no acknowledging
// since v0.7.0: the pager always shows the newest message, also after a restart).
// First boot (or hold BOOT for 8 s): setup portal with its own access point, where
// Wi-Fi and a pairing PIN are entered. After the restart the pager exchanges the PIN
// with the backend for its IoT Hub credentials and stores them in flash.

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <time.h>
#include <mbedtls/md.h>
#include <mbedtls/base64.h>
#include <ArduinoJson.h>

#include "pins.h"
#include "display.h"
#include "config.h"
#include "portal.h"
#include "claim.h"
#include "logo.h"
#include "inbox.h"
#include "ota.h"
#include "standby.h"
#include "image_load.h"
#include "image_store.h"
#include "rings.h"

PagerConfig cfg;
IotHubCredentials hub;
bool online = false;
bool everConnected = false;

// After the first connect, IoT Hub delivers messages that were queued while the pager was
// offline, and the device twin brings the newest circle message (it never expires, unlike
// queued messages). Both are collected for a short time and only the newest one is shown.
constexpr uint32_t CATCH_UP_MS = 3000;
uint32_t catchUpUntil = 0;     // 0 = not collecting
PagerMessage catchUpLatest;
bool catchUpHasMessage = false;

String sendPageUrl();   // defined below
void toggleSendQr();    // defined below
void endInstant();      // defined below
void endConfirm();      // defined below
void endPreview();      // defined below
void endRings();        // defined below

// Overlays: the send QR and instant announcements sit on top of the normal screen.
// While one is shown, incoming messages wait and are animated in afterwards.
bool sendQrShown = false;
bool returnToMessage = false;   // a message was on screen when the QR was opened
bool messageWaiting = false;    // a new message arrived while an overlay or the standby was shown

// Standby during the quiet hours (see standby.h): logo and/or time, messages wait until it ends
bool standbyActive = false;

// Instant announcement from the admin: shown for a fixed time, then back to the previous screen
enum class Screen { Logo, Message, SendQr };
bool instantActive = false;
uint32_t instantStart = 0;
uint32_t instantMs = 0;
Screen instantReturn = Screen::Logo;
String lastInstantId;
constexpr uint16_t INSTANT_MAX_SECONDS = 600;

// Standby preview from the send page: the standby screen for a few seconds, also outside the
// quiet hours, then back to the previous screen
bool previewActive = false;
uint32_t previewStart = 0;
uint32_t previewMs = 0;
constexpr int PREVIEW_MAX_SECONDS = 60;

// Growth rings (v0.11.0, see rings.h): 90 seconds, usually until the quiet hours begin, or a few
// seconds as a preview from the send page. Like the preview above they give way to announcements.
bool ringsActive = false;
uint32_t ringsStart = 0;
uint32_t ringsMs = 0;

// The send QR closes by itself after a while, or as soon as the backend confirms a sent message
constexpr uint32_t QR_TIMEOUT_MS = 2 * 60 * 1000;
constexpr uint32_t CONFIRM_MS = 4000;
uint32_t qrShownAt = 0;
bool confirmActive = false;     // "In der Warteschlange" confirmation on screen
uint32_t confirmShownAt = 0;

// The stored message is dropped after the retention period; checked at boot and every hour
constexpr uint32_t EXPIRY_CHECK_MS = 60UL * 60 * 1000;

constexpr uint32_t LONG_PRESS_MS = 2000;
constexpr uint32_t SETUP_PRESS_MS = 8000;

// ---------- BOOT button ----------
// short press = ends an announcement, the send confirmation or the standby preview early,
//               nothing else (acknowledging is gone since v0.7.0)
// hold 2 s = open the send QR, or close it and go back to the previous screen.
//            Fires while still holding, so the QR shows up without letting go.
// hold 8 s = setup portal, from any screen
void checkButton() {
  static uint32_t pressedAt = 0;
  static bool longHandled = false;
  bool down = digitalRead(PIN_BTN) == LOW;
  if (down && pressedAt == 0) {
    pressedAt = millis();
    longHandled = false;
  }
  if (down) {
    uint32_t held = millis() - pressedAt;
    if (held >= SETUP_PRESS_MS) {
      showInfo("Setup startet ...");
      delay(500);
      runSetupPortal(cfg);
    }
    if (held >= LONG_PRESS_MS && !longHandled) {
      longHandled = true;
      if (online && ringsActive) endRings();
      if (online && !instantActive && !confirmActive && !previewActive) toggleSendQr();
    }
    return;
  }
  if (pressedAt != 0) {
    uint32_t held = millis() - pressedAt;
    pressedAt = 0;
    if (longHandled || !online) return;
    if (instantActive) {                      // short press ends an announcement early
      if (held > 50) endInstant();
      return;
    }
    if (confirmActive) {                      // ... and the send confirmation
      if (held > 50) endConfirm();
      return;
    }
    if (previewActive) {                      // ... and the standby preview
      if (held > 50) endPreview();
      return;
    }
    if (ringsActive) {                        // ... and the growth rings
      if (held > 50) endRings();
      return;
    }
  }
}

// delay() that keeps reacting to the button
void waitMs(uint32_t ms) {
  uint32_t start = millis();
  while (millis() - start < ms) {
    checkButton();
    logoTick();
    delay(20);
  }
}

// ---------- SAS token ----------
String urlEncode(const String& s) {
  const char* hex = "0123456789ABCDEF";
  String out;
  for (char c : s) {
    if (isalnum((unsigned char)c) || c == '-' || c == '_' || c == '.' || c == '~') {
      out += c;
    } else {
      out += '%';
      out += hex[(c >> 4) & 0x0F];
      out += hex[c & 0x0F];
    }
  }
  return out;
}

String makeSasToken(time_t expiry) {
  String resource = urlEncode(hub.host + "/devices/" + hub.deviceId);
  String toSign = resource + "\n" + String((long)expiry);

  uint8_t key[64];
  size_t keyLen = 0;
  if (mbedtls_base64_decode(key, sizeof(key), &keyLen,
        (const uint8_t*)hub.key.c_str(), hub.key.length()) != 0) {
    return "";
  }

  uint8_t hmac[32];
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),
                  key, keyLen,
                  (const uint8_t*)toSign.c_str(), toSign.length(), hmac);

  unsigned char sig[64];
  size_t sigLen = 0;
  mbedtls_base64_encode(sig, sizeof(sig) - 1, &sigLen, hmac, sizeof(hmac));
  sig[sigLen] = '\0';

  return "SharedAccessSignature sr=" + resource +
         "&sig=" + urlEncode(String((char*)sig)) +
         "&se=" + String((long)expiry);
}

// ---------- Send token ----------
// HMAC-SHA256(device key, "send-v1"), base64url, 16 chars. The backend computes the same.
String sendToken() {
  uint8_t key[64];
  size_t keyLen = 0;
  if (mbedtls_base64_decode(key, sizeof(key), &keyLen,
        (const uint8_t*)hub.key.c_str(), hub.key.length()) != 0) {
    return "";
  }
  const char* context = "send-v1";
  uint8_t hmac[32];
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),
                  key, keyLen, (const uint8_t*)context, strlen(context), hmac);

  unsigned char b64[64];
  size_t b64Len = 0;
  mbedtls_base64_encode(b64, sizeof(b64) - 1, &b64Len, hmac, sizeof(hmac));
  String token;
  for (size_t i = 0; i < b64Len && token.length() < 16; i++) {
    char c = b64[i];
    if (c == '+') c = '-';
    else if (c == '/') c = '_';
    else if (c == '=') break;
    token += c;
  }
  return token;
}

String sendPageUrl() {
  return String(SEND_PAGE_URL) + "#" + hub.deviceId + "." + sendToken();
}

// ---------- MQTT ----------
WiFiClientSecure tls;
PubSubClient mqtt(tls);
time_t tokenExpiry = 0;
// The SAS token is renewed by reconnecting shortly before it expires. Every connect used to
// fetch the twin (~0.8 KB = 2 of the IoT Hub free tier's 0.5 KB units) and report the device
// info (1 unit): with a 1 hour token that was ~72 units per pager and day without a single
// message, too much for 100 pagers within 8,000 a day. Now the token lasts a day, and a planned
// renewal fetches nothing (see connectMqtt).
constexpr time_t TOKEN_LIFETIME = 24 * 60 * 60;
bool renewingToken = false;   // the current reconnect only renews the token, nothing was lost

bool overlayShown() {
  return sendQrShown || instantActive || confirmActive || previewActive || ringsActive;
}

// Draws a stored message right away: its text, or its picture from the flash (Patch 93)
// before: the secret message as it was shown until now
void showMessageNow(const PagerMessage& m, const VaultMark* before = nullptr) {
  if (!m.image.length()) {
    showCircleMessage(m.text, m.own, m.circle, m.vault, before);
    return;
  }
  logoHide();
  if (m.image == imageStoredId() && imageDrawStored(m.circle)) return;
  Serial.println("Picture not readable");
  showInfo("Bild nicht\nverfügbar");
}

// The stored message and its picture belong together
void storeMessage(const PagerMessage& m) {
  saveLastMessage(m);
  if (!m.image.length()) imageClear();
}

void forgetMessage() {
  clearLastMessage();
  imageClear();
}

void notify(const PagerMessage& m) {
  // Don't pull an overlay away (e.g. while someone is scanning), and keep the quiet hours quiet
  if (overlayShown() || standbyActive) {
    messageWaiting = true;
    return;
  }
  logoNotify(m.text, m.own, m.circle, m.image.length() > 0, m.vault);   // a picture too comes with the logo's animation (Patch 93b)
}

// A message arrived while an overlay was shown: animate it in now. false = nothing waiting
bool showWaitingMessage() {
  if (!messageWaiting) return false;
  messageWaiting = false;
  PagerMessage last;
  if (!loadLastMessage(last)) return false;
  logoReady();
  notify(last);
  return true;
}

// Redraws the stored message immediately, without the logo animation
void showStoredMessage() {
  PagerMessage last;
  if (!loadLastMessage(last)) {
    logoReady();
    return;
  }
  showMessageNow(last);
}

void toggleSendQr() {
  if (!sendQrShown) {
    returnToMessage = !logoIsIdle();          // message or message animation on screen
    sendQrShown = true;
    qrShownAt = millis();
    showSendQr(sendPageUrl());
    return;
  }
  sendQrShown = false;
  if (standbyActive) {
    standbyDraw();
    return;
  }
  if (showWaitingMessage()) return;
  if (returnToMessage) showStoredMessage();
  else logoReady();
}

// ---------- Send confirmation ----------
// The backend confirms a message sent from this pager's QR: show it briefly, then go back
void startConfirm() {
  if (!sendQrShown) return;                   // QR already closed: nothing to confirm on screen
  sendQrShown = false;
  confirmActive = true;
  confirmShownAt = millis();
  showQueued();
}

void endConfirm() {
  confirmActive = false;
  if (standbyActive) {
    standbyDraw();
    return;
  }
  if (showWaitingMessage()) return;
  if (returnToMessage) showStoredMessage();
  else logoReady();
}

// Called from loop(): QR timeout and end of the confirmation
void tickSendQr() {
  if (sendQrShown && millis() - qrShownAt >= QR_TIMEOUT_MS) toggleSendQr();
  if (confirmActive && millis() - confirmShownAt >= CONFIRM_MS) endConfirm();
}

// ---------- Instant announcements ----------
void startInstant(const PagerMessage& m) {
  if (m.id.length() && m.id == lastInstantId) return;   // redelivery
  lastInstantId = m.id;
  if (previewActive) endPreview();                      // the announcement goes first
  if (ringsActive) endRings();
  if (!instantActive) {
    if (sendQrShown) instantReturn = Screen::SendQr;
    else if (confirmActive) instantReturn = returnToMessage ? Screen::Message : Screen::Logo;
    else instantReturn = logoIsIdle() ? Screen::Logo : Screen::Message;
  }
  sendQrShown = false;
  confirmActive = false;
  instantActive = true;
  instantStart = millis();
  uint16_t seconds = m.showSeconds > INSTANT_MAX_SECONDS ? INSTANT_MAX_SECONDS : m.showSeconds;
  instantMs = uint32_t(seconds) * 1000;
  showAnnouncement(m.text, m.circle);
}

void endInstant() {
  instantActive = false;
  if (instantReturn == Screen::SendQr) {
    sendQrShown = true;
    qrShownAt = millis();
    showSendQr(sendPageUrl());
    return;
  }
  if (standbyActive) {
    standbyDraw();
    return;
  }
  if (showWaitingMessage()) return;
  if (instantReturn == Screen::Message) showStoredMessage();
  else logoReady();
}

// Called from loop(): shrinks the countdown ring and ends the announcement on time
void tickInstant() {
  static uint32_t lastDraw = 0;
  if (!instantActive) return;
  uint32_t elapsed = millis() - instantStart;
  if (elapsed >= instantMs) {
    endInstant();
    return;
  }
  if (millis() - lastDraw >= 1000) {
    lastDraw = millis();
    drawAnnouncementProgress(1.0f - float(elapsed) / instantMs);
  }
}

// ---------- Standby preview ----------
// Asked for on the send page: the standby screen with the saved choice (logo/clock, format,
// brightness) for a few seconds. An open send QR or confirmation closes, the phone already
// has the page. An announcement from the admin is not interrupted.
void startPreview(int seconds) {
  if (instantActive) return;
  if (ringsActive) endRings();
  if (sendQrShown || confirmActive) {         // returnToMessage was set when the QR opened
    sendQrShown = false;
    confirmActive = false;
  } else if (!previewActive && !standbyActive) {
    returnToMessage = !logoIsIdle();          // message or message animation on screen
  }
  previewActive = true;
  previewStart = millis();
  previewMs = uint32_t(constrain(seconds, 1, PREVIEW_MAX_SECONDS)) * 1000;
  Serial.printf("Standby preview for %u s\n", unsigned(previewMs / 1000));
  standbyDraw();
}

void endPreview() {
  previewActive = false;
  if (standbyActive) {                        // real quiet hours: stay in standby
    standbyDraw();
    return;
  }
  standbyEnd();                               // normal brightness again
  if (showWaitingMessage()) return;
  if (returnToMessage) showStoredMessage();
  else logoReady();
}

// Called from loop()
void tickPreview() {
  if (previewActive && millis() - previewStart >= previewMs) endPreview();
}

// ---------- Growth rings ----------
void showRings(uint32_t ms) {
  if (sendQrShown || confirmActive) {         // only a preview gets here with them, like startPreview
    sendQrShown = false;
    confirmActive = false;
  } else if (!standbyActive) {
    returnToMessage = !logoIsIdle();          // message or message animation on screen
  }
  if (standbyActive) applyBrightness(loadBrightness());   // a preview at night: the standby may be dark
  logoHide();
  ringsActive = true;
  ringsStart = millis();
  ringsMs = ms;
  Serial.printf("Rings for %u s\n", unsigned(ms / 1000));
  ringsShow();
}

void endRings() {
  ringsActive = false;
  ringsFree();
  if (!standbyActive && !catchUpUntil && standbyDue()) {   // they end when the quiet hours begin
    standbyActive = true;
    Serial.println("Standby: quiet hours");
  }
  if (standbyActive) {
    standbyDraw();
    return;
  }
  if (showWaitingMessage()) return;
  if (returnToMessage) showStoredMessage();
  else logoReady();
}

// Asked for on the send page. The callback only takes note of it, tickRings loads the picture.
int ringsPreviewSpan = -1;
uint32_t ringsPreviewMs = 0;
void wantRingsPreview(const char* span, int seconds) {
  const char* names[] = {"week", "month", "year", "total"};
  ringsPreviewSpan = 0;
  for (int i = 0; i < 4; i++) {
    if (strcmp(span, names[i]) == 0) ringsPreviewSpan = i;
  }
  ringsPreviewMs = uint32_t(constrain(seconds, 1, PREVIEW_MAX_SECONDS)) * 1000;
}

// Called from loop(): loads the picture 2 to 5 minutes before (every pager at another moment, so
// not all ask at once), shows it on time and takes it away again. Whatever goes wrong only means
// that nothing is shown today.
constexpr int RINGS_SECONDS = 90;
constexpr int RINGS_MIN_SECONDS = 20;         // less is not worth it, e.g. an announcement was in the way
constexpr int RINGS_LOAD_LATEST = 120;        // seconds before the start
constexpr int RINGS_LOAD_SPREAD = 180;
constexpr uint32_t RINGS_RETRY_MS = 30000;
void tickRings() {
  if (ringsActive) {
    if (millis() - ringsStart >= ringsMs) endRings();
    else ringsTick();
    return;
  }
  if (ringsPreviewSpan >= 0) {
    const int span = ringsPreviewSpan;
    ringsPreviewSpan = -1;
    if (!online || catchUpUntil || instantActive) return;
    String error = ringsLoad(span, hub.deviceId, sendToken());
    if (error.length()) Serial.printf("Rings preview: %s\n", error.c_str());
    else {
      if (previewActive) endPreview();
      showRings(ringsPreviewMs);
    }
    return;
  }

  static uint32_t lastCheck = 0;
  static uint32_t nextTry = 0;
  static long doneDay = 0;
  if (millis() - lastCheck < 1000) return;
  lastCheck = millis();
  if (standbyActive) ringsFree();
  if (!online || catchUpUntil || standbyActive) return;
  const RingsPlan plan = ringsPlan(standbyQuietFrom(), standbyQuietUntil());
  if (!plan.today || plan.day == doneDay) return;
  const long left = RINGS_SECONDS + plan.untilStart;   // until the end
  if (left < RINGS_MIN_SECONDS) {
    ringsFree();
    return;
  }
  static const int spread = [] {
    uint32_t h = 0;
    for (char c : hub.deviceId) h = h * 31 + (uint8_t)c;
    return int(h % RINGS_LOAD_SPREAD);
  }();
  if (!ringsLoaded(plan.span)) {
    if (plan.untilStart > RINGS_LOAD_LATEST + spread || (int32_t)(millis() - nextTry) < 0) return;
    if (overlayShown()) return;                // loading blocks for a moment, not while someone scans
    nextTry = millis() + RINGS_RETRY_MS;
    String error = ringsLoad(plan.span, hub.deviceId, sendToken());
    if (error.length()) {
      Serial.printf("Rings: %s\n", error.c_str());
      if (error == "HTTP 401" || error == "HTTP 403") doneDay = plan.day;   // add-on off: not today
    }
    return;
  }
  if (ringsEmpty()) {                          // no message in that time: nothing to look at
    doneDay = plan.day;
    ringsFree();
    return;
  }
  if (plan.untilStart > 0 || overlayShown()) return;
  doneDay = plan.day;
  showRings(uint32_t(left) * 1000 + 1500);     // into the quiet hours, so nothing flashes up in between
}

// Drops the stored message once it is older than the retention period. If it is on screen,
// the logo comes back; overlays return to the logo instead of the message. true = dropped.
bool discardExpiredMessage() {
  PagerMessage last;
  if (!loadLastMessage(last) || !isExpired(last)) return false;
  forgetMessage();
  Serial.printf("Stored message older than %u days, discarded\n", retentionDays());
  returnToMessage = false;
  if (instantReturn == Screen::Message) instantReturn = Screen::Logo;
  if (!overlayShown() && !standbyActive && !logoIsIdle()) logoAck();
  return true;
}

// Called from loop()
void tickExpiry() {
  static uint32_t lastCheck = 0;
  static bool checked = false;
  if (checked && millis() - lastCheck < EXPIRY_CHECK_MS) return;
  checked = true;
  lastCheck = millis();
  discardExpiredMessage();
}

// ---------- Pictures (Patch 93, v0.9.0) ----------
// A picture message only brings a reference ("image"). The pager loads the JPEG over HTTPS while MQTT
// stays connected; what is on screen stays until the new picture is complete and stored. The
// callbacks only take note of it, tickPicture loads it from loop().
constexpr int PICTURE_QUICK_TRIES = 3;
constexpr uint32_t PICTURE_RETRY_MS = 10000;                 // 10 s, then 20 s
constexpr uint32_t PICTURE_RETRY_LATER_MS = 15UL * 60 * 1000;   // e.g. the backend is not reachable
bool pictureWanted = false;
PagerMessage picture;            // the message whose picture is still to be loaded
int pictureTries = 0;
uint32_t pictureNextTry = 0;

bool pictureMissing(const PagerMessage& m) {
  return m.image.length() && m.image != imageStoredId();
}

void wantPicture(const PagerMessage& m) {
  if (pictureWanted && (sameMessage(m, picture) || isOlder(m, picture))) return;   // also comes through the twin
  pictureWanted = true;
  picture = m;
  pictureTries = 0;
  pictureNextTry = millis();
}

// Called from loop()
void tickPicture() {
  if (!pictureWanted || !online || catchUpUntil || overlayShown() || (int32_t)(millis() - pictureNextTry) < 0) return;
  PagerMessage last;
  if (isExpired(picture) || (loadLastMessage(last) && (sameMessage(picture, last) || isOlder(picture, last)))) {
    pictureWanted = false;       // a newer message came meanwhile
    return;
  }
  uint32_t start = millis();
  String error;
  {
    ImageData jpeg;              // freed before the picture is drawn from the flash
    error = imageDownload("/api/device/image?id=" + picture.image, hub.deviceId, sendToken(), jpeg);
    if (!error.length() && !imageSave(picture.image, jpeg.data, jpeg.size)) error = "not stored in flash";
    if (!error.length()) Serial.printf("Picture loaded: %u B in %lu ms\n", (unsigned)jpeg.size, (unsigned long)(millis() - start));
  }
  if (!error.length()) {
    pictureWanted = false;
    storeMessage(picture);
    notify(picture);
    return;
  }
  if (error == "HTTP 404" || error == "HTTP 401") {   // deleted, or no longer in that circle
    Serial.printf("Picture: %s, given up\n", error.c_str());
    pictureWanted = false;
    return;
  }
  pictureTries++;
  uint32_t wait = pictureTries < PICTURE_QUICK_TRIES ? PICTURE_RETRY_MS * pictureTries : PICTURE_RETRY_LATER_MS;
  pictureNextTry = millis() + wait;
  Serial.printf("Picture: %s, trying again in %lu s\n", error.c_str(), (unsigned long)(wait / 1000));
}

// The secret message on the display changed (v0.10.0): no arrival again, only the line of the cable
// that went in grows and its letters show
void updateVault(const PagerMessage& m, const VaultMark& before) {
  storeMessage(m);
  Serial.printf("Vault: %c\n", m.vault.state);
  if (messageWaiting || overlayShown() || standbyActive) return;   // shown from the flash when that ends
  if (logoVisible()) notify(m);   // its arrival is still running
  else showMessageNow(m, &before);
}

// New message: store it and show it, unless it is the one already stored (redelivery),
// an older one (e.g. from the twin after a reconnect) or past the retention period
void handleMessage(const PagerMessage& m) {
  if (isExpired(m)) {
    Serial.println("Message past the retention period, ignored");
    return;
  }
  PagerMessage last;
  const bool hasLast = loadLastMessage(last);
  if (hasLast && isVaultUpdate(m, last)) {
    updateVault(m, last.vault);
    return;
  }
  if (hasLast && (sameMessage(m, last) || isOlder(m, last))) {
    Serial.println("Message already shown or older, ignored");
    return;
  }
  if (pictureMissing(m)) {
    wantPicture(m);
    return;
  }
  storeMessage(m);
  notify(m);
}

// End of the catch-up window: show the newest queued message, or else the stored one
void finishCatchUp() {
  catchUpUntil = 0;
  discardExpiredMessage();
  PagerMessage last;
  bool hasLast = loadLastMessage(last);
  if (catchUpHasMessage && hasLast && isVaultUpdate(catchUpLatest, last)) {   // cables that went in meanwhile
    storeMessage(catchUpLatest);
    last = catchUpLatest;
  }
  bool fresh = catchUpHasMessage && !(hasLast && (sameMessage(catchUpLatest, last) || isOlder(catchUpLatest, last)));
  if (fresh && pictureMissing(catchUpLatest)) {
    wantPicture(catchUpLatest);  // the stored message shows until it is loaded
    fresh = false;
  }
  if (fresh) {
    storeMessage(catchUpLatest);
    notify(catchUpLatest);
  } else if (hasLast) {
    notify(last);   // after a restart: the pager never boots into an empty logo
  }
  catchUpHasMessage = false;
}

// Catch-up after boot: keep the newest candidate. Queued messages arrive in order;
// the twin message can come before or after them, so compare IDs where possible.
void offerCatchUp(const PagerMessage& m) {
  if (isExpired(m)) return;
  if (catchUpHasMessage && isOlder(m, catchUpLatest)) return;
  catchUpLatest = m;
  catchUpHasMessage = true;
}

// Reads a circle message object (cloud-to-device message or twin "lastMessage"):
//   {"id":"…","text":"…","own":true|false,"showSeconds":n,"circle":{"tag":"TIC","color":"#RRGGBB"},
//    "channel":{"tag":"NEWS","color":"#RRGGBB","type":"rss"},"image":"<circle>.<message>",
//    "vault":{"state":"open|cracked|lost","seats":"2:00B6E7:1,4:FF699C:0"}}
// "image" (Patch 93): a picture, "text" is then only for firmware before v0.9.0.
// "circle" comes on pagers that receive all circles, for messages of other circles, and with a
// channel message for firmware before v0.8.0; "channel" (Patch 79) wins over it.
// "vault" (v0.10.0): a secret message, "text" is what may be read of it right now.
// false = no text, not a message.
bool readMessage(JsonVariantConst v, PagerMessage& m) {
  if (!v["text"].is<const char*>()) return false;
  m.id          = v["id"] | "";
  m.text        = v["text"].as<String>();
  m.own         = v["own"] | false;
  m.showSeconds = v["showSeconds"] | 0;
  m.image       = v["image"] | "";
  if (m.image.length() > 80) m.image = "";
  for (char ch : m.image) {                    // goes into a URL
    if (!isalnum((unsigned char)ch) && ch != '-' && ch != '.') { m.image = ""; break; }
  }
  JsonVariantConst ch = v["channel"];
  JsonVariantConst c = ch.is<JsonObjectConst>() ? ch : v["circle"];
  m.circle = CircleMark();
  if (c.is<JsonObjectConst>()) {
    m.circle.foreign = true;
    m.circle.channel = ch.is<JsonObjectConst>();
    m.circle.tag     = c["tag"] | "";
    m.circle.color   = parseCircleColor(c["color"] | "");
  }
  m.vault = VaultMark();
  const char* state = v["vault"]["state"] | "";
  if (!strcmp(state, "open") || !strcmp(state, "cracked") || !strcmp(state, "lost")) {
    m.vault.state = state[0];
    m.vault.seats = v["vault"]["seats"] | "";
    if (m.vault.seats.length() > 100) m.vault.seats = "";   // 8 cables are 97 characters at most
  }
  return true;
}

// "lastMessage": {"id":"…","clear":true} (Patch 79): moved into a circle without messages.
// The stored message goes and the logo comes back, unless the stored one is newer than the
// marker (then it came after the move). Returns true if it was such a marker.
bool applyClear(JsonVariantConst v) {
  if (!(v["clear"] | false)) return false;
  PagerMessage marker;
  marker.id = v["id"] | "";
  if (pictureWanted && isOlder(picture, marker)) pictureWanted = false;
  PagerMessage stored;
  if (!loadLastMessage(stored)) return true;                       // nothing shown anyway
  if (stored.id.length() && isOlder(marker, stored)) return true;  // a newer message is shown
  forgetMessage();
  messageWaiting = false;
  Serial.printf("Twin: cleared (%s)\n", marker.id.c_str());
  // An overlay or the standby is on screen: the logo shows when it ends (nothing stored)
  if (!overlayShown() && !standbyActive && !logoIsIdle()) logoAck();
  return true;
}

// Newest circle message from the twin (after connect or as a live change)
void onTwinMessage(const PagerMessage& m) {
  if (catchUpUntil) {
    offerCatchUp(m);
    return;
  }
  // Reconnect or live change: shown only if it is newer than the stored one.
  // A stored plain-text test message has no ID to compare, so leave it on screen.
  PagerMessage stored;
  if (loadLastMessage(stored) && !stored.id.length()) return;
  handleMessage(m);
}

// ---------- Device twin ----------
// Desired properties, set by the backend:
//   "lastMessage"  newest circle message (read after every connect)
//   "brightness"   backlight in percent, set on the send page (read after connect and live)
//   "rotation"     0, 90, 180 or 270 degrees, set on the send page (v0.8.1, read after connect and live)
//   "rings"      when the growth rings come on, set on the send page (v0.11.0, see rings.h)
//   "retentionDays" days the stored message is kept (RETENTION_DAYS, read after connect and live)
//   "ota"          firmware update for official builds (see ota.h, read after connect and live)
// Reported properties, set by the pager: "wifi" (network name), "firmware" (version) and
// "firmwareBuilt" (build date), shown under "Geräteinfo" on the send page, plus "chip",
// "channel" (official / dev) and "ota" (state of the last update) for the admin page.
const char* TWIN_RES_PREFIX = "$iothub/twin/res/";
const char* TWIN_DESIRED_PREFIX = "$iothub/twin/PATCH/properties/desired/";
const char* METHOD_PREFIX = "$iothub/methods/POST/";   // direct methods: .../POST/<name>/?$rid=<id>
const char* FIRMWARE_BUILD = __DATE__;   // e.g. "Nov 30 2026"
uint32_t twinRequestId = 0;

void requestTwin() {
  String topic = "$iothub/twin/GET/?$rid=" + String(++twinRequestId);
  if (!mqtt.publish(topic.c_str(), "")) Serial.println("Twin request failed");
}

void reportDeviceInfo() {
  JsonDocument doc;
  doc["wifi"] = WiFi.SSID();
  doc["firmware"] = firmwareVersion();
  doc["firmwareBuilt"] = FIRMWARE_BUILD;
  doc["chip"] = firmwareChip();
  doc["channel"] = firmwareChannel();
  fillOtaReport(doc["ota"].to<JsonObject>());
  String body;
  serializeJson(doc, body);
  // Each report is a twin update the IoT Hub counts. Reported properties stay in the twin, so
  // the same values are only sent again after a restart (this RAM copy is gone then).
  static String lastReport;
  if (body == lastReport) return;
  String topic = "$iothub/twin/PATCH/properties/reported/?$rid=" + String(++twinRequestId);
  if (mqtt.publish(topic.c_str(), body.c_str())) lastReport = body;
  else Serial.println("Twin report failed");
}

// Brightness, rotation and retention period. A shorter retention period applies right away.
void applyDesiredSettings(JsonVariantConst desired) {
  bool brightness = desired["brightness"].is<int>();
  if (brightness) applyBrightness(desired["brightness"].as<int>());
  // A new rotation only applies to what is drawn next: draw the current screen again. An
  // overlay (send QR, announcement, confirmation) keeps its look until it closes.
  bool rotated = desired["rotation"].is<int>() && applyRotation(desired["rotation"].as<int>());
  if (rotated && ringsActive) ringsShow();
  if (rotated && !overlayShown() && !standbyActive) {
    tft.fillScreen(TFT_BLACK);
    showStoredMessage();
  }
  if (desired["retentionDays"].is<int>()) {
    setRetentionDays(desired["retentionDays"].as<int>());
    discardExpiredMessage();
  }
  applyRingsSettings(desired);
  bool standbyChanged = applyStandbySettings(desired);   // "quiet" and "standby"
  // In standby: show the new choice right away, and stay dimmed after a brightness change
  // Same during a preview, so a choice changed meanwhile shows up right away
  if ((previewActive || (standbyActive && !overlayShown())) && (standbyChanged || brightness || rotated)) standbyDraw();
}

// Called from loop(): enters and leaves the standby with the quiet hours
void tickStandby() {
  if (previewActive || (standbyActive && !overlayShown())) standbyTick();   // clock
  static uint32_t lastCheck = 0;
  if (millis() - lastCheck < 1000) return;
  lastCheck = millis();
  if (catchUpUntil || overlayShown()) return;            // not in the middle of something
  bool due = standbyDue();
  if (due == standbyActive) return;
  standbyActive = due;
  if (due) {
    Serial.println("Standby: quiet hours");
    standbyDraw();
    return;
  }
  Serial.println("Standby ended");
  standbyEnd();
  if (showWaitingMessage()) return;          // arrived during the quiet hours: animate it in
  PagerMessage last;
  if (loadLastMessage(last)) showStoredMessage();
  else logoReady();
}

// ---------- Firmware update ----------
// The twin callback only takes note of the update. It is installed from loop(), once no
// overlay is on screen and the catch-up after boot is done (see tickOta).
JsonDocument otaOffer;
bool otaOffered = false;

void offerOta(JsonVariantConst ota) {
  if (ota.isNull() || !otaWanted(ota)) return;
  otaOffer.set(ota);   // copy: the twin document is gone after the callback
  otaOffered = true;
}

void otaProgress(int percent) {
  showStatus("Update " + String(percent) + " %");
}

// Called from loop()
void tickOta() {
  if (!otaOffered || catchUpUntil || sendQrShown || instantActive || confirmActive || ringsActive) return;
  otaOffered = false;
  if (!otaWanted(otaOffer.as<JsonVariantConst>())) return;   // e.g. waiting after a failed download
  String version = otaOffer["version"] | "";
  Serial.printf("Installing update %s\n", version.c_str());
  mqtt.disconnect();   // frees the MQTT TLS connection, the download needs its own
  tls.stop();
  online = false;
  logoHide();
  showStatus("Update " + version + " ...");
  String error = otaInstall(otaOffer.as<JsonVariantConst>(), otaProgress);   // restarts on success
  showError(Err::UPDATE_FAILED, error);
  waitMs(4000);
  logoReady();         // loop() reconnects, reports the error and brings the message back
}

// Live change of desired properties: settings, update offer and the newest message. With
// TWIN_ONLY on the backend the twin is the only way a message reaches this pager (saves half the
// IoT Hub units); otherwise the same message also arrives as a cloud-to-device message and
// handleMessage() drops the second one by its ID. The cleanup removes an expired message with
// "lastMessage": null, which is ignored (the pager drops it itself after the retention period).
// {"clear":true} (Patch 79): moved into a circle without messages, see applyClear.
void onDesiredPatch(const String& body) {
  JsonDocument doc;
  if (deserializeJson(doc, body) != DeserializationError::Ok) return;
  applyDesiredSettings(doc.as<JsonVariantConst>());
  offerOta(doc["ota"]);
  if (applyClear(doc["lastMessage"])) return;
  PagerMessage m;
  if (!readMessage(doc["lastMessage"], m)) return;
  m.showSeconds = 0;   // announcements never come through the twin
  Serial.printf("Twin change: last message %s\n", m.id.c_str());
  onTwinMessage(m);
}

// Response topic: $iothub/twin/res/{status}/?$rid={id}, payload {"desired":{…},"reported":{…}}
void onTwinResponse(const char* topic, const String& body) {
  int status = atoi(topic + strlen(TWIN_RES_PREFIX));
  if (status == 204) return;   // our reported properties were accepted
  if (status != 200) {
    Serial.printf("Twin response %d\n", status);
    return;
  }
  JsonDocument doc;
  if (deserializeJson(doc, body) != DeserializationError::Ok) return;
  applyDesiredSettings(doc["desired"]);
  offerOta(doc["desired"]["ota"]);
  if (applyClear(doc["desired"]["lastMessage"])) return;
  PagerMessage m;
  if (!readMessage(doc["desired"]["lastMessage"], m)) return;
  m.showSeconds = 0;
  Serial.printf("Twin: last message %s\n", m.id.c_str());
  onTwinMessage(m);
}

// ---------- Removed from the circle (direct method "unpair") ----------
// The admin page calls it before it deletes this pager in IoT Hub ("Entfernen", "Alle Pager
// entfernen", "Circle zurücksetzen"). The pager answers first, so the backend knows it reset
// itself, then forgets its circle: IoT Hub credentials, PIN and the stored message go, Wi-Fi
// stays. Without credentials the next start opens the setup portal with its QR code, ready
// for a new PIN (the Wi-Fi password is kept there too). Only IoT Hub can call a direct method.
[[noreturn]] void unpairAndRestart() {
  Serial.println("Removed from the circle: credentials dropped, Wi-Fi kept, setup portal next");
  showInfo("Aus dem Circle\nentfernt");
  delay(500);                    // let the method response go out before the connection closes
  mqtt.disconnect();
  cfg.connectionString = "";
  cfg.pin = "";
  saveConfig(cfg);
  forgetMessage();
  delay(2500);
  ESP.restart();
  for (;;) {}
}

void onDirectMethod(const char* topic) {
  const char* name = topic + strlen(METHOD_PREFIX);
  const char* rid = strstr(name, "$rid=");
  const char* end = strchr(name, '/');
  String method = end ? String(name).substring(0, end - name) : String(name);
  String response = String("$iothub/methods/res/") + (method == "unpair" ? "200" : "404") +
                    "/?$rid=" + (rid ? String(rid + 5) : String(""));
  mqtt.publish(response.c_str(), "{}");
  Serial.printf("Direct method %s\n", method.c_str());
  if (method == "unpair") unpairAndRestart();
}

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  msg.reserve(length);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.printf("Message on %s (%u bytes): %s\n", topic, length, msg.c_str());

  if (strncmp(topic, TWIN_RES_PREFIX, strlen(TWIN_RES_PREFIX)) == 0) {
    onTwinResponse(topic, msg);
    return;
  }
  if (strncmp(topic, TWIN_DESIRED_PREFIX, strlen(TWIN_DESIRED_PREFIX)) == 0) {
    onDesiredPatch(msg);
    return;
  }
  if (strncmp(topic, METHOD_PREFIX, strlen(METHOD_PREFIX)) == 0) {
    onDirectMethod(topic);
    return;
  }

  // Circle messages arrive as JSON (see readMessage; older backends also sent a sender name in
  // "from", which is ignored), anything else as plain text.
  PagerMessage m;
  JsonDocument doc;
  bool isJson = deserializeJson(doc, msg) == DeserializationError::Ok;

  // Control messages from the backend, never shown as text:
  //   {"type":"queued"}  {"type":"standby-preview","seconds":15}  {"type":"rings-preview","span":"week","seconds":15}
  if (isJson && doc["type"].is<const char*>()) {
    const char* type = doc["type"].as<const char*>();
    if (strcmp(type, "queued") == 0) startConfirm();
    else if (strcmp(type, "standby-preview") == 0) startPreview(doc["seconds"] | 15);
    else if (strcmp(type, "rings-preview") == 0) wantRingsPreview(doc["span"] | "week", doc["seconds"] | 15);
    return;
  }

  if (!isJson || !readMessage(doc.as<JsonVariantConst>(), m)) m.text = msg;

  if (m.showSeconds > 0) {     // instant announcement: show right away, never stored
    startInstant(m);
    return;
  }
  if (catchUpUntil) {          // still collecting after boot: keep only the newest
    offerCatchUp(m);
    return;
  }
  handleMessage(m);
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  online = false;
  logoConnecting();
  showStatus("WLAN verbinden ...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(cfg.ssid.c_str(), cfg.password.c_str());
  WiFi.setTxPower(WIFI_POWER_8_5dBm);   // SuperMini antenna issue

  uint32_t start = millis();
  bool hintShown = false;
  while (WiFi.status() != WL_CONNECTED) {
    waitMs(500);
    if (!hintShown && millis() - start > 30000) {   // show help after 30 s
      showError(Err::WIFI_UNREACHABLE, cfg.ssid);
      hintShown = true;
    }
    if (millis() - start > 60000) {                 // retry every 60 s
      WiFi.disconnect();
      WiFi.begin(cfg.ssid.c_str(), cfg.password.c_str());
      WiFi.setTxPower(WIFI_POWER_8_5dBm);
      start = millis() - 30001;                     // keep the hint on screen
    }
  }
  Serial.printf("Wi-Fi ok, IP %s\n", WiFi.localIP().toString().c_str());
}

void syncTime() {
  showStatus("Uhrzeit holen ...");
  configTzTime(standbyTimeZone(), "pool.ntp.org", "time.google.com");   // local time for the standby clock
  uint32_t start = millis();
  bool errorShown = false;
  while (time(nullptr) < 1700000000) {              // SAS token needs real time
    waitMs(250);
    if (!errorShown && millis() - start > 30000) {  // e.g. NTP blocked in this network
      showError(Err::NO_TIME);
      errorShown = true;
    }
  }
}

// After a reconnect the logo replaced whatever was on screen: bring back the stored message
void restoreAfterReconnect() {
  discardExpiredMessage();
  PagerMessage last;
  if (loadLastMessage(last)) showStoredMessage();
}

void connectMqtt() {
  if (previewActive) endPreview();   // a reconnect redraws the screen anyway
  if (ringsActive) endRings();
  online = false;
  const bool reconnect = everConnected;
  // Hourly token renewal must not wipe a message or the send QR that is on screen
  // In standby nothing is animated on reconnect; the standby screen is drawn again afterwards
  bool keepScreen = everConnected && (standbyActive || !logoIsIdle());
  if (!keepScreen) logoConnecting();
  Serial.println("Connecting to IoT Hub ...");
  tokenExpiry = time(nullptr) + TOKEN_LIFETIME;
  String password = makeSasToken(tokenExpiry);
  String username = hub.host + "/" + hub.deviceId + "/?api-version=2021-04-12";

  bool errorShown = false;
  while (!mqtt.connect(hub.deviceId.c_str(), username.c_str(), password.c_str())) {
    int state = mqtt.state();
    errorShown = true;
    Serial.printf("MQTT error, state %d, retrying in 5 s\n", state);
    if (state == 4 || state == 5) {   // credentials rejected
      showError(Err::HUB_REJECTED);
    } else {
      showError(Err::HUB_UNREACHABLE, "MQTT " + String(state));
    }
    waitMs(5000);
    otaHealthTick();   // after an update: fall back if IoT Hub stays out of reach
    connectWifi();
  }
  // A planned token renewal that connected at once missed nothing worth a twin fetch: the
  // connection was down for a moment, cloud-to-device messages wait in IoT Hub anyway, and
  // desired changes in that gap are rare (they arrive again with the next unplanned reconnect
  // or restart). After a real drop, an error or a restart the twin is fetched as before.
  const bool quietRenewal = renewingToken && !errorShown && everConnected;
  renewingToken = false;
  String topic = "devices/" + hub.deviceId + "/messages/devicebound/#";
  mqtt.subscribe(topic.c_str(), 1);
  mqtt.subscribe("$iothub/twin/res/#");
  mqtt.subscribe("$iothub/twin/PATCH/properties/desired/#");
  mqtt.subscribe("$iothub/methods/POST/#");   // direct method "unpair" (removed from the circle)
  online = true;
  otaConfirm();              // a pending update works: keep it
  if (!everConnected) catchUpUntil = millis() + CATCH_UP_MS;
  if (!quietRenewal) requestTwin();   // newest circle message and settings, also if the queued one has expired
  reportDeviceInfo();        // Wi-Fi name and firmware for the send page, only when something changed
  if (quietRenewal) Serial.println("Token renewed (no twin fetch)");
  everConnected = true;
  Serial.println("Ready");
  if (!keepScreen || errorShown) {
    sendQrShown = false;                      // the logo replaces whatever was on screen
    instantActive = false;
    confirmActive = false;
    if (!standbyActive) {
      logoReady();
      if (reconnect) restoreAfterReconnect(); // first connect: the catch-up shows the message
    }
  }
  if (standbyActive && !overlayShown()) standbyDraw();   // e.g. after "WLAN verbinden ..." or an error
}

// ---------- Redeem pairing PIN ----------
void redeemPin() {
  IotHubCredentials existing;
  bool hasOld = parseConnectionString(cfg.connectionString, existing);

  for (;;) {
    showStatus("PIN einlösen ...");
    ClaimResult r = claimPin(cfg.pin);

    // No greeting of its own: the circle's welcome text (if any) is the first message, from the twin
    if (r.status == ClaimStatus::Ok) {
      cfg.connectionString = r.connectionString;
      cfg.pin = "";
      saveConfig(cfg);
      return;
    }

    if (r.status == ClaimStatus::Rejected) {
      cfg.pin = "";            // don't try this PIN again
      saveConfig(cfg);
      if (hasOld) {
        showError(Err::PIN_REJECTED_KEPT, r.message);
        waitMs(4000);
        return;
      }
      showError(Err::PIN_REJECTED, r.message);
      for (;;) waitMs(1000);   // wait for the button
    }

    showError(Err::CLAIM_FAILED, r.message);
    waitMs(30000);
  }
}

// ---------- Setup / Loop ----------
void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.printf("CircleCast %s (%s, %s)\n", firmwareVersion(), firmwareChannel(), firmwareChip());
  otaBootCheck();          // after an update: count the start, fall back after too many
  pinMode(PIN_BTN, INPUT_PULLUP);
  // Wi-Fi credentials live only in our own config. Otherwise the Wi-Fi driver keeps a second
  // copy in its own NVS area, which would survive a change in the setup portal.
  WiFi.persistent(false);
  standbyBegin();          // standby settings and time zone, kept in flash
  ringsBegin();
  tft.init();
  initRotation();          // before anything is drawn, also the setup portal
  applyBrightness(loadBrightness());
  logoIntro();

  cfg = loadConfig();
  if (!cfg.valid()) {
    runSetupPortal(cfg);   // first boot: nothing set up yet
  }

  connectWifi();
  syncTime();              // TLS and SAS token need the real time
  standbyActive = standbyDue();   // quiet hours: messages from the catch-up wait, connectMqtt draws the standby

  if (cfg.pin.length()) redeemPin();
  if (!parseConnectionString(cfg.connectionString, hub)) {
    showError(Err::NO_CREDENTIALS);
    for (;;) waitMs(1000);
  }

  tls.setCACert(root_ca);
  mqtt.setServer(hub.host.c_str(), 8883);
  mqtt.setBufferSize(2816);   // SAS token, topics and the twin document are longer than the default
  mqtt.setKeepAlive(60);
  mqtt.setCallback(onMessage);
  connectMqtt();
}

void loop() {
  connectWifi();
  if (!mqtt.connected() || time(nullptr) > tokenExpiry - 300) {
    renewingToken = mqtt.connected();   // still connected = only the token is due
    mqtt.disconnect();
    connectMqtt();
  }
  mqtt.loop();
  if (catchUpUntil && (int32_t)(millis() - catchUpUntil) >= 0) finishCatchUp();
  tickInstant();
  tickPreview();
  tickSendQr();
  tickExpiry();
  tickOta();
  tickRings();             // before the standby: they end when it begins
  tickStandby();
  tickPicture();
  checkButton();
  logoTick();
}
