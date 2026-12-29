<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/svg/circlecast-logo-horizontal-dark.svg">
    <img src="brand/svg/circlecast-logo-horizontal-light.svg" alt="CircleCast" width="420">
  </picture>
</p>

<p align="center">
  <strong>Ein kleiner runder Pager für den engsten Kreis.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ESP32--C3-SuperMini-1D9E75?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-C3">
  <img src="https://img.shields.io/badge/Display-GC9A01_rund-1D9E75?style=flat-square" alt="GC9A01">
  <img src="https://img.shields.io/badge/PlatformIO-Arduino-EF9F27?style=flat-square&logo=platformio&logoColor=white" alt="PlatformIO">
  <img src="https://img.shields.io/badge/Azure-IoT_Hub_·_Functions-EF9F27?style=flat-square&logo=microsoftazure&logoColor=white" alt="Azure">
  <img src="https://img.shields.io/badge/Node.js-22-5F5E5A?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Deutsch</b>
</p>

<p align="center">
  <img src="brand/readme/display-animation.webp" alt="Display-Animation: Start, neue Nachricht" width="300">
</p>

Jede Person im Kreis hat einen dieser Pager auf dem Schreibtisch. QR-Code am Pager scannen, auf dem Handy eine kurze Nachricht schreiben, und sie erscheint auf allen Pagern der Runde. Allerdings nicht sofort: Nachrichten kommen einzeln, mindestens eine Stunde auseinander und nie nachts. CircleCast ist bewusst langsam. Es ist für kleine Lebenszeichen gedacht, nicht zum Chatten.

> [!NOTE]
> Die gesamte Dokumentation gibt es auf Deutsch und Englisch. Die Oberfläche (Display, Sende-Seite, Betreiber- und Moderator-Seite, Setup-Portal) ist auf Deutsch.

## Funktionen

- **Rundes Display, rundes Layout.** Jede Zeile bekommt so viel Breite, wie der Kreis auf ihrer Höhe hergibt. Lange Wörter werden getrennt, bei Bedarf wechselt die Schrift von 20 auf 14 px. Zeilenumbrüche sind möglich.
- **Senden vom Handy.** Taste 2 s halten, QR-Code scannen, schreiben. Keine App, kein Konto: Der Link ist mit dem Schlüssel des Pagers signiert. Die Sende-Seite zeigt eine Live-Vorschau des runden Displays und hat zehn Emojis (🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕, von Twemoji), klein im Text oder groß, wenn eins allein steht; die Betreiber-Seite hat zusätzlich die beiden CircleCast-Kreise, die nur der Admin senden kann, im Tab *Einstellungen* stellst du die Helligkeit ein und siehst die Geräteinfo (WLAN, Firmware, Geräte-ID).
- **Auch ohne Pager.** Freunde ohne Hardware treten mit derselben PIN in der CircleCast-App bei (eine Web-App für den Home-Bildschirm): die neueste Nachricht, Senden über dieselbe Warteschlange, eine Mitteilung bei neuen Nachrichten. Siehe [docs/APP.de.md](docs/APP.de.md).
- **Home Assistant.** Die Integration [circlecast-ha](https://github.com/Dawinartor/circlecast-ha) (HACS) tritt mit derselben PIN bei: neueste Nachricht als Sensor, Bilder als Bild-Entität, ein Event für Automationen und eine Dashboard-Karte, die das runde Display zeichnet. Sie empfängt nur, gesendet wird mit Pager und App (ab Integration 0.6.0).
- **Absichtlich langsam.** Eine Warteschlange für die ganze Runde, Mindestabstand zwischen Nachrichten, Tageslimit pro Pager und Nachtruhe. Alle Regeln sind App-Einstellungen, ändern geht ohne Deploy.
- **Ruhig in der Nacht.** In der Nachtruhe dimmt der Pager und zeigt Logo, Uhrzeit, Datum und den Countdown des Circles (vom Moderator gesetzt, z. B. „Silvester · noch 25 Tage“) in beliebiger Kombination. Was und wie hell, wählt jeder auf der Sende-Seite. Nachrichten, die in der Zeit kommen, erscheinen am Morgen.
- **Eigene Nachrichten sind markiert.** Namen gibt es nicht: Dein eigener Pager markiert sie oben mit einem kleinen Punkt in Teal, so weißt du, dass sie angekommen ist. Direkt nach dem Senden bestätigt er „In der Warteschlange“.
- **Die letzte Nachricht bleibt.** Sie wird im Flash gespeichert und nach jedem Neustart wieder angezeigt, auch nach einem Firmware-Update, bis die nächste kommt (seit Firmware v0.7.0 gibt es kein Quittieren mehr: der Pager zeigt immer die neueste Nachricht). Ein Pager, der länger aus war, holt sich die neueste Nachricht beim Verbinden aus seinem Device Twin. Nach 14 Tagen ohne neue Nachricht ist sie weg: vom Pager, aus dem Twin und aus dem Verlauf.
- **Betreiber- und Moderator-Seite.** Die Betreiber-Seite (Function Key) zeigt alle Circles und Geräte: Systemstatus, IoT-Hub-Verbrauch, Circles anlegen mit Name, Kennung und Farbe, Moderatoren einladen, Pausieren, Geräte zwischen Circles umziehen, Mitlesen in anderen Circles: jedes Gerät (Pager, App, Home Assistant) kann zusätzlich die Nachrichten ausgewählter Circles bekommen oder aller, auch künftiger (eine Nachricht eines anderen Circles zeigt unten dessen Kennung und einen dünnen Ring in seiner Farbe, am Pager ab Firmware v0.6.0; sind zwei Circles gleichzeitig dran, bekommt ein Gerät eine Nachricht pro Minute), Firmware-Updates und eine Durchsage an alle Circles. Jeden Circle verwaltet die Moderator-Seite, vom Moderator (Link) oder vom Betreiber (*Moderieren*): gekoppelte Pager mit Online-Status, Warteschlange (Nachrichten löschen oder sofort senden), Verlauf mit Zustellung, neue Pager per PIN koppeln, Tageslimit zurücksetzen, Pager aus dem Circle entfernen (ein Pager, der online ist, setzt sich selbst zurück und zeigt den Setup-QR-Code), eine eingeklappte Gefahrenzone, um alle Pager zu entfernen oder den ganzen Circle zurückzusetzen und Nachrichten an alle: über die Warteschlange oder als Durchsage sofort für 3 Minuten auf allen Pagern. Die Warteschlange läuft in fester Reihenfolge (mit Pfeilen), reihum oder per Zufall, mit 15, 30, 45 oder 60 Minuten Abstand, und eigene Nachrichten des Admins lassen sich für einen Zeitpunkt vormerken. Dazu die Regeln des Circles (Tageslimit, Länge, App-Schalter).
- **Kanäle.** Nachrichten von außen im Circle: aus einem RSS-/Atom-Feed (passend fürs Display gekürzt) oder als Text, den der Moderator hineinschreibt. Der Betreiber erlaubt Kanäle pro Circle, der Moderator legt sie an und wählt, wie viele am Tag kommen (bis zu 10, höchstens 5 aktive Kanäle). Sie gehen nur an die eigenen Geräte des Circles, mit Kennung und Farbe des Kanals. Jeder abonniert selbst, welche er bekommt, und markiert wichtige Kanäle: Die zählen am Display wie Circle-Nachrichten, die anderen weichen.
- **Keine Geheimnisse im Code.** WLAN und Kopplungs-PIN werden in einem Captive Portal am Pager eingegeben. Das Backend meldet sich per Managed Identity an, ohne Schlüssel.

## So funktioniert es

```
Handy ── Sende-Seite ──► Azure Function App ──► Warteschlange (Table Storage)
                           │                       │  Timer: Abstand, Tageslimit, Nachtruhe
                           │                       ▼
                           │                    IoT Hub ──MQTT──► alle Pager
                           ├── Betreiber-Seite (Function Key)
                           └── Moderator-Seite (Moderator-Link)
```

| Taste (BOOT) | Aktion |
|---|---|
| kurz drücken | beendet eine Durchsage, die Sende-Bestätigung oder die Standby-Vorschau früher (sonst nichts) |
| 2 s halten | Sende-QR zeigen (noch einmal: zurück zum vorherigen Bildschirm) |
| 8 s halten | Setup-Portal öffnen (WLAN, Kopplungs-PIN) |

**Koppeln:** Auf der Betreiber-Seite (Tab *Pager*) oder der Moderator-Seite **PIN erzeugen** tippen, dann erscheint eine 6-stellige PIN, 15 Minuten gültig. Am Pager das Setup-Portal öffnen, mit seinem WLAN verbinden, WLAN-Daten und PIN eintragen. Der Pager tauscht die PIN gegen seine IoT-Hub-Zugangsdaten und speichert sie im Flash.

## Repository

| Ordner | Inhalt |
|---|---|
| [`firmware/`](firmware) | ESP32-C3 SuperMini + rundes GC9A01-Display (PlatformIO, Arduino, LovyanGFX) |
| [`backend/`](backend) | Azure Function App (Node.js 22): Kopplung, Senden, Warteschlange, Betreiber- und Moderator-Seite |
| [`case/`](case) | Cases aus dem 3D-Drucker (3MF) |
| [`brand/`](brand) | Logo, Farben und Web-Icons |
| [`docs/`](docs) | Anleitung zu Nachbau und Einrichtung |

## Selbst bauen

Du brauchst einen ESP32-C3 SuperMini, ein rundes 1,28″-GC9A01-Display (das 8-Pin-Modul mit regelbarer Helligkeit), acht Kabel und ein Azure-Abonnement. Für eine kleine Runde kostet der Azure-Teil fast nichts (IoT Hub Free-Tarif, Freikontingent der Functions, ein paar Cent für Table Storage). Die vollständige Anleitung von der Verkabelung bis zur ersten Nachricht steht in **[docs/SETUP.de.md](docs/SETUP.de.md)**.

<p align="center">
  <a href="firmware/docs/PINOUT.de.md"><img src="firmware/docs/pinout.de.png" alt="Pinout: 8-Pin-Display GC9A01 und ESP32-C3 SuperMini" width="560"></a>
</p>

## Dokumentation

Die Function App liefert unter `/api/projekt` eine öffentliche Projektseite zum Weitergeben aus: Demo, Komponenten, Cases mit 3D-Ansicht und Download, Verkabelung Schritt für Schritt und die aktuelle Firmware zum Aufspielen im Browser.

- [Nachbau und Einrichtung](docs/SETUP.de.md)
- [CircleCast-App (ohne Pager)](docs/APP.de.md)
- [Home-Assistant-Integration (eigenes Repo)](https://github.com/Dawinartor/circlecast-ha/blob/main/README.de.md)
- [Einen Circle moderieren](docs/MODERATOR.de.md)
- [Pinout und Verkabelung](firmware/docs/PINOUT.de.md)
- [Firmware-Updates über WLAN](docs/OTA.de.md)
- [Release-Checkliste](docs/RELEASE.de.md)
- [Fehlercodes auf dem Pager](docs/ERRORS.de.md)
- [Logo und Farben](brand/README.de.md)

## Gebaut mit Claude

CircleCast ist ein Lernprojekt. Ich wollte die Azure-Cloud an etwas Echtem kennenlernen und habe es zusammen mit [Claude](https://claude.ai) von Anthropic gebaut: IoT Hub, Function Apps, Managed Identities, Table Storage und Application Insights, dazu die Firmware und die Webseiten drumherum. Wir sind Schritt für Schritt vorgegangen, und dabei habe ich gelernt, wie die Teile zusammenspielen.

## Lizenzen

- Für CircleCast selbst ist noch keine Lizenz festgelegt. Bis dahin sind alle Rechte vorbehalten.
- Schrift JetBrains Mono: SIL Open Font License 1.1 ([`firmware/fonts/OFL.txt`](firmware/fonts/OFL.txt))
- Schrift Figtree (Projektseite): SIL Open Font License 1.1 ([`Figtree.LICENSE.txt`](backend/src/web/project/Figtree.LICENSE.txt))
- esptool-js 0.8.1 von Espressif (Projektseite, Flashen im Browser): Apache License 2.0 ([`esptool.LICENSE.txt`](backend/src/web/project/esptool.LICENSE.txt))
- Emoji-Grafiken: [Twemoji](https://github.com/jdecked/twemoji), © Twitter, Inc and other contributors, lizenziert unter [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([`brand/emoji/twemoji/LICENSE-GRAPHICS`](brand/emoji/twemoji/LICENSE-GRAPHICS)). Die beiden Kreise (⭕ und der Admin-Kreis) sind CircleCasts eigene.
