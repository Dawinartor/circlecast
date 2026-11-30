#include "portal.h"

#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <esp_random.h>
#include <nvs_flash.h>

#include "display.h"
#include "pins.h"

static WebServer server(80);
static DNSServer dns;
static PagerConfig current;
static String networkOptions;
static String lastError;
static uint32_t lastActivity = 0;   // last request to the setup page

constexpr uint32_t PORTAL_TIMEOUT_MS = 10 * 60 * 1000;

static const char PAGE[] = R"HTML(<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pager einrichten</title>
<style>
body{font-family:system-ui,sans-serif;max-width:440px;margin:24px auto;padding:0 16px;background:#111;color:#eee}
h1{font-size:22px}
label{display:block;margin:18px 0 6px;font-weight:600}
input,textarea,button{width:100%;box-sizing:border-box;padding:11px;border-radius:8px;border:1px solid #444;background:#1c1c1c;color:#eee;font-size:16px}
textarea{height:120px;font-family:ui-monospace,monospace;font-size:13px}
button{margin-top:24px;background:#2b6cb0;border:0;font-weight:600}
small{display:block;margin-top:6px;color:#999}
.err{background:#5a1d1d;padding:10px 12px;border-radius:8px}
.reset{margin-top:40px;padding-top:8px;border-top:1px solid #333}
.reset button{background:transparent;border:1px solid #e24b4a;color:#e24b4a}
details{margin-top:18px}summary{cursor:pointer;color:#9ab}
</style></head><body>
<h1>Pager einrichten</h1>
%ERROR%
<form method="post" action="/save">
<label for="ssid">WLAN-Name</label>
<input id="ssid" name="ssid" list="nets" value="%SSID%" required autocomplete="off">
<datalist id="nets">%NETWORKS%</datalist>
<small>Nur 2,4-GHz-Netze. Antippen zeigt die gefundenen Netze.</small>
<label for="pass">WLAN-Passwort</label>
<input id="pass" name="pass" type="password" placeholder="%PASS_HINT%">
<label for="pin">Kopplungs-PIN</label>
<input id="pin" name="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="%PIN_HINT%">
<small>6 Ziffern, bekommst du vom Admin. Sie ist 15 Minuten gültig.</small>
<details><summary>Experten: Connection String statt PIN</summary>
<textarea id="cs" name="cs" placeholder="%CS_HINT%"></textarea>
<small>Azure-Portal &rarr; IoT Hub &rarr; Devices &rarr; Gerät &rarr; Primary connection string</small>
</details>
<button type="submit">Speichern und neu starten</button>
</form>
%RESET%
</body></html>)HTML";

static const char RESET_FORM[] = R"HTML(<form class="reset" method="post" action="/reset"
 onsubmit="return confirm('Pager wirklich zurücksetzen? WLAN, Gerät und Einstellungen werden gelöscht. Danach muss er neu gekoppelt werden.')">
<input type="hidden" name="confirm" value="yes">
<button type="submit">Pager zurücksetzen</button>
<small>Löscht WLAN-Zugang, Geräteschlüssel, letzte Nachricht und Helligkeit. Vorher in der Admin-Seite „Entfernen“ drücken, wenn der Pager weitergegeben wird.</small>
</form>)HTML";

static String htmlEscape(const String& s) {
  String out;
  for (char c : s) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      default:  out += c;
    }
  }
  return out;
}

static String randomPassword() {
  const char* alphabet = "abcdefghjkmnpqrstuvwxyz23456789";   // without i, l, o, 0, 1
  String p;
  for (int i = 0; i < 8; i++) p += alphabet[esp_random() % 31];
  return p;
}

static void scanNetworks() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);
  int n = WiFi.scanNetworks();
  networkOptions = "";
  String seen = "\n";
  for (int i = 0; i < n; i++) {   // results are sorted by signal strength
    String ssid = WiFi.SSID(i);
    if (!ssid.length() || seen.indexOf("\n" + ssid + "\n") >= 0) continue;
    seen += ssid + "\n";
    networkOptions += "<option value=\"" + htmlEscape(ssid) + "\">";
  }
  WiFi.scanDelete();
}

static void sendPage() {
  lastActivity = millis();
  String html = PAGE;
  html.replace("%ERROR%", lastError.length() ? "<p class=\"err\">" + htmlEscape(lastError) + "</p>" : "");
  html.replace("%SSID%", htmlEscape(current.ssid));
  html.replace("%RESET%", current.valid() ? RESET_FORM : "");   // nothing to reset on first setup
  html.replace("%NETWORKS%", networkOptions);
  html.replace("%PASS_HINT%", current.password.length() ? "gespeichert, leer lassen zum Beibehalten" : "");
  html.replace("%PIN_HINT%", current.connectionString.length()
                               ? "leer lassen = bisheriges Gerät behalten"
                               : "z. B. 482913");
  html.replace("%CS_HINT%", current.connectionString.length()
                              ? "gespeichert, leer lassen zum Beibehalten"
                              : "HostName=...;DeviceId=...;SharedAccessKey=...");
  server.send(200, "text/html; charset=utf-8", html);
}

static void handleSave() {
  lastActivity = millis();
  PagerConfig next = current;
  next.ssid = server.arg("ssid");
  next.ssid.trim();
  if (server.arg("pass").length()) next.password = server.arg("pass");

  String pin;
  for (char c : server.arg("pin")) if (isdigit((unsigned char)c)) pin += c;   // "482 913" -> "482913"
  String cs = server.arg("cs");
  cs.trim();

  IotHubCredentials creds;
  lastError = "";
  if (!next.ssid.length()) {
    lastError = "Bitte einen WLAN-Namen eintragen.";
  } else if (pin.length() && pin.length() != 6) {
    lastError = "Die PIN hat genau 6 Ziffern.";
  } else if (pin.length() == 6) {
    next.pin = pin;                       // redeemed after the restart
  } else if (cs.length()) {
    if (parseConnectionString(cs, creds)) {
      next.connectionString = cs;
      next.pin = "";
    } else {
      lastError = "Der Connection String ist unvollständig. Er braucht HostName, DeviceId und SharedAccessKey.";
    }
  } else if (!parseConnectionString(next.connectionString, creds)) {
    lastError = "Bitte die Kopplungs-PIN eingeben.";
  }
  if (lastError.length()) {
    current.ssid = next.ssid;   // keep the form input
    sendPage();
    return;
  }

  saveConfig(next);
  server.send(200, "text/html; charset=utf-8",
              "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
              "<body style='font-family:system-ui;background:#111;color:#eee;padding:24px'>"
              "<h1>Gespeichert</h1><p>Der Pager startet neu und verbindet sich mit <b>" +
              htmlEscape(next.ssid) + "</b>" + (next.pin.length() ? ". Danach löst er die PIN ein" : "") +
              ". Du kannst dieses WLAN jetzt verlassen.</p>");
  showInfo("Gespeichert\nNeustart ...");
  delay(1500);
  ESP.restart();
  for (;;) {}
}

// Factory reset: erases the whole NVS partition (our config, inbox, brightness and anything
// the Wi-Fi driver stored), then restarts. Without config the pager opens the setup again.
static void handleReset() {
  lastActivity = millis();
  if (server.arg("confirm") != "yes") {
    server.sendHeader("Location", "/", true);
    server.send(303, "text/plain", "");
    return;
  }
  server.send(200, "text/html; charset=utf-8",
              "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
              "<body style='font-family:system-ui;background:#111;color:#eee;padding:24px'>"
              "<h1>Zurückgesetzt</h1><p>Alle Daten auf dem Pager sind gelöscht. Er startet neu "
              "und zeigt dann wieder das Setup.</p>");
  showInfo("Zurückgesetzt\nNeustart ...");
  delay(1500);
  server.stop();
  dns.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_OFF);
  nvs_flash_deinit();
  esp_err_t err = nvs_flash_erase();
  Serial.printf("Factory reset: NVS erase %s\n", esp_err_to_name(err));
  ESP.restart();
  for (;;) {}
}

// Redirect every unknown URL to the setup page so phones open the portal automatically
static void handleRedirect() {
  lastActivity = millis();
  server.sendHeader("Location", "http://" + WiFi.softAPIP().toString() + "/", true);
  server.send(302, "text/plain", "");
}

void runSetupPortal(const PagerConfig& cfg) {
  current = cfg;
  showStatus("Suche WLAN-Netze ...");
  scanNetworks();

  uint8_t mac[6];
  WiFi.macAddress(mac);
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%02X%02X", mac[4], mac[5]);
  String apSsid = String("Pager-Setup-") + suffix;
  String apPass = randomPassword();

  WiFi.mode(WIFI_AP);
  WiFi.softAP(apSsid.c_str(), apPass.c_str());
  WiFi.setTxPower(WIFI_POWER_8_5dBm);   // SuperMini antenna issue
  dns.start(53, "*", WiFi.softAPIP());

  server.on("/", HTTP_GET, sendPage);
  server.on("/save", HTTP_POST, handleSave);
  server.on("/reset", HTTP_POST, handleReset);
  server.onNotFound(handleRedirect);
  server.begin();
  Serial.printf("Setup AP %s, password %s, page http://%s/\n",
                apSsid.c_str(), apPass.c_str(), WiFi.softAPIP().toString().c_str());

  // Display alternates every 8 s between the QR code and the credentials as text
  const String qr = "WIFI:T:WPA;S:" + apSsid + ";P:" + apPass + ";;";
  // Already set up (opened with BOOT 8 s): it can be left again without changes
  const bool canCancel = cfg.valid();
  String text = "WLAN\n" + apSsid + "\nPasswort\n" + apPass + "\ndann " + WiFi.softAPIP().toString();
  if (canCancel) text += "\nBOOT = abbrechen";
  uint32_t lastSwitch = 0;
  bool qrShown = false;
  // The button is still held from the 8 s press that opened the portal. Cancelling needs a
  // new press after it was released for a moment (also filters contact bounce).
  uint32_t releasedSince = 0;
  bool armed = false;
  lastActivity = millis();
  for (;;) {
    dns.processNextRequest();
    server.handleClient();
    if (canCancel) {
      bool down = digitalRead(PIN_BTN) == LOW;
      if (down) releasedSince = 0;
      else if (releasedSince == 0) releasedSince = millis();
      else if (millis() - releasedSince > 300) armed = true;
      if ((armed && down) || millis() - lastActivity > PORTAL_TIMEOUT_MS) {
        Serial.println(down ? "Setup cancelled" : "Setup timed out");
        showInfo("Abgebrochen\nNeustart ...");
        delay(1000);
        ESP.restart();
      }
    }
    if (lastSwitch == 0 || millis() - lastSwitch > 8000) {
      lastSwitch = millis();
      qrShown = !qrShown;
      if (qrShown) showSetupQr(qr); else showInfo(text);
    }
    delay(2);
  }
}