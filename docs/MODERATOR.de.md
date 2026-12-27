# CircleCast moderieren

[English](MODERATOR.md)

Mit einem **Moderator-Link** betreust du einen Circle, ohne Zugang zu Azure: Pager hinzufügen und entfernen, Nachrichten an alle, die Warteschlange und die Regeln des Circles. Du bekommst ihn mit der Einladung des Betreibers.

## Öffnen

**Eingeladen:** Die Einladung antippen und annehmen. Je nach Einladung moderierst du einen vorhandenen Circle mit oder legst deinen eigenen an, mit Name und Farbe. Sie gilt 7 Tage und nur einmal. Danach zeigt die Seite deinen eigenen Moderator-Link: kopieren und gut aufheben, damit kommst du auch auf einem anderen Gerät wieder rein. Ein Circle kann mehrere Moderatoren haben, jeder mit eigenem Link.

**Mit deinem Link:**

1. Den Link antippen. Er sieht so aus: `https://…/api/mod#…`
2. Die Seite merkt sich den Link in diesem Browser und nimmt ihn aus der Adresszeile. Ab dann reicht `https://…/api/mod`.

**Auf den Home-Bildschirm:** Android (Chrome): ⋮ → *Zum Startbildschirm hinzufügen*, danach öffnet das Symbol die Seite direkt. iPhone (Safari): Teilen → *Zum Home-Bildschirm*. Beim ersten Öffnen vom Home-Bildschirm fragt die Seite einmal nach dem Link, weil das iPhone für Home-Bildschirm-Apps einen eigenen Speicher hat: den Link einfügen und *Öffnen*.

Der Link ist wie ein Passwort für den Circle: nicht weitergeben, nicht auf Screenshots zeigen. Erstellt der Betreiber dir einen neuen Link, gilt dein alter sofort nicht mehr. Die Seite bittet dann um den neuen.

## Was du kannst

Unten liegt eine Leiste mit drei Ansichten, alles andere liegt oben rechts hinter dem Zahnrad.

| Ansicht | Inhalt |
|---|---|
| **Circle** | Das runde Display zeigt, was die Pager gerade zeigen. Die wartenden Nachrichten kreisen darum, die Zahl ist ihr Platz; darunter steht dieselbe Warteschlange als Liste mit Name und Uhrzeit. Über **⋯** schiebst du eine Nachricht nach vorn oder hinten (bei der Reihenfolge „Fest“), zeigst sie sofort oder löschst sie; eigene lassen sich für später vormerken. Ganz oben steht, was Aufmerksamkeit braucht, z. B. ein erreichtes Tageslimit mit **Freigeben**. |
| **Senden** | Nachricht an alle: **Einreihen** (Warteschlange), **Sofort** (3 Minuten als Durchsage, auch in der Nachtruhe) oder **Später** (ab einem Zeitpunkt oder bis du sie freigibst). Das Display zeigt beim Schreiben, wie es aussieht. |
| **Geräte** | Alle Geräte des Circles (Pager, App mit Handy-Symbol, Home Assistant mit Haus-Symbol): Name und Symbol ändern, Tageslimit zurücksetzen, entfernen. Für ein neues Gerät erzeugst du hier eine PIN (15 Minuten gültig). **Aus anderen Circles** nennt Geräte, die zusätzlich bei euch dabei sind: Über **⋯** legst du fest, ob ein Gerät lesen und schreiben oder nur lesen darf, oder entfernst es aus deinem Circle. In seinem eigenen Circle läuft es weiter. Geräte, die der Betreiber nur mitlesen lässt, stehen als Zahl darunter. |
| **Zahnrad** | Alles, was man selten braucht: Regeln, Vorgemerkt, Verlauf, Countdown, Kanäle, Gäste-Links, App und Home Assistant, Gefahrenzone, Abmelden. |

**Jemanden aus einem anderen Circle einladen** (Add-On *Mehrere Circles*): **Geräte** → **Gerät hinzufügen** → **Beitreten**, dann **Lesen, schreiben** oder **Nur lesen** wählen und die PIN weitergeben. Eingelöst wird sie mit einem Gerät, das schon in einem Circle ist: in der App oder auf der Sende-Seite unter Zahnrad → *Circle beitreten*. Eine PIN gilt immer nur für das, was gerade ausgewählt ist, also entweder für ein neues Gerät oder zum Beitreten. Ein Gerät kann in höchstens 6 Circles sein. Home Assistant kann nicht beitreten.

**Hinter dem Zahnrad:**

- **Regeln:** Reihenfolge (Fest, Reihum, Zufall) und Abstand der Warteschlange, dazu Tageslimit, wartende Nachrichten und Länge pro Gerät.
- **Verlauf:** Wer was wann geschrieben hat und auf wie vielen Geräten es ankam. Läuft auf einem Pager gerade eine Durchsage (5 Minuten Schutzzeit), zeigt er eine neue Nachricht erst danach; dann steht dort z. B. „an 3 von 5 Geräten (2 warten wegen einer Durchsage bis 13:05)“. Bilder erscheinen als runde Vorschau, ein Tipp zeigt sie groß.
- **Countdown:** Bezeichnung (höchstens 12 Zeichen) und Datum, z. B. „Silvester“ und 31.12.; jeder Pager eures Circles kann ihn in der Nachtruhe zeigen (auf seiner Sende-Seite unter *Pager Hintergrund*, ab Firmware v0.7.0), die App ebenso. Nach dem Datum blendet er sich von selbst aus.
- **Kanäle:** Nachrichten aus Feeds oder Texten für alle, die sie abonnieren; du stellst ein, wie viele am Tag kommen (0 = aus, höchstens 5 Kanäle gleichzeitig). Sie gehen nur an eure eigenen Geräte.
- **Gäste-Links:** Sende-Links für Gäste ohne Gerät, die der Betreiber erstellt hat (höchstens 3 Tage gültig, Tageslimit des Circles pro Link). Du kannst einen Link sofort **widerrufen**. Nachrichten von Gästen tragen das Kennzeichen „Gast“.
- **App und Home Assistant:** Eingeschaltet gilt die PIN auch für die CircleCast-App und Home Assistant. Wer schon drin ist, bleibt drin, wenn du es wieder ausschaltest.
- **Privater Circle:** Pager des Betreibers lesen nicht mehr mit und können nicht mehr hineinschreiben. Aus anderen Circles hören dann nur noch Geräte mit, die du unter *Geräte* mit Namen siehst. Ein- und ausschalten kannst nur du. Durchsagen an alle Circles kommen weiter an, und auf seiner Seite kann der Betreiber Nachrichten weiterhin sehen.
- **Sprache:** Deutsch, English oder Türkçe, für diesen Browser. Ohne Auswahl gilt die Sprache des Browsers (jede andere als Deutsch und Türkisch wird Englisch); auf der Einladung und beim Öffnen des Links steht die Auswahl unten. Nachrichten und Namen werden nicht übersetzt. Zum Bestätigen in der Gefahrenzone tippst du das Wort, das in deiner Sprache dasteht.
- **Gefahrenzone:** alle Geräte entfernen oder den Circle zurücksetzen (nur dieser Circle; Name, Willkommensnachricht und Moderator-Link bleiben).

Beim ersten Öffnen zeigen kurze Tipps, was wo liegt; unter Zahnrad → *Tipps nochmal ansehen* kommen sie wieder.

Kanäle, Gäste-Links, Bilder, *Mehrere Circles* und die Tipps (*Tutorial*) sind Add-Ons: Sie erscheinen nur, wenn der Betreiber sie für euren Circle eingeschaltet hat.

Was beim Betreiber bleibt: Firmware-Updates, Nachtruhe und Aufbewahrung (gelten für alle Circles), Name, Kennung, Farbe und Willkommensnachricht des Circles, Gäste-Links erstellen, andere Circles. Pausiert der Betreiber den Circle, zeigt die Seite „Dieser Circle ist pausiert“, bis er wieder läuft.

## Für den Betreiber

Betreiber-Seite → *Circles* → Circle aufklappen → **Moderatoren** → **Moderator einladen**: Namen eintragen (nur du siehst ihn) und den Link verschicken. Der Knopf oben neben *Circle anlegen* lädt jemanden ein, der sich damit seinen **eigenen Circle** anlegt. Offene Einladungen stehen oben und lassen sich zurückziehen. Bei jedem Moderator steht, wann er zuletzt da war; **Neuer Link** hilft, wenn jemand seinen verloren hat, **Entfernen** nimmt nur diesem einen den Zugang. Links zeigt die Seite genau einmal, gespeichert wird nur ein Hash. Technische Details: [SETUP.de.md](SETUP.de.md), Abschnitt „Moderatoren“.
