# Anleitung: Nachbau und Einrichtung

[English](SETUP.md) · **Deutsch**

Diese Anleitung führt von losen Teilen bis zur ersten Nachricht in deiner eigenen CircleCast-Runde. Plane etwa zwei Stunden ein, beim ersten Mal das meiste davon für den Azure-Teil.

**Inhalt**

1. [Was du brauchst](#1-was-du-brauchst)
2. [Pager verkabeln](#2-pager-verkabeln)
3. [Azure-Ressourcen anlegen](#3-azure-ressourcen-anlegen)
4. [Backend deployen](#4-backend-deployen)
5. [Firmware flashen](#5-firmware-flashen)
6. [Ersten Pager koppeln](#6-ersten-pager-koppeln)
7. [Erste Nachricht senden](#7-erste-nachricht-senden)
8. [Regeln des Circles](#8-regeln-des-circles)
9. [Fehlersuche](#9-fehlersuche)
10. [Oberfläche übersetzen](#oberfläche-übersetzen)

---

## 1. Was du brauchst

**Pro Pager**

| Teil | Hinweise |
|---|---|
| ESP32-C3 SuperMini | USB-C, nur 2,4-GHz-WLAN |
| Rundes 1,28″-TFT, Controller GC9A01, 240 × 240, SPI | Das 8-Pin-Modul mit `BLK`-Pin (Hintergrundlicht), damit die Firmware die Helligkeit einstellen kann. |
| 8 dünne Litzen | Gelötet für das magnetische Case; zum Ausprobieren reichen Jumper-Kabel (Buchse–Buchse) oder ein Steckbrett |
| 4 Senkkopfschrauben M2 × 8 | Beide Cases, halten das Display |
| 4 Muttern M2 | Prototyp-Case, hinten auf die Schrauben |
| 4 Schmelzgewinde M2, 3 mm lang, 3,5 mm Außendurchmesser | Magnetisches Case, werden in den Deckel eingeschmolzen |
| 2 Magnete 6 × 2 mm | Magnetisches Case, werden hinten eingeklebt |
| USB-C-Kabel und USB-Netzteil | Der Pager läuft am USB-Strom, einen Akku gibt es nicht. |

**Einmal für die Runde**

- Ein Azure-Abonnement
- Ein Rechner mit [PlatformIO](https://platformio.org/install) (CLI oder Plugin für VS Code / CLion), [Node.js 22](https://nodejs.org/), [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) und [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local)

**Kosten:** Für eine kleine Runde fast nichts. IoT Hub läuft im Free-Tarif (8.000 Nachrichten pro Tag), die Function App bleibt im monatlichen Freikontingent des Flex-Consumption-Plans, Table Storage kostet ein paar Cent im Monat. Setz bei Application Insights eine Tagesobergrenze, damit die Logs keine Überraschung werden.

Der Free-Tarif zählt in Blöcken von 0,5 KB, auch beim Lesen und Ändern von Twins. Ein ganzer Twin ist vom Backend aus gelesen etwa 3,7 KB groß (8 Blöcke, vor allem Metadaten, die Azure zu jedem Feld anhängt). Deshalb liest das Backend nie ganze Twins in einer Schleife: Betreiber-Seite, Update-Verteilung und tägliches Aufräumen nutzen eine Twin-Abfrage, die nur die nötigen Felder liefert (`backend/src/lib/twins.js`), die Betreiber-Seite hält die Firmware-Infos 10 Minuten vor (frisch, solange der Tab *System* offen ist), und die Sende-Seite liest Einstellungen und Geräteinfo ihres Pagers nur einmal beim Laden; dort gespeicherte Einstellungen liegen zusätzlich in der Tabelle `Devices`. Auch die Pager halten sich zurück (ab Firmware v0.5.0): Ihr Verbindungs-Token gilt einen Tag, beim Erneuern holen sie nichts ab, und WLAN und Firmware melden sie nur, wenn sich etwas geändert hat; den Twin holen sie nur nach einem Neustart oder einem echten Verbindungsabbruch. So bleiben ein paar Einheiten pro Pager und Tag plus etwa zwei pro Nachricht und Pager, 100 Pager liegen deutlich unter 8.000. Den Verbrauch zeigt der IoT Hub unter *Overview* (IoT Hub Usage) oder *Metrics*, oder der Tab *Betrieb* im Monitoring-Workbook (`monitoring/`).

## 2. Pager verkabeln

Acht Kabel, Display direkt an den ESP32-C3. Die vollständige Tabelle, die Pin-Reihenfolge des Displays und Hinweise zu den Strapping-Pins stehen in [PINOUT.de.md](../firmware/docs/PINOUT.de.md).

![Pinout: 8-Pin-Display GC9A01 und ESP32-C3 SuperMini](../firmware/docs/pinout.de.png)

| Display | ESP32-C3 |
|---|---|
| VCC | 3.3 |
| GND | G |
| SCL | GPIO 4 |
| SDA | GPIO 6 |
| RES / RST | GPIO 3 |
| DC | GPIO 10 |
| CS | GPIO 7 |
| BLK | GPIO 5 |

> **Nach der Beschriftung auf der Display-Platine verbinden, nicht nach Position.** Andere Platinen können eine andere Reihenfolge haben; wer nach Position verkabelt, polt womöglich die Versorgung um und verschiebt die Datenleitungen.

`SDA` und `SCL` sind bei diesem Display trotz ihrer Namen SPI-Leitungen. Der BOOT-Taster am ESP32 (GPIO 9) ist die einzige Taste des Pagers.

### Case

Beide Druckdateien liegen in [`case/`](../case):

| Case | Größe | Datei |
|---|---|---|
| Magnetisches Case, geschlossen, für den Kühlschrank | 52 × 52 × 20 mm | [`circlecast-magnetic-20mm.3mf`](../case/circlecast-magnetic-20mm.3mf) |
| Prototyp-Case, offener Ständer aus einem Stück | 48 × 50 × 76 mm | [`circlecast-prototyping-case-esp32c3-v1.3mf`](../case/circlecast-prototyping-case-esp32c3-v1.3mf) |

**Schmelzgewinde (magnetisches Case):** Alle vier vor dem Zusammenbau einsetzen. Ein Gewinde auf das Loch in einer Säule des Deckels setzen, mit dem Lötkolben langsam und gerade hineindrücken, bis es bündig sitzt, und vor dem Schrauben abkühlen lassen. Die Schrauben M2 × 8 gehen durch die Front und die Befestigungslöcher des Displays in diese Gewinde.

**Display anschrauben (Prototyp-Case):** Das Display von hinten an die Öffnung halten, die vier Schrauben M2 × 8 von vorne durch Case und Display stecken und hinten mit den Muttern M2 festziehen, nur handfest. Schmelzgewinde braucht dieses Case nicht.

## 3. Azure-Ressourcen anlegen

Alles in einer Ressourcengruppe und einer Region anlegen. Die Namen unten sind Beispiele, wähle deine eigenen.

| Ressource | Einstellungen |
|---|---|
| **IoT Hub** `iot-circlecast` | Tarif **F1 (free)**, einer pro Abonnement. S1 geht auch; B1 nicht (keine Cloud-to-Device-Nachrichten, keine Twins). |
| **Speicherkonto** `stcirclecast` | StorageV2, LRS. Enthält die Tabellen (Geräte, Nachrichten, PINs). Die Tabellen entstehen beim ersten Zugriff von selbst. |
| **Benutzerseitig zugewiesene verwaltete Identität** `id-circlecast` | Damit meldet sich das Backend an, nirgends Schlüssel. |
| **Function App** `func-circlecast` | Hosting-Plan **Flex Consumption**, Runtime **Node.js 22**, Instanzspeicher 512 MB. Unter *Identität* die benutzerseitig zugewiesene Identität hinzufügen. Application Insights wird mit angelegt. |

Optional, aber empfohlen an der Function App: *Einstellungen → Skalierung und Parallelität*, maximale Instanzanzahl auf 2. Das begrenzt die Kosten, selbst wenn etwas schiefläuft.

### Rollen für die verwaltete Identität

Die Identität braucht zwei Rollenzuweisungen (*Zugriffssteuerung (IAM) → Rollenzuweisung hinzufügen → Verwaltete Identität*):

| Bereich | Rolle | Wozu |
|---|---|---|
| IoT Hub | **IoT Hub Data Contributor** | Geräte beim Einlösen einer PIN anlegen, Nachrichten an die Pager senden, neueste Nachricht und Helligkeit in ihre Device Twins schreiben, Online-Status und Geräteinfo lesen |
| Speicherkonto | **Storage Table Data Contributor** | Tabellen lesen und schreiben |

Mit der Azure CLI:

```bash
PRINCIPAL=$(az identity show -g <resource-group> -n id-circlecast --query principalId -o tsv)
az role assignment create --assignee "$PRINCIPAL" --role "IoT Hub Data Contributor" \
  --scope $(az iot hub show -n iot-circlecast --query id -o tsv)
az role assignment create --assignee "$PRINCIPAL" --role "Storage Table Data Contributor" \
  --scope $(az storage account show -n stcirclecast --query id -o tsv)
```

Wenn du die Tabellen selbst im Portal ansehen willst, gib auch deinem eigenen Konto *Storage Table Data Contributor*. Owner reicht nicht, um Tabelleninhalte zu lesen.

### App-Einstellungen

In der Function App unter *Einstellungen → Umgebungsvariablen*:

| Name | Wert |
|---|---|
| `AZURE_CLIENT_ID` | Client-ID der verwalteten Identität (Übersichtsseite von `id-circlecast`) |
| `IOTHUB_HOST` | `iot-circlecast.azure-devices.net` |
| `TABLE_ENDPOINT` | `https://stcirclecast.table.core.windows.net` |

Auch die Regeln des Circles sind optionale Einstellungen, siehe [Abschnitt 8](#8-regeln-des-circles).

## 4. Backend deployen

```bash
az login
cd backend
npm install
func azure functionapp publish func-circlecast --javascript
```

Am Ende listet `func` die gefundenen Funktionen: `assets`, `brightness`, `claim`, `dispatch`, `firmware`, `manage-*`, `page`, `pairing`, `pairing-status`, `send` und `status`. Ist die Liste leer, fehlt meist `node_modules`. `npm install` ausführen und erneut veröffentlichen.

Für lokale Läufe mit `func start` die Datei `backend/local.settings.json` anlegen (sie ist in `.gitignore`). Lokal meldet sich das Backend mit deinem `az login`-Konto an, dieses Konto braucht also dieselben zwei Rollen wie die verwaltete Identität.

```json
{
  "IsEncrypted": false,
  "Values": {
    "FUNCTIONS_WORKER_RUNTIME": "node",
    "IOTHUB_HOST": "iot-circlecast.azure-devices.net",
    "TABLE_ENDPOINT": "https://stcirclecast.table.core.windows.net"
  }
}
```

## 5. Firmware flashen

1. `firmware/src/claim.h` öffnen und deine Adressen eintragen (*Übersicht → Standarddomäne* der Function App, mit `https://`, ohne Schrägstrich am Ende; der *Hostname* des IoT Hub):

   ```cpp
   #define DEVICE_BASE "https://func-circlecast-xxxx.westeurope-01.azurewebsites.net"
   #define SEND_BASE   DEVICE_BASE
   constexpr const char* IOT_HUB_HOST = "iot-circlecast.azure-devices.net";
   ```

   Nichts davon ist geheim. Unter `DEVICE_BASE` löst der Pager seine PIN ein und lädt Updates, auf `SEND_BASE` zeigt der Sende-QR-Code (kurzer Pfad `/api/s`, dieselbe Sende-Seite wie `/api/compose`); bekommt die Sende-Seite später eine eigene Domain, ändert sich nur `SEND_BASE`. Der Pager nimmt IoT-Hub-Zugangsdaten nur für `IOT_HUB_HOST` an: Eine PIN von einem anderen Backend lehnt er ab (E20 *Fremder IoT Hub*). TLS vertraut zwei Wurzeln, DigiCert Global Root G2 und Microsoft RSA Root CA 2017 (`firmware/certs/roots.pem`), damit ein Zertifikatswechsel bei Azure die Pager nicht aussperrt.

2. Den Schlüssel erzeugen, der Firmware-Updates signiert (einmalig, siehe [OTA](OTA.de.md)). Ohne seinen öffentlichen Schlüssel baut die Firmware nicht:

   ```bash
   python3 firmware/tools/release.py keygen
   ```

3. ESP32 per USB-C anschließen und flashen:

   ```bash
   pio run -d firmware -t upload -t monitor
   ```

   Das ist ein `dev`-Build, der Updates über WLAN ignoriert. Für Pager, die sich selbst aktualisieren sollen, stattdessen einen offiziellen Build flashen: `CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload`.

   Schlägt der Upload fehl: BOOT halten, RST kurz drücken, BOOT loslassen und erneut versuchen. Vor dem Upload jeden Serial Monitor schließen.

4. Das Display zeigt das CircleCast-Logo und danach den Einrichtungsbildschirm, weil noch nichts eingerichtet ist.

## 6. Ersten Pager koppeln

**PIN auf der Betreiber-Seite erzeugen**

1. `https://<deine-function-app>/api/manage` öffnen.
2. Die Seite fragt nach einem Schlüssel: den Schlüssel *App-Schlüssel → default* der Function App verwenden. Der Browser merkt ihn sich.
3. Tab **Circles** → den Circle aufklappen → **Gerät koppeln**: die PIN erscheint sofort (Patch 82; der Circle lässt sich im Kasten noch ändern, **PIN erzeugen** gibt eine neue). Auf der Moderator-Seite ist es die Ansicht **Geräte**. Die PIN gilt 15 Minuten, ein Balken zeigt die Restzeit. Pager haben keine Namen, jeder bekommt eine zufällige Geräte-ID wie `pager-3fa91c`, die über der PIN steht. Sobald der Pager die PIN eingelöst hat, zeigt die Karte **Pager gekoppelt**. Die Seite fragt dafür alle 3 Sekunden nur die Pairings-Tabelle ab, das kostet keine IoT-Hub-Nachrichten.

**Pager einrichten**

1. Der Pager zeigt **Einrichtung / QR scannen**, im Wechsel alle 8 Sekunden mit seinem WLAN-Namen `Pager-Setup-XXXX` und dem Passwort als Text.
2. QR-Code scannen oder dem WLAN von Hand beitreten. Die Einrichtungsseite öffnet sich von selbst, sonst `http://192.168.4.1` aufrufen.
3. **WLAN-Name** (dein WLAN, nur 2,4 GHz), **WLAN-Passwort** und **Kopplungs-PIN** eintragen, dann **Speichern und neu starten**.
4. Der Pager startet neu, verbindet sich und löst die PIN ein. Hat der Circle eine Willkommensnachricht, ist sie seine erste Nachricht (eine eigene Begrüßung hat die Firmware seit v0.7.0 nicht mehr).

Um später das WLAN zu ändern oder neu zu koppeln, BOOT 8 Sekunden halten. Das Öffnen des Setup-Portals ändert nichts, solange du nicht speicherst, und eine bestehende Kopplung bleibt aktiv, bis eine neue PIN erfolgreich eingelöst wurde. Ein kurzer Druck auf BOOT verlässt das Portal wieder (**BOOT = abbrechen**), ebenso 10 Minuten ohne Aktivität auf der Einrichtungsseite.

Bevor du einen Pager weitergibst oder entsorgst: Auf der Betreiber-Seite (Tab *Pager*) oder der Moderator-Seite beim Pager das Papierkorb-Symbol (**Entfernen**) drücken. Das löscht das Gerät im IoT Hub, damit sind Schlüssel, Sende-Link und wartende Nachrichten ungültig. Ist der Pager online (Firmware ab v0.4.5), setzt er sich vorher selbst zurück: Er vergisst den Circle (Geräteschlüssel, PIN, letzte Nachricht), behält sein WLAN und startet neu in die Einrichtungsseite mit QR-Code, bereit für eine neue PIN. Ein Pager, der gerade offline ist, zeigt danach Fehler E30. Um ihn ganz zu löschen, am Pager BOOT 8 s halten und unten auf der Einrichtungsseite **Pager zurücksetzen** wählen. Das löscht den ganzen NVS-Speicher (WLAN-Passwort, Geräteschlüssel, letzte Nachricht, Helligkeit); der Pager startet danach wie neu im Setup.

**Gefahrenzone** (Moderator-Seite, Zahnrad): **Alle Geräte entfernen** macht das für alle Geräte des Circles auf einmal, und löscht offene PINs; der Verlauf bleibt. **Circle zurücksetzen** löscht zusätzlich alle Nachrichten (Warteschlange, Vorgemerktes, Verlauf) und setzt Reihenfolge und Abstand auf Standard. Beides fragt nach einem Wort zum Eintippen (ENTFERNEN / ZURÜCKSETZEN) und zeigt danach, was entfernt wurde. Die Regeln in den App-Einstellungen, das Firmware-Release und die Heartbeats der Timer bleiben immer. Der Fernreset ist eine Direct Method des IoT Hub (`unpair`); die Managed Identity der Function App braucht eine Rolle, die sie aufrufen darf (*IoT Hub Data Contributor* reicht).

## 7. Erste Nachricht senden

1. Am Pager BOOT 2 Sekunden halten. Der Sende-QR-Code erscheint (**Senden / mit Handy scannen**).
2. Scannen. Die Sende-Seite zeigt **Nachricht an deinen Circle**, die heute noch möglichen Nachrichten und eine Live-Vorschau des Displays.
3. Etwas schreiben und **Senden** tippen. Der Pager bestätigt mit **Gesendet / In der Warteschlange** und kehrt zum vorherigen Bildschirm zurück.
4. Ein Timer prüft die Warteschlange jede Minute. Ist der Abstand zur letzten Nachricht vorbei und keine Nachtruhe, geht die Nachricht an alle Pager. Namen gibt es nicht: Auf deinem eigenen Pager bekommt die Nachricht oben einen kleinen Punkt in Teal, die anderen Pager nutzen das ganze Display für den Text.

Solange deine Nachricht wartet, zeigt die Sende-Seite **Deine Nachricht wartet**; **Platz anzeigen** verrät ihren Platz in der Warteschlange. Auf der Moderator-Seite verschickt **Jetzt senden** eine wartende Nachricht sofort, ohne Abstand und Nachtruhe; der Rest der Warteschlange behält seinen Rhythmus. Im Verlauf ist sie als **Vorgezogen** markiert.

Der Pager zeigt immer die neueste Nachricht, auch nach einem Neustart (kein Quittieren mehr seit Firmware v0.7.0). Ein kurzer Druck beendet nur eine Durchsage, die Sende-Bestätigung oder die Standby-Vorschau früher.

**Einstellungen und Geräteinfo:** Die Sende-Seite hat einen zweiten Tab, **Einstellungen**. Dort stellst du die Helligkeit ein (5–100 %), drehst das Display (**Display drehen**: 0°, 90°, 180° oder 270° im Uhrzeigersinn, für ein falsch herum oder seitlich eingebautes Display; ab Firmware v0.8.1, Patch 89c, desired property `rotation`), wählst, was der Pager in der Nachtruhe zeigt (**Anzeige in der Nachtruhe**: unter *Pager Hintergrund* Logo, Uhrzeit, Datum und **Countdown** einzeln an- und abwählen (den Countdown nur, solange der Moderator des Circles einen gesetzt hat, ab Firmware v0.7.0; das Layout passt sich der Auswahl an), ohne Auswahl bleibt das Display dunkel; das Uhrzeit Format 14:05, 14:05:30 oder 2:05 PM, das Datum Format 24.12., Do, 24. Dez. oder 24.12.2026, und die Helligkeit in dieser Zeit, ab Werk 20 %; der Augen-Knopf in der Ecke dieser Karte zeigt den Standby 15 Sekunden lang am Pager, auch tagsüber, ein kurzer Druck am Pager beendet ihn früher), und siehst Online-Status, Geräte-ID, WLAN, Firmware-Version und Kopplungsdatum des Pagers. Beides erreicht den Pager über seinen Device Twin, wirkt sofort und bleibt nach einem Neustart erhalten.

## 8. Regeln des Circles

Alle optional, als App-Einstellungen der Function App. Eine geänderte Einstellung startet die App neu, ein Deploy ist nicht nötig. `MAX_LENGTH`, `MAX_PER_DAY`, `MAX_WAITING` und `GAP_MINUTES` sind die Vorgaben für jeden Circle: Ein Circle kann eigene Werte haben (Tabelle `Circles`), solange er keine hat, gelten die App-Einstellungen. Nachtruhe und Aufbewahrung gelten für alle Circles gleich.

| Einstellung | Standard | Bedeutung |
|---|---|---|
| `MAX_LENGTH` | 75 | Zeichen pro Nachricht (ein Zeilenumbruch und ein Emoji zählen als eins). Erlaubt sind die Zeichen der Pager-Schrift (Latin-1) und die zehn Emojis 🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕; der Admin darf zusätzlich die beiden CircleCast-Kreise senden (⭕ und den Admin-Kreis) |
| `MAX_PER_DAY` | 2 | Nachrichten pro Pager und Tag (Tag nach Europe/Berlin) |
| `MAX_WAITING` | 1 | gleichzeitig wartende Nachrichten pro Pager |
| `GAP_MINUTES` | 60 | Abstand zwischen zwei Nachrichten im Circle, bis auf der Moderator-Seite einer gewählt ist (15, 30, 45 oder 60) |
| `QUIET_FROM` / `QUIET_UNTIL` | 22 / 7 | Nachtruhe (Stunde, Europe/Berlin). Gleiche Werte schalten sie ab. Die Pager gehen währenddessen in den Standby: mit eigener Helligkeit (20 %, sofern auf der Sende-Seite nicht anders gewählt), nur was von Logo, Uhrzeit und Datum gewählt ist, neue Nachrichten erscheinen danach. Geänderte Zeiten erfahren sie beim Koppeln, mit dem täglichen Aufräumen und sobald jemand die Nachtruhe-Anzeige speichert. |
| `RETENTION_DAYS` | 14 | Tage, die eine Nachricht aufbewahrt wird: im Verlauf der Moderator-Seite, in den Device Twins und auf den Pagern |
| `RINGS_YEARS` | 5 | Jahre, die die Tageszähler des Rückblicks bleiben (mindestens 2). Die Summe jedes Jahres bleibt dauerhaft. |
| `TWIN_ONLY` | false | `true`: Pager ab Firmware v0.6.0 bekommen Circle-Nachrichten nur noch über ihren Device Twin (`lastMessage`) statt als Cloud-to-Device-Nachricht plus Twin. Halbiert die IoT-Hub-Einheiten pro Nachricht und Pager (gemessen, siehe `monitoring/README.de.md`). Ältere Pager bekommen weiter beides. Erst nach dem Rollout von v0.6.0 einschalten, siehe [RELEASE.de.md](RELEASE.de.md#firmware-v060-zustellung-über-den-twin). |
| `PROTECT_OPERATOR_MIN` | 5 | Vorrang am Pager (Patch 75): Minuten, die eine Betreiber-Durchsage das Display behält. Nachrichten mit niedrigerem Rang warten am Pager (App und Home Assistant bekommen sie sofort) und `dispatch` stellt sie danach zu. |
| `PROTECT_MOD_MIN` | 5 | Dasselbe für eine Moderator-Durchsage (eine Betreiber-Durchsage kommt trotzdem sofort durch). |
| `PROTECT_PRIORITY_MIN` | 30 | Dasselbe für Circle-Nachrichten und Kanäle, die das Gerät als wichtig markiert hat (Patch 78). |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | – | Mitteilungen für die App (Web Push), siehe [APP.de.md](APP.de.md) |

Nachrichten müssen außerdem auf das runde Display passen. Die Sende-Seite sperrt Text, der nicht passt, und das Backend prüft noch einmal.

**Reihenfolge, Abstand und Vormerken** stellst du auf der Moderator-Seite ein (Zahnrad → *Regeln*, Vormerken unter *Senden* → *Später*). Gespeichert wird das beim Circle in der Tabelle `Circles`:

- **Reihenfolge:** *Fest* sendet in der Reihenfolge der Liste, die du mit den Pfeilen änderst; neue Nachrichten kommen ans Ende. *Reihum*: Wer am längsten keine Nachricht mehr hatte, ist als Nächstes dran, die eigenen Nachrichten in ihrer Reihenfolge. *Zufall*: Die nächste Nachricht wird ausgelost, ältere sind wahrscheinlicher, und keine wartet länger als 12 Stunden.
- **Abstand:** 15, 30, 45 oder 60 Minuten zwischen zwei Nachrichten. Solange du keinen wählst, gilt `GAP_MINUTES`.
- **Vormerken:** nur für deine eigenen Nachrichten aus der Moderator-Seite, nie für das, was Freunde schreiben. *Für später vormerken …* unter *Nachricht an alle* oder das Uhr-Symbol an einer deiner wartenden Nachrichten nimmt sie aus der Warteschlange, bis zu einem Zeitpunkt oder bis du sie freigibst. Dann kommt sie ganz nach vorne und geht im nächsten freien Zeitfenster raus, Abstand und Nachtruhe gelten weiter. Das Aufräumen lässt vorgemerkte Nachrichten in Ruhe.

**Tägliches Aufräumen:** Jeden Tag um 06:30 (Europe/Berlin) löscht der Timer `cleanup` gesendete und abgebrochene Nachrichten, die älter als `RETENTION_DAYS` sind (wartende und vorgemerkte bleiben), entfernt eine abgelaufene neueste Nachricht aus den Device Twins, löscht benutzte und abgelaufene PINs sowie alte Zähler der PIN-Drossel und entfernt Pager, die länger als 60 Tage offline sind, wie **Entfernen** in der Betreiber-Seite (sie müssen danach neu gekoppelt werden). Geräte, die nur im IoT Hub stehen und zu keinem Circle gehören, entfernt es, wenn sie bei zwei Läufen im Abstand von mindestens 20 Stunden gefunden wurden. Ins Log schreibt er nur die Anzahl je Tabelle, dazu ID und Name entfernter Pager, nie Nachrichtentexte. Die Pager erfahren `RETENTION_DAYS` über ihren Device Twin und verwerfen ihre gespeicherte Nachricht nach derselben Zeit ohne neue. Sofort ausführen: `POST /api/manage/cleanup` mit dem Function Key im Header `x-functions-key`.

**Zähler für den Rückblick (Patch 129):** Vor dem Löschen zählt das Aufräumen, wie viele Nachrichten an den abgeschlossenen Tagen erschienen sind, je Circle und Stunde (Tabelle `Rings`: `d-<Tag>`, `y-<Jahr>`, `meta`). Gespeichert wird nur die Anzahl, kein Text und kein Absender. Durchsagen und Kanäle zählen nicht. Der erste Lauf zählt alles mit, was noch im Verlauf steht; ein ausgefallener Lauf wird nachgeholt, und schlägt das Zählen fehl, bleiben die Nachrichten bis zum nächsten Lauf stehen. *Circle zurücksetzen* und das Löschen eines Circles nehmen seine Zähler mit, *Alle Geräte entfernen* nicht.

**Ohne Pager (App, Home Assistant):** Dieselbe PIN aus *Pager hinzufügen* gilt auch für sie, wenn der Circle es erlaubt (Schalter am Circle). `POST /api/claim` mit `{ "pin": "…", "type": "app" }` (oder `"ha"`) antwortet mit einer Geräte-ID (`app-…`, `ha-…`) und einem Token; gespeichert wird nur dessen Hash. Mit dem Header `Authorization: Bearer <deviceId>:<token>` nutzt das Gerät `POST /api/send` und `POST /api/status` wie eine Sende-Seite (gleiches Tageslimit, gleiche Warteschlange), `GET /api/device/latest` für die neueste Nachricht und eine laufende Durchsage (mit `ETag`; `If-None-Match` bekommt 304, solange sich nichts geändert hat; Nachrichten aus Circles, in denen das Gerät mitliest, tragen `circle`, und `?after=<at>` liefert zusätzlich `items`, die seither gesendeten Nachrichten, höchstens 5) und `POST /api/device/leave` zum Austreten. Die App ist nicht im IoT Hub und kostet keine seiner Nachrichten. Home Assistant holt sich ab Integration 0.5.0 mit `POST /api/device/iot` eine eigene IoT-Hub-Identität (Patch 80, Antwort `{ host, deviceId, key }`, Feld `Devices.iot`), hält eine MQTT-Verbindung über WebSockets und holt `latest`, sobald sich die desired property `nudge` in seinem Twin ändert: bei jeder Circle-, Kanal- und Mitlese-Nachricht, jeder Durchsage und nach einem Umzug. Wie die App bekommt es alles sofort (kein Vorrang); jeder Anstoß kostet eine IoT-Hub-Nachricht und zählt in der IoT-Schätzung wie ein Pager. Die Betreiber-Seite markiert die Geräte mit Handy- bzw. Haus-Symbol; die App gilt als online, wenn sie in den letzten 7 Tagen geöffnet wurde, verbundenes Home Assistant nach dem IoT Hub, älteres, wenn es sich in den letzten 15 Minuten gemeldet hat. **Entfernen** nimmt den Token sofort weg; das tägliche Aufräumen entfernt sie nach 60 Tagen ohne Meldung. Home Assistant: Integration [circlecast-ha](https://github.com/Dawinartor/circlecast-ha/blob/main/README.de.md); bis 0.4.0 fragt sie `latest` einmal pro Minute ab (fast immer mit 304), ab 0.5.0 nur nach einem Anstoß und alle 30 Minuten (solange eine geheime Nachricht offen ist, alle 5). Ab 0.6.0 empfängt sie nur noch und nutzt `POST /api/send` nicht mehr.

**Circle-Farben:** Auf der Betreiber-Seite bekommt ein Circle seine Farbe über einen Farbton-Regler: 18 Töne gleicher Helligkeit (OKLCH 0,72, auf dem schwarzen Display gleich gut lesbar), keiner nah an Teal (eigene Nachricht) oder Amber (Durchsage), jeder auf das RGB565 des Displays gerundet, dazu Weiß. Die Liste steht fest in `backend/src/web/shared/circle-layout.js` (`CIRCLE_COLORS`), erzeugt mit `node backend/scripts/circle-colors.mjs`; das Backend nimmt nur diese an.

**Erster Circle und Löschen (Patch 90):** Der Circle, den es am Anfang gab (ID `inner`), ist ein Circle wie jeder andere. Bei einer Installation von vor Patch 90 führst du dafür nach dem Deploy einmal *System* → **Umstellung des ersten Circles** aus (`POST /api/manage/migrate-inner`; ohne `{ "run": true }` wird nur gezählt). Sie trägt den Circle bei alten Geräten ein, übernimmt alte Einstellungen der Warteschlange und `APPS_ALLOWED`; danach kann diese App-Einstellung weg. **Löschen** geht bei einem leeren Circle, nur der letzte bleibt immer. *System* → *Entwickler* löscht einen Circle mit allen Geräten (`circle-delete-force`; ohne `confirm` wird nur gezählt, sonst die Kennung oder, ohne Kennung, der Name): Pager, die online sind, setzen sich zurück, App und Home Assistant verlieren ihren Token, wartende Nachrichten werden gelöscht, der Verlauf läuft mit `RETENTION_DAYS` aus.

**Moderatoren (Patch 118):** Einen Circle können andere mitbetreuen, ohne den Function Key, jeder mit eigenem Link. Auf der Betreiber-Seite erstellt **Moderator einladen** eine Einladung `https://<deine-function-app>/api/mod#einladung-<id>.<secret>` (`POST /api/manage/invite-create` mit `{ "name", "circleId" }`), einmal und 7 Tage gültig (Tabelle `Invites`). Öffnen verbraucht sie nicht, erst das Annehmen (`POST /api/invite`). Ohne `circleId` (Patch 119) legt die Person ihren eigenen Circle an: App und Home Assistant sind erlaubt, Tutorial und Hilfe an, soweit die Add-Ons insgesamt an sind; Kennung und alle anderen Add-Ons vergibst du. Die Person bekommt dann ihren Link `https://<deine-function-app>/api/mod#<circleId>.<secret>` (Tabelle `Moderators`, nur als Hash). `POST /api/manage/mod-link` mit `{ "circleId", "modId" }` erneuert den Link eines Moderators, `mod-remove` nimmt ihm den Zugang; ohne `modId` geht es um den ersten Moderator, dessen Link von vor Patch 118 weiter gilt (`Circles.modTokenHash`). Beide Tabellen legen sich selbst an, das tägliche Aufräumen löscht alte Einladungen. Mit dem Link kann `POST /api/mod/<aktion>` mit dem Header `x-circle-token: <circleId>.<secret>` dasselbe wie die Betreiber-Seite, nur für diesen Circle: `overview`, `cancel`, `send-now`, `broadcast`, `instant`, `queue-settings`, `move`, `park`, `unpark`, `reset-limit`, `remove`, `reset`, `pairing`, `pairing-status`, `circle-save` (Tageslimit, Länge, wartende Nachrichten, App-Schalter), `guest-revoke`, `writer-revoke` und `countdown` (`{ label, date }`, beides leer entfernt ihn; die Pager des Circles bekommen ihn als desired property `countdown`). Firmware, Aufräumen, Sende-Links und andere Circles bleiben beim Betreiber; Pager anderer Circles, die alle Circles empfangen, sieht der Moderator nur als „liest mit“, ohne ID. Der Link öffnet die Moderator-Seite (`GET /api/mod`, siehe [MODERATOR.de.md](MODERATOR.de.md)). **Circle zurücksetzen** lässt Name, Kennung, Farbe, Willkommensnachricht und Moderatoren eines Circles stehen.

**Kanäle (Patch 76/77/78/78b):** Nachrichten von außerhalb des Circles, aus einem RSS-/Atom-Feed oder als Text, den der Moderator hineinschreibt. Der Betreiber schaltet sie im Tab **Add-Ons** ein und gibt sie dort pro Circle frei; mehr macht er dafür nicht. Der Moderator verwaltet die Kanäle seines Circles hinter dem Zahnrad unter **Kanäle**: anlegen (Name, Kennung, Farbe, Art), bearbeiten, pausieren, löschen, wie viele am Tag kommen (0–10, neu angelegt 3; höchstens 5 aktive und 10 Kanäle pro Circle), in einen Text-Kanal schreiben. Ein Feed-Kanal hat eine öffentliche https-Adresse (keine lokalen oder privaten Adressen) und optional Regeln (am Anfang / am Ende entfernen, nur mit / nie mit diesen Wörtern); *Vorschau* zeigt die neuesten 5 Einträge so, wie der Pager sie zeigen würde. Der Timer `feeds` liest jeden aktiven Feed alle 30 Minuten außerhalb der Nachtruhe (`POST /api/manage/feeds-run` sofort): Der erste Abruf merkt sich nur, was schon da ist, danach geht der neueste neue Eintrag raus, nur sein Titel, an einem Wort mit „…“ gekürzt. 3 Fehlschläge hintereinander zeigen „Fehler“ am Kanal; Logs enthalten nie Titel. Aufdrehen wird abgelehnt, wenn der IoT Hub im ungünstigsten Fall mehr als 8.000 Nachrichten am Tag bekäme (die Schätzung steht beim Betreiber im Tab Circles). Eine Kanal-Nachricht geht nur an die eigenen Geräte des Circles, die den Kanal abonniert haben (nicht an Mitleser, nicht an Gäste), höchstens eine pro Circle und `dispatch`-Lauf, in der Nachtruhe wartet nur die neueste bis zum Morgen. Pager zeigen ab Firmware v0.8.0 ein Feed-Symbol vor der Kennung in der Farbe des Kanals und keinen Ring (Patch 79, Feld `channel` in der Nachricht; ältere Firmware zeigt den Kanal wie einen anderen Circle), die App den Kanal genauso, der Verlauf „Kanal · <Name>“. Jedes Gerät wählt auf seiner Sende-Seite, in der App bzw. in Home Assistant (*Konfigurieren*) unter **Kanäle**, welche es abonniert (anfangs keinen) und welche **wichtig** sind (Patch 78, `POST /api/settings`, Feld `Devices.channelSubs`). Ein wichtiger Kanal zählt am Pager wie eine Circle-Nachricht (30 Minuten Schutz); ein anderer entfällt, solange eine Circle-Nachricht oder ein wichtiger Kanal geschützt ist. Die Kanal-Karte zeigt pro Kanal die Zahl der Abos. Aktionen (Moderator und Betreiber für den Circle): `channel-create`, `channel-update`, `channel-delete`, `channel-set`, `channel-post`, `channel-preview`; Tabelle `Channels` (mit `circleId`, `perDay`). Kanäle von vor 78b (ohne Circle) und die alte Tabelle `ChannelGrants` löscht das tägliche Aufräumen.

**Circles und Geräte (Patch 82):** Die Betreiber-Seite zeigt im Tab **Circles** jeden Circle zugeklappt als eine Zeile (Name, Kennung, online, Hinweise nur bei Pause, offenen Updates oder gesperrten Geräten); aufgeklappt die Zahlen, Regeln und Knöpfe und darunter seine Geräte, jedes wieder zugeklappt (Status, Symbol, Nickname, ID, Hinweise wie „+2“ fürs Mitlesen oder „Limit“). Aufgeklappt: Circle (umziehen), heute, Firmware, Bearbeiten, Entfernen. Der Browser merkt sich, was offen ist. Den Tab „Pager“ gibt es nicht mehr. Betreiber-Pager stehen seit Patch 91c im eigenen Tab **Betreiber-Pager** und werden dort verwaltet; in ihren Circles verweist nur eine Zeile dorthin.

**Nickname und Symbol (Patch 81):** In der Geräteliste der Betreiber-Seite (Tab Circles) und der Moderator-Seite (Ansicht Geräte) öffnet *Bearbeiten* den Dialog **Gerät bearbeiten**: Nickname (höchstens 24 Zeichen) und Symbol (Smartphone, Laptop, Tablet, Home Assistant, Pager; Standard nach Gerätetyp). Betreiber und Moderator teilen sich den Wert (`device-label`, Felder `Devices.nickname`/`icon`). Er erscheint nur auf diesen beiden Seiten (beim Moderator auch in Warteschlange und Verlauf, Patch 110), nie auf dem Display, der Sende-Seite oder in der App. Auf der Betreiber-Seite enthält der Dialog auch **Liest außerdem mit** (Betreiber-Pager: weitere Circles oder „Alle (auch künftige)“, gespeichert mit `device-update` `listen`).

**In mehreren Circles mitschreiben (Patch 91):** Pager und Apps dürfen auch in andere Circles schreiben, wenn der Betreiber es erlaubt. Betreiber-Seite → *Gerät bearbeiten*: pro Circle **Aus**, **Liest mit** oder **Schreibt mit** (Schreiben schließt Lesen ein; Home Assistant kann nur mitlesen); **Alle Circles mitlesen** gilt auch für künftige, aber nur zum Lesen. Gespeichert wird es mit `POST /api/manage/device-update` (`listen`: Liste oder `"*"`, `write`: Liste) in der Tabelle `Memberships` (Rolle `listen` oder `member`). `POST /api/status` liefert dann `targets`, und die Sende-Seite öffnet mit **@** am Anfang der Nachricht die Liste der Circles; `POST /api/send` nimmt `circles: [ids]`. Ein Schlüssel ist nicht nötig. Beim Betreiber-Pager lässt sich nur das Mitlesen wählen, schreiben darf er mit seinem Schlüssel überall. Es gelten Tageslimit, wartende Nachrichten und Länge des jeweiligen Circles, ohne @ geht die Nachricht nur an den Heimat-Circle. Der Moderator sieht unter Geräte, wer außerdem mitschreibt (nicht, aus welchem Circle), und kann das Schreiben entziehen (`writer-revoke`): Was dort noch wartet, wird abgebrochen, das Gerät liest weiter mit.

**Betreiber-Pager (Patch 88):** Ein Pager, der mit eingeschaltetem Schalter **Betreiber-Pager** gekoppelt wurde (Betreiber-Seite → *Gerät koppeln*; nie über einen Moderator-Link; eine solche PIN nimmt nur ein Pager an), darf mit seinem **Betreiber-Schlüssel** in mehrere Circles schreiben. Den Schlüssel erzeugt die Betreiber-Seite im Dialog *Gerät bearbeiten* (`POST /api/manage/operator-key-create`, Antwort einmalig mit dem Sende-Link `…/api/compose#<id>.<token>&k=<Schlüssel>`; gespeichert wird nur der Hash), *Widerrufen* macht ihn sofort ungültig. Die Sende-Seite schickt ihn im Header `x-operator-key`. `POST /api/status` liefert dann `targets` (alle aktiven Circles mit eigenem Tageszähler und Wartenden), `POST /api/send` nimmt `circles: [ids]`: pro Circle eine normale Mitglieder-Nachricht mit gemeinsamer `sendId`, alles oder nichts (Tageslimit, Wartende, Länge jedes Circles), ohne Kennzeichnung; der Heimat-Circle nur, wenn gewählt. Ein Gerät, das in mehreren der Circles ist oder mitliest, bekommt sie nur einmal (State `send-<sendId>`, das Aufräumen löscht ihn nach `RETENTION_DAYS`). Ohne `circles` bleibt `/api/send` wie bisher. Entfernen löscht Flag und Schlüssel mit dem Gerät. **Sende-Seite (Patch 89):** Den Link mit `&k=…` öffnen; der Schlüssel bleibt in der Adresse (Patch 89b, damit er auch in einer Homescreen-App am iPhone erhalten bleibt; wie der Sende-Token hinter dem `#`, er erreicht keinen Server) und wird zusätzlich im Browser gemerkt (Einstellungen → *Betreiber-Schlüssel entfernen*). Öffnet man einen anderen Link, während die Seite offen ist, lädt sie neu. Ein **@ als erstes Zeichen** öffnet die Circle-Auswahl (einzelne Circles, *Alle anderen* ohne Heimat, *Alle* mit Heimat), die Auswahl steht als Chips über dem Textfeld, der Knopf heißt z. B. „An 2 Circles senden“. Wartende Kopien stehen pro Nachricht mit dem Platz in jedem Circle da; *Zurückziehen* (`POST /api/withdraw` mit `sendId`) nimmt alle noch wartenden Kopien zurück. Gilt der Schlüssel nicht mehr, vergisst ihn die Seite und sendet wieder nur an den Heimat-Circle.

**Bilder (Patch 93):** Mit dem Add-On **Bilder** bekommen Sende-Seite und App einen Knopf mit einer Kamera. Der Browser schneidet das Foto rund zu (verschieben, zoomen) und schickt nur ein JPEG mit 240 × 240 Pixeln, höchstens 30 KB und ohne Metadaten; das Original verlässt das Handy nie. `POST /api/send` nimmt dafür `image` (Base64) statt `text`. Ein Bild ist eine normale Nachricht: Warteschlange, Abstand, Nachtruhe, Tageslimit und Schutzzeiten gelten genauso, auch für mehrere Circles, in denen das Add-On an sein muss. Gäste und Home Assistant senden keine Bilder. Das JPEG liegt in der Tabelle `Images` und wird mit seiner Nachricht gelöscht. Pager, App und Home Assistant bekommen nur einen Verweis und holen das Bild mit `GET /api/device/image?id=`, erlaubt nur für Geräte des Circles und Mitleser und erst nach dem Versand. Pager zeigen Bilder **ab Firmware v0.9.0** (keine eigene Markierung; Bilder anderer Circles mit dem dünnen Ring in deren Farbe), ältere den Text „Neues Bild. Dein Pager braucht ein Update.“ Der Tab *Add-Ons* zeigt pro Circle, wie vielen Pagern das Update fehlt. Der Moderator sieht wartende und gesendete Bilder als runde Vorschau, ein Tipp öffnet sie groß.

**Circles als Tag (Patch 109):** Auf der ganzen Betreiber-Seite steht ein Circle als Tag aus Name und Farbe (`web/shared/circle-tag.js`), ohne Farbe grau.

**Add-Ons (Patch 86):** Der Tab **Add-Ons** der Betreiber-Seite zeigt pro Add-On eine Kachel mit Symbol, Schalter für alle Circles und den Circles, in denen es an ist. Ein Klick auf die Kachel öffnet ein Fenster mit einer kurzen Erklärung und einem Schalter pro Circle (Patch 102); wirksam ist ein Add-On in einem Circle nur, wenn beide an sind. Add-Ons sind **Kanäle**, **Gäste-Links** und **Bilder** (Patch 93, am Anfang aus). Aus heißt nur ruhen: Kanäle, Abos, Feed-Stand und Gäste-Links bleiben gespeichert und gelten beim Einschalten wieder. Kanäle aus: keine Feed-Abrufe (auch nicht mit `feeds-run`), nichts wird gesendet, Kanäle und Abos verschwinden von Moderator-Seite, Sende-Seite, App und Home Assistant. Gäste-Links aus: `guest-create` antwortet 403, ein vorhandener Link antwortet 403 „Gäste-Links sind gerade ausgeschaltet.“, die Moderator-Seite blendet die Gäste-Links aus; was schon wartet, wird zugestellt. Ohne Einstellung sind beide an (State-Zeile `addons`); Circles von vor Patch 86 behalten ihre Gäste-Links, neue Circles starten ohne. API: `POST /api/manage/addon-set` `{ "addon": "channels" | "guests", "on": true | false }`, pro Circle `circle-update` mit `channelsAllowed` bzw. `guestsAllowed`.

**Oberfläche (Patch 95, überall seit 117):** App und Sende-Seite haben unten eine Leiste mit *Pager* und *Senden*, alles Weitere liegt hinter dem Zahnrad unter *Mehr* (`web/shared/shell.js`, `composer.js`, `orbits.js`). Eine ältere Oberfläche gibt es nicht mehr, das Add-On `ui` ist entfallen. Gäste sehen dieselbe Seite, nur mit *Senden*.

**Tutorial (Patch 95):** ein Add-On, am Anfang aus (`tips`, pro Circle `tipsAllowed`): die Tipps „Neu in CircleCast“; welche es gibt, gibst du im Fenster des Add-Ons frei (Patch 107). Sie stehen dort in zwei Listen, **Sender-Tipps** (App und Sende-Seite) und **Moderator-Tipps** (Patch 113), Entwürfe offen, freigegebene Tipps jeweils hinter einer Zeile zum Aufklappen (Patch 108). Es zählt der Heimat-Circle des Geräts. Auch die Moderator-Seite hat Tipps (Patch 112); gesehen merkt sich der Circle (`Circles.modTipsSeen`), ein neuer Moderator-Link zeigt sie wieder. Über „Moderieren“ siehst du auch Entwürfe. *Senden* (Patch 104): Das runde Display zeigt live, was entsteht, darunter liegt eine Leiste mit Kamera, Textfeld und Senden; der Umschalter *Text / Bild* entfällt, die Circles stehen oben auf einem Knopf. *Pager* (Patch 105): Was wartet, kreist um das Display, pro Circle eine Bahn in seiner Farbe; die Zahl ist der Platz in der Warteschlange, nie eine Uhrzeit. Zieht der Circle per Zufall, steht dort „?“. Darunter eine Zeile pro Circle mit Platz oder Rest des Tages; ein Tipp öffnet den Text und *Zurückziehen* (`POST /api/withdraw` mit `id` und `circleId` nimmt nur diese eine Nachricht zurück).

**Größe eines Circles (Patch 126):** höchstens 12 Geräte, die in ihm schreiben dürfen; Pager, App und Home Assistant zählen gleich, Geräte aus anderen Circles mit „Lesen, schreiben“ auch. Wer nur mitliest und Gäste-Links zählen nicht. Ist der Circle voll, lehnen Koppeln, Beitreten und Umziehen ab; wer schon drin ist, bleibt (`backend/src/lib/circle-size.js`).

**Tresor (Patch 133):** Mit dem Add-On **Tresor** gibt es geheime Nachrichten. Alle bekommen sie, aber als Buchstabensalat, bis genug Leute ihr Kabel in die richtige Buchse gesteckt haben; gespielt wird am Handy. Es gibt so viele Kabel und Buchsen wie Geräte, die im Circle schreiben dürfen (Pager und App, 2 bis 8). Ein Betreiber-Pager spielt in fremden Circles nur mit, wenn er die Nachricht selbst sendet, und zählt dann bei den 8 mit (Patch 144); wer nur mitliest, sieht sie ohne Kabel. Zwei Drittel richtige Kabel öffnen die Nachricht für alle. Die erste Hälfte der Spieler hat halb so viele Sicherungen, wie es Kabel gibt, danach jeder eine. Reichen die übrigen Kabel nicht mehr oder sind 24 Stunden seit dem Erscheinen um, ist der Text endgültig weg. Klartext, Reihenfolge und Lösungen bleiben in der Tabelle `Vaults` auf dem Server (`lib/vault.js`); in `Messages` steht bis zum Ende nur „Geheime Nachricht“, das sieht auch der Moderator. Senden: `POST /api/send` mit `secret: { theme, variation, order }`; spielen: `POST /api/vault`, `/api/vault/plug`. Die Zahl pro Gerät und Tag (1 bis 10, anfangs 2) stellt der Betreiber im Fenster des Add-Ons pro Circle ein; sie zählt neben dem normalen Tageslimit. Jedes gesteckte Kabel geht an alle Pager, die die Nachricht noch zeigen: im schlimmsten Fall Geräte × Limit × Pager × (Geräte + 1) IoT-Nachrichten am Tag. Was damit über 8.000 käme, lehnt das Backend ab. Die Rätsel liegen als Pakete in `backend/src/riddles/` (ein Thema und eine Sprache pro Datei, bisher nur Deutsch). Pager ab Firmware v0.10.1 zeigen am Rand eine Linie pro Kabel (Patch 140): kurz, solange es fehlt, ganz, sobald es steckt, kurz und grau, wenn es durchgebrannt ist; die Buchstaben bekommen die Farbe ihres Kabels. v0.10.0 zeigt Punkte statt Linien, ältere erst den Salat und am Ende den Klartext.

**Rückblick (Patch 130, bis 143 „Jahresringe“):** Das Add-On **Rückblick** zeigt, wie viele Nachrichten in einem Circle erschienen sind, am Handy hinter dem Zahnrad (App und Sende-Seite). Im Tab **Add-Ons** einschalten und pro Circle freigeben. Gezählt wird seit Patch 129 in jedem Circle, es ist also sofort etwas zu sehen. `GET /api/device/rings?span=week|month|year|total` (Anmeldung wie `/api/device/latest`) liefert alle Circles zusammen, in denen das Gerät ist (Patch 142: Heimat-Circle und die, in denen es mitliest oder mitschreibt; private Circles, die es nicht hören darf, fehlen), und nur Anzahlen; das Add-On zählt für den Heimat-Circle. Eine Nachricht in mehrere Circles zählt in jedem davon; die Plätze der Striche rechnet der Server aus. Ein Ring hat höchstens 240 Striche, darüber steht ein Strich für mehrere Nachrichten, und die Seite sagt das. **Auf dem Pager (Patch 131, Firmware v0.11.0):** Das schaltet jede Person für ihren eigenen Pager auf der Sende-Seite ein, hinter dem Zahnrad unter *Rückblick* → *Auf dem Pager*, jeden Zeitraum einzeln und anfangs alle aus: jede Woche am Sonntag, am letzten Tag des Monats, am 31. Dezember und alles seit Beginn einmal im Jahr am Starttag der Zählung. Sie laufen 90 Sekunden bis zum Beginn der Nachtruhe; fallen mehrere auf einen Tag, kommt nur der größte Zeitraum. Statt vor der Nachtruhe kann jeder Zeitraum einen eigenen Tag und eine eigene Uhrzeit haben (Patch 132, in Schritten von 15 Minuten, außerhalb der Nachtruhe), und es gibt zwei Stile, *Ringe* und *Welle*, für Pager und Handy; in der App nur den Stil. Die Auswahl steht in `Devices.rings` (`POST /api/rings`), der Pager bekommt Regeln im Twin (`rings`, ein Twin-Update pro Änderung) und lädt das Bild 2 bis 5 Minuten vorher selbst über HTTPS (`GET /api/device/rings?for=pager`), die Anzeige kostet also keine IoT-Hub-Nachrichten. Eine Durchsage beendet sie, Nachrichten warten bis danach, und ohne WLAN oder bei einem Fehler erscheint einfach nichts.

**Mehrere Circles (Patch 115):** ein Add-On (`join`, pro Circle `joinAllowed`), am Anfang aus. Der Schalter gilt für den Circle, dem jemand beitritt. Der Moderator erzeugt unter *Gerät hinzufügen* → *Beitreten* eine PIN mit Recht (*Lesen, schreiben* / *Nur lesen*), ein Pager oder eine App aus einem anderen Circle löst sie ein (`POST /api/device/join` mit `{ "pin" }` zum Ansehen, mit `"confirm": true` zum Beitreten). Der Heimat-Circle bleibt, der neue wird eine Zeile in `Memberships`. Höchstens 5 weitere Circles pro Gerät; abgelehnt wird auch, wenn dadurch rechnerisch über 8.000 IoT-Hub-Nachrichten am Tag möglich wären. Falsche PINs zählen in dieselbe Sperre wie beim Koppeln. Der Moderator kann das Recht ändern oder das Gerät aus seinem Circle entfernen (`POST /api/mod/member-set`, `member-remove`), das Gerät selbst geht mit `POST /api/device/leave-circle`. Aus: Niemand kommt neu dazu, wer dabei ist, bleibt. *Circle beitreten* sehen App und Sende-Seite in allen Circles, sobald das Add-On insgesamt an ist, denn wer beitritt, kommt ja von außen (Patch 116, `web/shared/circles.js`). *Gerät bearbeiten* auf der Betreiber-Seite gilt weiter für alle Circles, ohne diese Grenze.

**Privater Circle (Patch 120):** Der Moderator schaltet es hinter dem Zahnrad ein (`circle-save` mit `private`, `Circles.private`), der Betreiber sieht es nur (Kennzeichen *Privat*). Betreiber-Pager und alles, was der Betreiber nur mitlesen lässt (auch *Alle Circles mitlesen*), bekommen dann nichts mehr aus dem Circle; Betreiber-Pager haben ihn nicht mehr in der @-Auswahl und können nicht hineinziehen, gekoppelt werden oder beitreten. Vorhandene Rechte ruhen nur und gelten nach dem Ausschalten wieder. Ein Betreiber-Pager, dessen Heimat der Circle schon ist, bleibt ein normales Gerät darin. Es ist ein Versprechen der Oberfläche, keine Verschlüsselung: Über *Moderieren* und die Tabellen kommt der Betreiber weiterhin an die Nachrichten.

**Hilfe (Patch 96):** ein Add-On (`help`, pro Circle `helpAllowed`), am Anfang aus. App und Sende-Seite zeigen *Fragen und Antworten* und *Deine Anfragen*. Beides pflegst du auf der Betreiber-Seite im Tab **Hilfe**: Anfragen beantworten, ohne Antwort erledigen, wieder öffnen, eine Notiz nur für dich, eine Antwort als FAQ übernehmen. Jeder Schritt bleibt im **Verlauf** der Anfrage, auch eine ersetzte Antwort. Anfragen gehen nur an den Betreiber, nicht an Circle oder Moderator. Themen sind Pager, App, Nachrichten, Sonstiges und, in Violett, **Verbesserungsvorschlag** (`idea`, Patch 103). Mit dabei sind Geräte-ID, Nickname, Circle, Firmware, Online-Status und Art des Handys. Höchstens 3 offene und 5 am Tag pro Gerät, 500 Zeichen. Gelöste Anfragen bleiben, bis du sie löschst; das tägliche Aufräumen fasst sie nicht an. Alles liegt in der Tabelle `Support` (legt sich selbst an), nichts geht über den IoT Hub, Texte stehen nie im Log. API: `POST /api/help`, `POST /api/manage/help-*` und `faq-*` (Liste in `functions/manage.js`). Die Funktion `CircleCastRequests` im Workspace neu speichern (`monitoring/`), damit die neuen Namen erscheinen. Oben im Tab steht ein Dashboard (Patch 97): offene Anfragen als Punkte auf dem Ring, gelöste der letzten 30 Tage, die typische Antwortzeit, die letzten 8 Wochen und die Themen. Gelöste Anfragen lassen sich durchsuchen.

**Willkommensnachricht und Gäste-Links (Patch 73):** `circle-update` mit `welcomeText` setzt die Willkommensnachricht eines Circles (geprüft wie eine Nachricht, leer = keine). Ein frisch gekoppelter Pager bekommt sie als gespeicherte Nachricht im Twin, App und Home Assistant über `GET /api/device/latest`, bis der Circle eine neuere Nachricht hat. Ein Gerät, das der Betreiber in einen anderen Circle umzieht, bekommt dessen Willkommensnachricht genauso, einmal pro Circle (Pager nur über den Twin), sonst die neueste Nachricht des neuen Circles; hat der Circle keine, zeigt ein Pager ab Firmware v0.8.0 das Logo (`lastMessage` `{ id, clear: true }`, Patch 79); sie steht nicht in Messages und zählt auf kein Limit. `POST /api/manage/guest-create` mit `{ "circleId", "label", "days": 1-3 }` antwortet einmalig mit einem Sende-Link `https://<deine-function-app>/api/compose#guest-<id>.<token>` (gespeichert wird nur ein Hash). Ein Gast sendet wie über die Sende-Seite eines Pagers, mit dem Tageslimit des Circles pro Link; Gäste empfangen nichts. Ein abgelaufener oder widerrufener Link antwortet 401 „Dieser Link ist abgelaufen.“; das tägliche Aufräumen löscht abgelaufene Links, ihre wartenden Nachrichten bleiben. Falsche PINs und falsche Moderator-Links werden pro Adresse gezählt: 10 pro Minute, dann wartet diese Adresse eine Minute (100 pro Minute von allen zusammen stoppen alle). Gespeichert wird nur ein kurzer Hash der Adresse.

Die Zeitzone ist in `backend/src/lib/rules.js` (`TZ`, und `POSIX_TZ` für die Standby-Uhr der Pager) und in den Webseiten fest auf Europe/Berlin gesetzt. Dort ändern, falls deine Runde woanders lebt.

## 9. Fehlersuche

Fehler auf dem Pager zeigen einen Code wie **Fehler E31**. Alle Codes mit Ursache und Abhilfe stehen in [ERRORS.de.md](ERRORS.de.md).

| Symptom | Ursache und Lösung |
|---|---|
| Pager bleibt bei **WLAN verbinden …** | Nur 2,4-GHz-Netze. Viele SuperMini-Boards brauchen reduzierte Sendeleistung, die die Firmware bereits setzt. Näher an den Router gehen. |
| **E20 PIN abgelehnt** | Abgelaufen (15 Minuten), schon benutzt oder vertippt. Neue erzeugen. |
| **E30 IoT Hub lehnt Zugang ab** | Das Gerät wurde im IoT Hub gelöscht oder deaktiviert. Neu koppeln. |
| Betreiber- oder Moderator-Seite zeigt *Status unbekannt* | Der verwalteten Identität fehlt *IoT Hub Data Contributor*, oder die Rolle ist noch nicht verteilt (bis zu 10 Minuten). |
| `func … publish` scheitert mit „deployment ID couldn't be found“ | Die Function App ist gestoppt. Erst starten: `az functionapp start -g <rg> -n func-circlecast`. |
| Keine Logs im Terminal | `func azure functionapp logstream` unterstützt Flex Consumption nicht. *Application Insights → Protokolle* nutzen, z. B. `traces \| where timestamp > ago(15m) \| order by timestamp desc`. |
| ESP32 verschwindet vom USB, sobald das Display dran ist | GND und VCC des Displays vertauscht. Abstecken und mit der Platinenbeschriftung vergleichen. |
| Display leuchtet, aber kein Bild | Datenleitungen nach Position statt nach Beschriftung verkabelt. Siehe *Fehlersuche bei der Verkabelung* in [PINOUT.de.md](../firmware/docs/PINOUT.de.md). |
| Schwaches Nachbild einer alten Nachricht | Image Retention des LCD-Panels, wenn stundenlang dasselbe Bild steht. Verblasst mit der Zeit. |

## Oberfläche übersetzen

Alle sichtbaren Texte sind deutsch. Für eine Übersetzung sind das die Stellen:

| Wo | Was |
|---|---|
| `firmware/src/main.cpp`, `display.cpp`, `portal.cpp`, `claim.cpp`, `errors.h` | Texte auf dem Pager-Display und im Setup-Portal |
| `backend/src/functions/page.js` | Sende-Seite |
| `backend/src/web/operator.html` | Betreiber-Seite |
| `backend/src/web/circle.html` | Moderator-Seite (auch vom Betreiber geöffnet: *Moderieren*) |
| `backend/src/functions/*.js`, `backend/src/lib/rules.js` | Fehlermeldungen, die die Seiten anzeigen |
| `backend/src/web/shared/circle-layout.js` | Text der Display-Vorschau („Nachricht zu lang“) |

Die Display-Schriften enthalten ASCII, Latin-1 und gängige Satzzeichen. Für andere Schriftsysteme `CHARSET` in `firmware/tools/make_vlw.py` erweitern und die Schriften neu erzeugen. Das Display-Layout gibt es zweimal, in der Firmware und in `circle-layout.js` für die Vorschau: Wer Schriften oder Layout ändert, ändert beide.

Eine Übersicht aller deutschen Bildschirmtexte mit englischer Bedeutung steht im [Glossar der englischen Anleitung](SETUP.md#glossary-of-on-screen-texts).
