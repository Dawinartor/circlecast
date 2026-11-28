// Pager-Firmware: ESP32-C3 SuperMini + GC9A01 (rund, 240x240)
// Empfängt Cloud-to-Device-Nachrichten aus Azure IoT Hub per MQTT und zeigt sie an.

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <time.h>
#include <vector>
#include <mbedtls/md.h>
#include <mbedtls/base64.h>

#define LGFX_USE_V1
#include <LovyanGFX.hpp>

#include "secrets.h"
#include "fonts/JetBrainsMono20.h"
#include "fonts/JetBrainsMono14.h"

// ---------- Pins ----------
constexpr int PIN_SCLK = 4;   // Display SCL
constexpr int PIN_MOSI = 6;   // Display SDA
constexpr int PIN_CS   = 7;
constexpr int PIN_DC   = 10;
constexpr int PIN_RST  = 3;
constexpr int PIN_BTN  = 9;   // BOOT-Taster: Nachricht quittieren

// ---------- Display ----------
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_GC9A01 _panel;
  lgfx::Bus_SPI _bus;
public:
  LGFX() {
    auto b = _bus.config();
    b.spi_host   = SPI2_HOST;
    b.spi_mode   = 0;
    b.freq_write = 40000000;
    b.pin_sclk   = PIN_SCLK;
    b.pin_mosi   = PIN_MOSI;
    b.pin_miso   = -1;
    b.pin_dc     = PIN_DC;
    _bus.config(b);
    _panel.setBus(&_bus);

    auto p = _panel.config();
    p.pin_cs       = PIN_CS;
    p.pin_rst      = PIN_RST;
    p.panel_width  = 240;
    p.panel_height = 240;
    p.invert       = true;
    _panel.config(p);
    setPanel(&_panel);
  }
};

LGFX tft;

// ---------- Textlayout im runden Display ----------
// Jede Zeile bekommt so viel Breite, wie der Kreis auf ihrer Höhe hergibt.
// Zu lange Wörter werden mit Bindestrich getrennt. Passt der Text nicht in
// 20 px, wird auf 14 px umgeschaltet. Schrift: JetBrains Mono (tools/make_vlw.py).

// Nutzbare Breite einer Textzeile, deren Mitte yCenter Pixel von der Kreismitte entfernt ist
int chordWidth(int yCenter, int halfHeight) {
  const int r = 116;   // Radius 120 minus Rand
  int d = abs(yCenter) + halfHeight;
  if (d >= r) return 0;
  return int(2 * sqrtf(float(r * r - d * d))) - 8;
}

// Längster Wortanfang, der mit Bindestrich in maxW passt (trennt nie mitten in einem Umlaut)
int splitPoint(const String& word, int maxW) {
  int best = 0;
  for (int i = 1; i <= (int)word.length(); i++) {
    if (i < (int)word.length() && (word[i] & 0xC0) == 0x80) continue;
    if (tft.textWidth(word.substring(0, i) + "-") > maxW) break;
    best = i;
  }
  return best;
}

// Versucht, text in genau n Zeilen zu setzen. true = alles passt.
bool layoutText(const String& text, int n, std::vector<String>& out) {
  const int lh = tft.fontHeight() + 4, half = tft.fontHeight() / 2;

  std::vector<String> words;
  String w;
  for (size_t i = 0; i <= text.length(); i++) {
    char c = i < text.length() ? text[i] : ' ';
    if (c == ' ' || c == '\n') {
      if (w.length()) words.push_back(w);
      w = "";
      if (c == '\n') words.push_back("\n");
    } else {
      w += c;
    }
  }

  out.clear();
  size_t wi = 0;
  for (int li = 0; li < n; li++) {
    int cap = chordWidth((li * 2 - (n - 1)) * lh / 2, half);
    String line;
    while (wi < words.size()) {
      String& cur = words[wi];
      if (cur == "\n") { wi++; break; }
      String cand = line.isEmpty() ? cur : line + " " + cur;
      if (tft.textWidth(cand) <= cap) { line = cand; wi++; continue; }
      if (line.isEmpty()) {              // Wort allein zu lang -> trennen
        int sp = splitPoint(cur, cap);
        if (sp == 0) return false;
        line = cur.substring(0, sp) + "-";
        cur = cur.substring(sp);
      }
      break;
    }
    out.push_back(line);
  }
  return wi >= words.size();
}

// Zeichnet text mit der kleinsten Zeilenzahl, die passt. false = passt in dieser Schrift nicht.
bool drawFitted(const String& text, uint16_t color, const uint8_t* font) {
  tft.loadFont(font);
  std::vector<String> lines;
  for (int n = 1; n <= 8; n++) {
    if (!layoutText(text, n, lines)) continue;
    tft.fillScreen(TFT_BLACK);
    tft.setTextColor(color, TFT_BLACK);
    tft.setTextDatum(MC_DATUM);
    const int lh = tft.fontHeight() + 4;
    for (int i = 0; i < n; i++) {
      tft.drawString(lines[i], 120, 120 + (i * 2 - (n - 1)) * lh / 2);
    }
    return true;
  }
  return false;
}

void showMessage(const String& text) {
  if (drawFitted(text, TFT_WHITE, JetBrainsMono20)) return;
  if (drawFitted(text, TFT_WHITE, JetBrainsMono14)) return;
  drawFitted("Nachricht zu lang (" + String(text.length()) + " Bytes)", TFT_RED, JetBrainsMono14);
}

void showStatus(const String& s) {
  Serial.println(s);
  drawFitted(s, TFT_DARKGREY, JetBrainsMono14);
}

// ---------- Connection String zerlegen ----------
String hubHost, deviceId, deviceKey;

bool parseConnectionString(const String& cs) {
  int start = 0;
  while (start < (int)cs.length()) {
    int end = cs.indexOf(';', start);
    if (end < 0) end = cs.length();
    String part = cs.substring(start, end);
    int eq = part.indexOf('=');
    if (eq > 0) {
      String k = part.substring(0, eq);
      String v = part.substring(eq + 1);   // Key darf selbst '=' enthalten
      if (k == "HostName") hubHost = v;
      else if (k == "DeviceId") deviceId = v;
      else if (k == "SharedAccessKey") deviceKey = v;
    }
    start = end + 1;
  }
  return hubHost.length() && deviceId.length() && deviceKey.length();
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
  String resource = urlEncode(hubHost + "/devices/" + deviceId);
  String toSign = resource + "\n" + String((long)expiry);

  uint8_t key[64];
  size_t keyLen = 0;
  if (mbedtls_base64_decode(key, sizeof(key), &keyLen,
        (const uint8_t*)deviceKey.c_str(), deviceKey.length()) != 0) {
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
  showMessage(msg);
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  showStatus("WLAN verbinden ...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  WiFi.setTxPower(WIFI_POWER_8_5dBm);   // SuperMini-Antennenproblem

  int tries = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.printf("WLAN-Status: %d\n", WiFi.status());
    if (++tries == 40) {                 // nach 20 s: Netze in Reichweite auflisten
      Serial.println("Gefundene Netze:");
      int n = WiFi.scanNetworks();
      for (int i = 0; i < n; i++)
        Serial.printf("  %s (%d dBm)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i));
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      WiFi.setTxPower(WIFI_POWER_8_5dBm);
      tries = 0;
    }
  }
  Serial.printf("WLAN ok, IP %s\n", WiFi.localIP().toString().c_str());
}

void syncTime() {
  showStatus("Uhrzeit holen ...");
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  while (time(nullptr) < 1700000000) delay(250);   // SAS-Token braucht echte Zeit
}

void connectMqtt() {
  showStatus("IoT Hub verbinden ...");
  tokenExpiry = time(nullptr) + TOKEN_LIFETIME;
  String password = makeSasToken(tokenExpiry);
  String username = hubHost + "/" + deviceId + "/?api-version=2021-04-12";

  while (!mqtt.connect(deviceId.c_str(), username.c_str(), password.c_str())) {
    Serial.printf("MQTT-Fehler, Status %d, neuer Versuch in 5 s\n", mqtt.state());
    showStatus("IoT Hub Fehler " + String(mqtt.state()));
    delay(5000);
  }
  String topic = "devices/" + deviceId + "/messages/devicebound/#";
  mqtt.subscribe(topic.c_str(), 1);
  showStatus("Bereit");
}

// ---------- Setup / Loop ----------
void setup() {
  Serial.begin(115200);
  delay(1500);
  pinMode(PIN_BTN, INPUT_PULLUP);
  tft.init();

  if (!parseConnectionString(IOTHUB_CONNECTION_STRING)) {
    showStatus("Connection String ungültig");
    while (true) delay(1000);
  }

  connectWifi();
  syncTime();

  tls.setCACert(root_ca);
  mqtt.setServer(hubHost.c_str(), 8883);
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

  if (digitalRead(PIN_BTN) == LOW) {   // BOOT gedrückt -> Nachricht quittieren
    showStatus("Bereit");
    delay(300);
  }
}