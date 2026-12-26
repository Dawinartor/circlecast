# CircleCast moderieren

[English](MODERATOR.md)

Mit einem **Moderator-Link** betreust du einen Circle, ohne Zugang zu Azure: Pager hinzufügen und entfernen, Nachrichten an alle, die Warteschlange und die Regeln des Circles. Den Link bekommst du vom Betreiber.

## Öffnen

1. Den Link antippen. Er sieht so aus: `https://…/api/mod#…`
2. Die Seite merkt sich den Link in diesem Browser und nimmt ihn aus der Adresszeile. Ab dann reicht `https://…/api/mod`.

**Auf den Home-Bildschirm:** Android (Chrome): ⋮ → *Zum Startbildschirm hinzufügen*, danach öffnet das Symbol die Seite direkt. iPhone (Safari): Teilen → *Zum Home-Bildschirm*. Beim ersten Öffnen vom Home-Bildschirm fragt die Seite einmal nach dem Link, weil das iPhone für Home-Bildschirm-Apps einen eigenen Speicher hat: den Link einfügen und *Öffnen*.

Der Link ist wie ein Passwort für den Circle: nicht weitergeben, nicht auf Screenshots zeigen. Holt der Betreiber einen neuen Link, gilt der alte sofort nicht mehr. Die Seite bittet dann um den neuen.

## Was du kannst

| Tab | Inhalt |
|---|---|
| **Übersicht** | Läuft CircleCast, wie viele Geräte online sind, was wartet, was zuletzt kam, Reihenfolge, Abstand, Regeln. Unter „Zu tun“ steht, was Aufmerksamkeit braucht. |
| **Pager** | Alle Geräte des Circles (Pager, App mit Handy-Symbol, Home Assistant mit Haus-Symbol): Tageslimit zurücksetzen, entfernen. **Pager hinzufügen** erzeugt eine PIN (15 Minuten gültig). „Liest mit: n Geräte aus anderen Circles“ zählt Geräte, die der Betreiber in deinem Circle mitlesen lässt; sie bekommen eure Nachrichten mit eurer Kennung, senden aber nicht in euren Circle. Ändern kann das nur der Betreiber. |
| **Nachrichten** | Nachricht an alle (in die Warteschlange, für später vormerken oder 3 Minuten sofort anzeigen), die Warteschlange mit Reihenfolge und Abstand (Zahnrad), Vorgemerktes und der Verlauf. Läuft auf einem Pager gerade eine Durchsage (5 Minuten Schutzzeit), zeigt er eine neue Nachricht erst danach; im Verlauf steht dann z. B. „an 3/5 Pager (2 warten wegen einer Durchsage bis 13:05)“. Bilder erscheinen in Warteschlange und Verlauf als runde Vorschau, ein Tipp zeigt sie groß; ein wartendes Bild löschst du wie eine Nachricht. |
| **Circle** | Tageslimit, wartende Nachrichten pro Pager und maximale Länge ändern. Der Schalter **Beitreten ohne Pager erlauben** lässt die PIN auch für die CircleCast-App und Home Assistant gelten. **Kanäle**: Hat der Betreiber eurem Circle Kanäle freigegeben, stellst du pro Kanal ein, wie viele Nachrichten am Tag kommen (0 = aus, höchstens bis zur Freigabe, höchstens 5 Kanäle gleichzeitig). Kanal-Nachrichten bekommen nur eure eigenen Geräte. **Countdown**: Bezeichnung (höchstens 12 Zeichen) und Datum, z. B. „Silvester“ und 31.12.; jeder Pager eures Circles kann ihn in der Nachtruhe zeigen (auf seiner Sende-Seite unter *Pager Hintergrund*, ab Firmware v0.7.0), die App ebenso. Nach dem Datum blendet er sich von selbst aus. In der **Gefahrenzone**: alle Geräte entfernen oder den Circle zurücksetzen (nur dieser Circle; Name, Willkommensnachricht und Moderator-Link bleiben). **Gäste-Links**: Sende-Links für Gäste ohne Gerät, die der Betreiber erstellt hat (höchstens 3 Tage gültig, Tageslimit des Circles pro Link). Du siehst Name, Ablauf und heutige Nachrichten und kannst einen Link sofort **widerrufen**. Nachrichten von Gästen tragen in Warteschlange und Verlauf das Kennzeichen „Gast“. |

Kanäle, Gäste-Links und Bilder sind Add-Ons: Sie erscheinen nur, wenn der Betreiber sie für euren Circle eingeschaltet hat.

Was beim Betreiber bleibt: Firmware-Updates, Nachtruhe und Aufbewahrung (gelten für alle Circles), Name, Kennung, Farbe und Willkommensnachricht des Circles, Gäste-Links erstellen, andere Circles. Pausiert der Betreiber den Circle, zeigt die Seite „Dieser Circle ist pausiert“, bis er wieder läuft.

## Für den Betreiber

Einen Link erzeugen (bis zur Betreiber-Seite mit `curl`, Function Key im Header):

```bash
curl -s -X POST -H "x-functions-key: <KEY>" -H "Content-Type: application/json" \
  -d '{"circleId":"<circle>"}' https://<function-app>/api/manage/mod-link
```

Die Antwort enthält den Link genau einmal; gespeichert wird nur ein Hash. Derselbe Aufruf noch einmal macht den alten Link ungültig. Technische Details: [SETUP.de.md](SETUP.de.md), Abschnitt „Moderator-Link“.
