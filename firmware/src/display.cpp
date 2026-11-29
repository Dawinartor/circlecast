#include "display.h"
#include "logo.h"
#include <vector>
#include "fonts/JetBrainsMono20.h"
#include "fonts/JetBrainsMono14.h"

LGFX tft;

// ---------- Textlayout im runden Display ----------
// Jede Zeile bekommt so viel Breite, wie der Kreis auf ihrer Höhe hergibt.
// Zu lange Wörter werden mit Bindestrich getrennt. Passt der Text nicht in
// 20 px, wird auf 14 px umgeschaltet. Schrift: JetBrains Mono (tools/make_vlw.py).

// Nutzbare Breite einer Textzeile, deren Mitte yCenter Pixel von der Kreismitte entfernt ist
static int chordWidth(int yCenter, int halfHeight) {
  const int r = 116;   // Radius 120 minus Rand
  int d = abs(yCenter) + halfHeight;
  if (d >= r) return 0;
  return int(2 * sqrtf(float(r * r - d * d))) - 8;
}

// Längster Wortanfang, der mit Bindestrich in maxW passt (trennt nie mitten in einem Umlaut)
static int splitPoint(const String& word, int maxW) {
  int best = 0;
  for (int i = 1; i <= (int)word.length(); i++) {
    if (i < (int)word.length() && (word[i] & 0xC0) == 0x80) continue;
    if (tft.textWidth(word.substring(0, i) + "-") > maxW) break;
    best = i;
  }
  return best;
}

// Versucht, text in genau n Zeilen zu setzen. true = alles passt.
static bool layoutText(const String& text, int n, int yShift, std::vector<String>& out) {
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
    int cap = chordWidth((li * 2 - (n - 1)) * lh / 2 + yShift, half);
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
// maxLines und yShift erlauben Platz für eine Kopfzeile (Absender)
static bool drawFitted(const String& text, uint16_t color, const uint8_t* font,
                       int maxLines = 8, int yShift = 0) {
  logoHide();                                   // text screens replace the logo
  tft.loadFont(font);
  std::vector<String> lines;
  for (int n = 1; n <= maxLines; n++) {
    if (!layoutText(text, n, yShift, lines)) continue;
    tft.fillScreen(TFT_BLACK);
    tft.setTextColor(color, TFT_BLACK);
    tft.setTextDatum(MC_DATUM);
    const int lh = tft.fontHeight() + 4;
    for (int i = 0; i < n; i++) {
      tft.drawString(lines[i], 120, 120 + yShift + (i * 2 - (n - 1)) * lh / 2);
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

// Nachricht mit Absendername als graue Kopfzeile
void showMessageFrom(const String& from, const String& text) {
  bool ok = drawFitted(text, TFT_WHITE, JetBrainsMono20, 5, 14)
         || drawFitted(text, TFT_WHITE, JetBrainsMono14, 7, 12);
  if (!ok) {
    drawFitted("Nachricht zu lang (" + String(text.length()) + " Bytes)", TFT_RED, JetBrainsMono14);
    return;
  }
  String name = from;
  if (name.length() > 14) {                     // passt sonst nicht in den Kreis
    int cut = 13;
    while (cut > 0 && (name[cut] & 0xC0) == 0x80) cut--;   // nicht mitten im Umlaut trennen
    name = name.substring(0, cut) + "…";
  }
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_DARKGREY, TFT_BLACK);
  tft.drawString(name, 120, 30);
}

void showStatus(const String& text) {
  Serial.println(text);
  if (logoVisible()) return;                    // while the logo is shown, its animation is the status
  drawFitted(text, TFT_DARKGREY, JetBrainsMono14);
}

void showInfo(const String& text) {
  drawFitted(text, TFT_WHITE, JetBrainsMono14);
}

// QR-Code mittig (155 px, Ecken bleiben im Kreis), Text darüber und darunter
void showSetupQr(const String& qrText) {
  logoHide();
  tft.fillScreen(TFT_BLACK);
  tft.qrcode(qrText.c_str(), 42, 42, 155, 1, false);   // 29 Module x 5 px + 1 Modul weißer Rand
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("Einrichtung", 120, 30);
  tft.drawString("QR scannen", 120, 212);
}

// Sende-QR: Handy scannt und landet auf der Sende-Seite dieses Pagers
void showSendQr(const String& url) {
  logoHide();
  tft.fillScreen(TFT_BLACK);
  tft.qrcode(url.c_str(), 42, 42, 155, 1, false);
  tft.loadFont(JetBrainsMono14);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString("Senden", 120, 30);
  tft.drawString("mit Handy scannen", 120, 212);
}
