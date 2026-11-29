// Pager-Firmware: ESP32-C3 SuperMini + GC9A01 (rund, 240x240)
// Empfängt Cloud-to-Device-Nachrichten aus Azure IoT Hub per MQTT und zeigt sie an.
//
// BOOT-Taster: kurz = quittieren, 2 s = Sende-QR fürs Handy, 5 s = Setup.
// Erster Start (oder BOOT 5 s halten): Setup-Portal mit eigenem WLAN. Dort werden
// WLAN und eine Kopplungs-PIN eingetragen. Nach dem Neustart tauscht der Pager die PIN
// beim Backend gegen seine IoT-Hub-Zugangsdaten und speichert sie im Flash.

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

PagerConfig cfg;
IotHubCredentials hub;
bool online = false;
bool everConnected = false;

String sendPageUrl();   // weiter unten

// ---------- BOOT-Taster ----------
// kurz drücken = quittieren, 2 s halten = Sende-QR, 5 s halten = Setup-Portal
void checkButton() {
  static uint32_t pressedAt = 0;
  bool down = digitalRead(PIN_BTN) == LOW;
  if (down && pressedAt == 0) pressedAt = millis();
  if (down && millis() - pressedAt > 5000) {
    showInfo("Setup startet ...");
    delay(500);
    runSetupPortal(cfg);
  }
  if (!down && pressedAt != 0) {
    uint32_t held = millis() - pressedAt;
    pressedAt = 0;
    if (!online) return;
    if (held >= 2000) showSendQr(sendPageUrl());
    else if (held > 50 && !logoVisible()) logoAck();   // acknowledge: back to the logo
  }
}

// delay(), das währenddessen auf den Taster reagiert
void waitMs(uint32_t ms) {
  uint32_t start = millis();
  while (millis() - start < ms) {
    checkButton();
    logoTick();
    delay(20);
  }
}

// ---------- SAS-Token ----------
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

// ---------- Sende-Token ----------
// HMAC-SHA256(Geräteschlüssel, "send-v1"), Base64url, 16 Zeichen. Das Backend rechnet dasselbe nach.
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
extern const char root_ca[] asm("_binary_certs_DigiCertGlobalRootG2_crt_pem_start");

WiFiClientSecure tls;
PubSubClient mqtt(tls);
time_t tokenExpiry = 0;
constexpr time_t TOKEN_LIFETIME = 60 * 60;   // 1 Stunde, danach neu verbinden

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  msg.reserve(length);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.printf("Nachricht (%u Bytes): %s\n", length, msg.c_str());

  // Nachrichten aus der Runde kommen als {"von":"…","text":"…"}, alles andere als reiner Text
  JsonDocument doc;
  if (deserializeJson(doc, msg) == DeserializationError::Ok && doc["text"].is<const char*>()) {
    logoNotify(doc["von"] | "", doc["text"].as<String>(), true);
  } else {
    logoNotify("", msg, false);
  }
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  online = false;
  logoConnecting();
  showStatus("WLAN verbinden ...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(cfg.ssid.c_str(), cfg.password.c_str());
  WiFi.setTxPower(WIFI_POWER_8_5dBm);   // SuperMini-Antennenproblem

  uint32_t start = millis();
  bool hintShown = false;
  while (WiFi.status() != WL_CONNECTED) {
    waitMs(500);
    if (!hintShown && millis() - start > 30000) {   // nach 30 s Hilfe anzeigen
      showInfo("WLAN " + cfg.ssid + " nicht erreichbar\nBOOT 5 s halten\n= Setup");
      hintShown = true;
    }
    if (millis() - start > 60000) {                 // alle 60 s neu versuchen
      WiFi.disconnect();
      WiFi.begin(cfg.ssid.c_str(), cfg.password.c_str());
      WiFi.setTxPower(WIFI_POWER_8_5dBm);
      start = millis() - 30001;                     // Hinweis bleibt stehen
    }
  }
  Serial.printf("WLAN ok, IP %s\n", WiFi.localIP().toString().c_str());
}

void syncTime() {
  showStatus("Uhrzeit holen ...");
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  while (time(nullptr) < 1700000000) waitMs(250);   // SAS-Token braucht echte Zeit
}

void connectMqtt() {
  online = false;
  // Hourly token renewal must not wipe a message or the send QR that is on screen
  bool keepScreen = everConnected && !logoIsIdle();
  if (!keepScreen) logoConnecting();
  Serial.println("IoT Hub verbinden ...");
  tokenExpiry = time(nullptr) + TOKEN_LIFETIME;
  String password = makeSasToken(tokenExpiry);
  String username = hub.host + "/" + hub.deviceId + "/?api-version=2021-04-12";

  bool errorShown = false;
  while (!mqtt.connect(hub.deviceId.c_str(), username.c_str(), password.c_str())) {
    int state = mqtt.state();
    errorShown = true;
    Serial.printf("MQTT-Fehler, Status %d, neuer Versuch in 5 s\n", state);
    if (state == 4 || state == 5) {   // Zugangsdaten abgelehnt
      showInfo("IoT Hub lehnt Zugang ab\nBOOT 5 s halten\n= Setup");
    } else {
      logoHide();
      showStatus("IoT Hub Fehler " + String(state));
    }
    waitMs(5000);
    connectWifi();
  }
  String topic = "devices/" + hub.deviceId + "/messages/devicebound/#";
  mqtt.subscribe(topic.c_str(), 1);
  online = true;
  everConnected = true;
  Serial.println("Bereit");
  if (!keepScreen || errorShown) logoReady();
}

// ---------- Kopplungs-PIN einlösen ----------
void redeemPin() {
  IotHubCredentials existing;
  bool hasOld = parseConnectionString(cfg.connectionString, existing);

  for (;;) {
    showStatus("PIN einlösen ...");
    ClaimResult r = claimPin(cfg.pin);

    if (r.status == ClaimStatus::Ok) {
      cfg.connectionString = r.connectionString;
      cfg.name = r.name;
      cfg.pin = "";
      saveConfig(cfg);
      showInfo("Willkommen\n" + (cfg.name.length() ? cfg.name : String("in der Runde")));
      waitMs(3000);
      return;
    }

    if (r.status == ClaimStatus::Rejected) {
      cfg.pin = "";            // diese PIN nicht noch einmal probieren
      saveConfig(cfg);
      if (hasOld) {
        showInfo(r.message + "\nbisheriges Gerät bleibt aktiv");
        waitMs(4000);
        return;
      }
      showInfo(r.message + "\nBOOT 5 s halten\n= Setup");
      for (;;) waitMs(1000);   // wartet auf den Taster
    }

    showInfo(r.message + "\nneuer Versuch in 30 s");
    waitMs(30000);
  }
}

// ---------- Setup / Loop ----------
void setup() {
  Serial.begin(115200);
  delay(1500);
  pinMode(PIN_BTN, INPUT_PULLUP);
  tft.init();
  logoIntro();

  cfg = loadConfig();
  if (!cfg.valid()) {
    runSetupPortal(cfg);   // erster Start: noch nichts eingerichtet
  }

  connectWifi();
  syncTime();              // TLS und SAS-Token brauchen die echte Uhrzeit

  if (cfg.pin.length()) redeemPin();
  if (!parseConnectionString(cfg.connectionString, hub)) {
    showInfo("Keine Zugangsdaten\nBOOT 5 s halten\n= Setup");
    for (;;) waitMs(1000);
  }

  tls.setCACert(root_ca);
  mqtt.setServer(hub.host.c_str(), 8883);
  mqtt.setBufferSize(1024);   // SAS-Token und Topics sind länger als der Standard
  mqtt.setKeepAlive(60);
  mqtt.setCallback(onMessage);
  connectMqtt();
}

void loop() {
  connectWifi();
  if (!mqtt.connected() || time(nullptr) > tokenExpiry - 300) {
    mqtt.disconnect();
    connectMqtt();
  }
  mqtt.loop();
  checkButton();
  logoTick();
}
