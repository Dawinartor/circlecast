# Fehlercodes auf dem Pager

[English](ERRORS.md) · **Deutsch**

Jeder Fehler sieht auf dem Pager-Display gleich aus: oben in Rot **Fehler E31**, in der Mitte die Meldung, manchmal mit einer Detailzeile, und unten in Grau, was als Nächstes passiert oder was zu tun ist. Der Serial Monitor schreibt dasselbe als `Error E31: …`, inklusive Details, die nicht aufs Display passen.

Die Codes stehen in `firmware/src/errors.h`. Erste Ziffer: **1** WLAN und Uhrzeit, **2** Kopplung, **3** IoT Hub, **4** Update, **5** Display.

| Code | Anzeige | Bedeutung | Was tun |
|---|---|---|---|
| **E10** | WLAN nicht erreichbar · *Netzname* | Das gespeicherte WLAN antwortet nicht. Erscheint nach 30 s, der Pager versucht es jede Minute weiter. | Router und Abstand prüfen (nur 2,4 GHz). Neues Netz oder Passwort: BOOT 8 s halten = Setup. |
| **E11** | Keine Uhrzeit | Nach 30 s keine Uhrzeit aus dem Internet (NTP, UDP-Port 123). Ohne richtige Uhrzeit klappt die Anmeldung am IoT Hub nicht. Der Pager versucht es weiter. | Meist Gäste- oder Firmennetze, die NTP sperren. Anderes Netz verwenden. |
| **E20** | PIN abgelehnt · *Grund vom Server* | Die Kopplungs-PIN wurde abgelehnt: abgelaufen (15 Minuten), schon benutzt oder vertippt. Ab v0.6.0 auch *Fremder IoT Hub*: Das Backend hat Zugangsdaten für einen anderen IoT Hub als `IOT_HUB_HOST` in `claim.h` geliefert. | Neue PIN in der Betreiber-Seite erzeugen, BOOT 8 s halten und eintragen. |
| **E21** | PIN abgelehnt · *Grund* · Bleibt gekoppelt | Wie E20, aber der Pager war schon gekoppelt. Er behält seinen bisherigen Zugang und macht nach 4 s weiter. | Nichts, oder mit neuer PIN erneut versuchen. |
| **E22** | Kopplung nicht möglich · *Grund* | Das Backend ist nicht erreichbar oder meldet einen Fehler, z. B. zu viele Versuche. | Wartet 30 s und versucht es erneut. Hält es an: Läuft die Function App (Budget-Stopp)? Stimmt `DEVICE_BASE` in `claim.h`? |
| **E23** | Keine Zugangsdaten | WLAN ist eingerichtet, aber es gibt weder eine PIN noch einen IoT-Hub-Zugang. | BOOT 8 s halten, neue PIN eintragen. |
| **E30** | IoT Hub lehnt Zugang ab | Der IoT Hub verweigert die Anmeldung: Der Pager wurde aus dem Circle entfernt oder gesperrt. | Neu koppeln: Setup → *Pager zurücksetzen*, dann neue PIN. Online-Pager ab Firmware v0.4.5 setzen sich beim Entfernen selbst zurück und landen gar nicht hier. |
| **E31** | IoT Hub nicht erreichbar · MQTT *n* | Keine Verbindung zum IoT Hub. *n* ist der PubSubClient-Status: -4 Zeitüberschreitung, -2 Verbindung fehlgeschlagen, 1–3 Protokoll- oder Serverprobleme. | Versucht es alle 5 s erneut. Hält es an: Internet ok? IoT Hub im Portal ok? Nach einem Update fällt der Pager nach 10 Minuten auf die alte Version zurück. |
| **E40** | Update fehlgeschlagen · *Grund* | Ein Firmware-Update über WLAN hat nicht geklappt, z. B. Download abgebrochen, Prüfsumme oder Signatur falsch. Die alte Version läuft weiter. | Grund in der Betreiber-Seite unter *Wartung*. Netzwerkprobleme werden nach einer Stunde erneut versucht, eine falsche Signatur oder Prüfsumme nie. Siehe [OTA](OTA.de.md). |
| **E50** | Nachricht zu lang · *n* Bytes | Eine Nachricht passt nicht aufs Display. Sende-Seite und Backend verhindern das normalerweise. | Nur bei Text-Testnachrichten möglich, z. B. aus dem Azure-Portal. |

Keine Fehler, sondern Statustexte in Grau, solange etwas läuft: *WLAN verbinden …*, *Uhrzeit holen …*, *PIN einlösen …*, *Update … %*.

## Neuen Fehler hinzufügen

1. In `firmware/src/errors.h` eintragen, mit dem nächsten freien Code im passenden Bereich. Hinweis höchstens 18 Zeichen, damit er aufs runde Display passt.
2. Mit `showError(Err::…, detail)` anzeigen.
3. Eine Zeile in dieser Tabelle und in [ERRORS.md](ERRORS.md) ergänzen.
