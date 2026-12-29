# CircleCast-App (ohne Pager)

[English](APP.md) · **Deutsch**

Die App ist ein virtueller Pager für Leute im Circle ohne Hardware. Sie verhält sich wie der Pager, nicht wie ein Messenger: nur die neueste Nachricht, Senden über dieselbe Warteschlange mit demselben Tageslimit, und eine Mitteilung bei neuen Nachrichten. Kein Verlauf, keine Antworten, keine Lesebestätigungen.

Sie ist eine Web-App (PWA), die die Function App selbst unter `/api/app/start` ausliefert: gleiche Adresse wie die API, also kein CORS und nichts weiter zu hosten. Auf dem Home-Bildschirm installiert, öffnet sie sich wie eine App.

## Einmal einrichten

1. **Apps erlauben** für den Circle: Betreiber-Seite → *Circles* → *Bearbeiten* → *App und Home Assistant erlauben*, oder der Schalter auf der Moderator-Seite. Ohne ihn kann niemand mit der App beitreten.
2. **Mitteilungen (optional, empfohlen):** einmal ein Schlüsselpaar erzeugen, auf einem beliebigen Rechner mit Node:
   ```bash
   npx web-push generate-vapid-keys
   ```
   und drei App-Einstellungen anlegen: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (die beiden Schlüssel) und `VAPID_SUBJECT` (`mailto:` plus deine E-Mail-Adresse; darüber erreichen dich die Push-Dienste, falls etwas schiefgeht). Den privaten Schlüssel geheim halten. Ein neues Schlüsselpaar heißt: Alle müssen Mitteilungen neu erlauben.

Ohne die VAPID-Einstellungen funktioniert die App trotzdem: Sie zeigt die neueste Nachricht, sobald man sie öffnet.

## Beitreten

1. Auf der Betreiber-Seite (Tab *Pager*, Circle wählen) oder der Moderator-Seite (*Geräte*): **PIN erzeugen**. Der Circle muss App und Home Assistant erlauben (Schalter am Circle).
2. Den Link auf dem Handy öffnen:
   - **iPhone:** in Safari auf *Teilen* → *Zum Home-Bildschirm*, dann CircleCast vom Home-Bildschirm öffnen. Mitteilungen gibt es auf dem iPhone nur in der App vom Home-Bildschirm (ab iOS 16.4), und dort wird auch der Zugang gespeichert.
   - **Android:** Chrome bietet die Installation an; Beitreten geht auch im Browser.
3. PIN eingeben, dann **Mitteilungen erlauben**.

Betreiber- und Moderator-Seite zeigen die App mit Handy-Symbol und ihrer Geräte-ID (`app-…`). Sie gilt als online, wenn sie in den letzten 7 Tagen geöffnet wurde. **Entfernen** beendet den Zugang sofort; die App zeigt dann *Nicht mehr im Circle*. Das tägliche Aufräumen entfernt eine App nach 60 Tagen, in denen sie nicht geöffnet wurde.

## Benutzen

- **Start:** das runde Display mit der neuesten Nachricht, einer Durchsage (amber Ring) oder dem Logo. Die neueste Nachricht bleibt bis zur nächsten, wie am Pager. In der Nachtruhe zeigt es den Standby (Logo, Uhrzeit, Datum, Countdown des Circles; in den Einstellungen der App gewählt und auf dem Handy gespeichert).
- **Nachricht senden:** wie die Sende-Seite: Emojis, Zähler, Live-Vorschau mit dem Teal-Punkt. Die Nachricht kommt in die Warteschlange des Circles. Hat der Betreiber eurem Circle **Bilder** freigegeben, schaltest du oben auf *Bild* um und schneidest ein Foto rund zu.
- **Einstellungen:** Mitteilungen, Standby-Anzeige, Geräteinfo, **Circle verlassen**.

Mitteilungen ersetzen einander (nur die neueste, wie am Pager). In der Nachtruhe stellt die Warteschlange nichts zu, also gibt es auch keine Mitteilungen; Durchsagen vom Admin kommen trotzdem.

**Neu in CircleCast:** Gibt es eine neue Funktion, zeigt die App beim Öffnen höchstens drei kurze Schritte mit *Ausprobieren*. Dabei bleibt unten ein Balken stehen, der zum nächsten Tipp zurückführt. Jeder Tipp kommt pro Gerät nur einmal und erst, wenn die Funktion im Circle an ist. Nochmal ansehen: *Einstellungen* → *Tipps nochmal ansehen*. Die Sende-Seite des Pagers macht es genauso.

**Bedienung:** unten *Pager* und *Senden*, alles Weitere hinter dem Zahnrad. Was du gesendet hast, kreist um das Display, bis es dran ist. Ein Tipp auf einen Circle in der Liste öffnet *Senden* mit diesem Circle. Ohne Verbindung sagt die App, dass sie den letzten Stand zeigt. Mitteilungen lassen sich in den Einstellungen auch wieder ausschalten.

**Tresor (Patch 134):** Hat der Betreiber eurem Circle den Tresor freigegeben, sitzt unter *Senden* ein Schloss am Rand des Displays. Zu heißt: Die Nachricht kommt bei allen als Buchstabensalat an. *Ändern* öffnet *Kabel und Rätsel*: die Reihenfolge selbst stecken oder auslosen lassen und eins von vier Rätselthemen mit je 12 Variationen wählen (Thema nochmal antippen = nächste). Der runde Knopf in der Mitte der Leiste öffnet einen Ring, darin liegt der **Tresor** mit den geheimen Nachrichten der letzten 24 Stunden. Jeder löst sein Rätsel, zieht sein Kabel in die Buchse mit dieser Nummer und drückt *Strom an*. Die Zahl am Knopf sagt, wie viele Nachrichten noch auf dein Kabel warten. Mit der Sende-Seite des Pagers geht alles genauso.

**Jahresringe (Patch 130):** Hat der Betreiber sie eurem Circle freigegeben, steht im Tab *Pager* über dem Display der Knopf *Jahresringe*. Jede Nachricht, die in einem deiner Circles erschienen ist, ist ein Strich (Patch 142, alle Circles zusammen); Woche, Monat, Jahr und Gesamt sind Ringe. Der Regler darunter hebt einen Ring hervor, der Punkt in Amber ist der stärkste. Am ersten Tag einer Woche, eines Monats oder Jahres siehst du den gerade beendeten Zeitraum. Gezählt wird nur, wann eine Nachricht erschienen ist, nie ihr Text oder wer sie schrieb; Durchsagen und Kanäle zählen nicht mit. Hinter dem Zahnrad unter *Jahresringe* wählst du zwischen *Ringe* und *Welle* (Patch 132).

**Mehrere Circles (Add-On, Patch 115/116):** Zahnrad → *Circle beitreten*, PIN vom Moderator des anderen Circles eintragen, Namen prüfen, *Beitreten*. Dein eigener Circle bleibt. *Deine Circles* zeigt alle, in denen das Gerät ist, und ob es dort schreiben darf; jeden außer dem Heimat-Circle kannst du dort wieder verlassen. Höchstens 6 Circles pro Gerät. Die Sende-Seite des Pagers kann dasselbe. *Circle verlassen* in der App nimmt das Gerät dagegen ganz heraus, aus allen Circles.

**Vorschau der Nachtruhe (Patch 98):** Das Auge bei *Anzeige in der Nachtruhe* zeigt den Standby 15 Sekunden lang auf dem runden Display der App und springt danach zurück. Auf der Sende-Seite läuft die Vorschau gleichzeitig dort und am Pager; ist der Pager offline, nur auf dem Handy.

**Sprache:** Deutsch, English und Türkçe. Automatisch gilt die Sprache des Handys, bei jeder anderen als diesen dreien Englisch; ändern unter Zahnrad → *Sprache*, vor dem Beitreten und bei Gästen steht die Auswahl direkt auf der Seite. Dasselbe gilt für die Sende-Seite des Pagers. Nachrichten, Namen und die Antworten in der Hilfe werden nicht übersetzt, und der Pager selbst bleibt bei Deutsch. Der Pager kennt nur einfache lateinische Buchstaben (A–Z, dazu z. B. ä, ö, ü, ß, ç, é). Bei anderen, etwa ş, ğ, ı oder kyrillischen, steht beim Tippen ein Hinweis, und die Nachricht lässt sich so nicht senden.

## Unter der Haube

Beitreten löst die PIN mit `POST /api/claim` (`type: "app"`) ein; die App behält Geräte-ID und Token auf dem Handy und schickt sie als `Authorization: Bearer <deviceId>:<token>`. Sie nutzt `/api/status`, `/api/send`, `/api/device/latest` und `/api/device/push` (siehe [SETUP](SETUP.de.md), „Ohne Pager“). Lässt der Betreiber die App in anderen Circles mitlesen, zeigen deren Nachrichten Kennung und Farbe des Circles wie am Pager, die Mitteilung heißt „CircleCast · <Kennung>“; die Geräteinfo listet sie auf. Zugestellt wird per Web Push aus dem Backend (`backend/src/lib/push.js`), nicht über IoT Hub; Apps kosten also keine der 8.000 Nachrichten am Tag. Dateien: `backend/src/web/app/` (Seite, Skript, Service Worker, Manifest), ausgeliefert von `backend/src/functions/app.js`.
- **Übersetzungen:** `web/shared/i18n.js` wählt die Sprache, `lang.js` enthält eine Zeile pro Text (Deutsch, Englisch, Türkisch). Im Code steht der deutsche Text: `T('Heute noch {0} Nachrichten', n)`. Das Backend antwortet immer auf Deutsch, die Seite übersetzt die Antwort. Fehlt eine Zeile, schlägt `test/i18n.test.js` fehl.
