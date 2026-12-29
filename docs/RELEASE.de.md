# Release-Checkliste

[English](RELEASE.md) · **Deutsch**

So kommt eine Änderung Schritt für Schritt auf die Pager deines Circles. Hintergrund, die einmalige Einrichtung des Signierschlüssels und wie der Rückfall funktioniert, stehen in [OTA.de.md](OTA.de.md). Alle Befehle laufen im Hauptordner des Repos.

## 1. Änderung prüfen

```bash
git status                          # sauber, nichts übrig
(cd backend && npm test)            # Backend-Tests grün?
pio run -d firmware -e c3           # baut es?
```

Nur das Backend geändert? Dann deployen (Schritt 3), fertig: kein Tag, kein Release.

## 2. Release bauen

```bash
git tag v0.3.4                      # nächste freie Version
python3 firmware/tools/release.py
```

`release.py` baut eine offizielle Firmware, signiert sie und legt sie in `backend/firmware/`. Dazu kommt eine Gesamtdatei (`…-full.bin`: Bootloader, Partitionstabelle und App) für neue Pager, die die Projektseite anbietet. Bei offenen Änderungen oder ungetrackten Dateien bricht es ab, damit die Version genau einen Commit bezeichnet.

## 3. Backend deployen

```bash
cd backend && func azure functionapp publish <deine-function-app> --javascript && cd ..
```

Scheitert das Deployment mit „deployment ID couldn't be found“, ist die Function App gestoppt. Erst starten.

Ab jetzt zeigt die Projektseite `/api/projekt` die neue Version und bietet sie neuen Pagern an, also schon vor Schritt 4. Teste ein Release deshalb vorher an einem Pager.

Danach prüfen, ob alles läuft:

```bash
node backend/scripts/smoke-test.mjs https://<deine-function-app>.azurewebsites.net
```

Das Skript ruft `/api/health` (Table Storage, IoT Hub, Heartbeats der Timer), die Sende-Seite, die Betreiber-Seite, die Projektseite und eine Datei auf und endet mit 1, wenn etwas fehlschlägt. Mit gesetztem `CIRCLECAST_FUNCTION_KEY` prüft es auch die Admin-API. Direkt nach dem ersten Deploy mit Patch 51 zeigt `cleanup` „degraded (no run yet)“, bis es um 6:30 das erste Mal gelaufen ist.

## 4. Verteilen

Betreiber-Seite → Tab **Firmware** → **„Update verteilen“** (oder zuerst nur an einen Testpager: Knopf in seiner Zeile unter *Firmware je Pager*). Die Zahl am Tab zeigt, wie viele Pager darauf warten, die *Übersicht* nennt sie unter *Zu tun*.

Pager, die online sind, starten sofort, die anderen beim nächsten Verbinden. Zum Zuschauen: `pio device monitor -d firmware`. Zu sehen sind `OTA: loading …`, `installed, restarting` und nach dem Neustart `OTA: … confirmed`. Der Tab *Firmware* zeigt danach die neue Version.

## 5. Pushen

```bash
git push origin main --tags
```

## Firmware v0.6.0: Zustellung über den Twin

Ab v0.6.0 zeigt ein Pager eine Circle-Nachricht, sobald sich sein Device Twin ändert. Das Backend kann die Cloud-to-Device-Nachricht dann weglassen (halb so viele IoT-Hub-Einheiten pro Nachricht und Pager). Erst einschalten, wenn die Pager v0.6.0 haben:

1. v0.6.0 wie oben veröffentlichen und zuerst an einem Test-Pager ausprobieren: Nachricht senden, sie muss wie bisher erscheinen.
2. Zeigt der Tab *Firmware* überall v0.6.0: Function App → *Umgebungsvariablen* → `TWIN_ONLY` = `true`, speichern (die App startet neu).
3. Nachricht senden und die IoT-Hub-Einheiten im Workbook mit einem Tag davor vergleichen (siehe [Monitoring](../monitoring/README.de.md)). Noch ältere Pager bekommen weiter beides, dazwischen geht also nichts verloren.

Zurück: `TWIN_ONLY` löschen oder auf `false` setzen.

v0.6.0 stellt außerdem den Sende-QR-Code auf das kürzere `/api/s` um, vertraut einer zweiten TLS-Wurzel (Microsoft RSA Root CA 2017) und zeigt Nachrichten anderer Circles auf Betreiber-Pagern mit Kürzel und Farbe des Circles. Das Backend muss zuerst deployt sein: Es liefert `/api/s` aus und schickt den Circle mit.

## Neue Pager

Updates über WLAN bekommt ein Pager nur mit einem offiziellen Build. Jeden neuen Pager einmal per USB flashen, am einfachsten auf der Projektseite `/api/projekt` → *Firmware* (Chrome oder Edge am Computer). Das löscht WLAN und Kopplung, ist also nichts für gekoppelte Pager. Oder aus dem Repo:

```bash
CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload -t monitor
```

Im Monitor muss `CircleCast <version> (official, esp32c3)` stehen. Ein normaler Upload, z. B. aus der IDE, ist ein `dev`-Build: Er ignoriert Updates, und die Betreiber-Seite markiert ihn als *Eigene Firmware*.

## Stolperfallen

- **Nach dem Taggen nicht per USB flashen.** Sonst hat der Pager die Release-Version schon und bekommt kein Update. Zum Testen eines Updates eine neue Version taggen.
- **Vor einem USB-Upload den Serial Monitor schließen**, sonst ist der Port belegt.
- `-d firmware` funktioniert nur im Hauptordner des Repos. Im Ordner `firmware/` weglassen.
- Schlägt ein Update fehl, behält der Pager die alte Version oder fällt auf sie zurück. Den Grund zeigt der Tab *Firmware*, die Fehlercodes auf dem Display stehen in [ERRORS.de.md](ERRORS.de.md). Beheben, neue Version taggen, erneut verteilen.

## Tipps für neue Funktionen

Bringt ein Patch etwas Neues für Nutzer, gehört ein Tipp dazu: ein Eintrag in `backend/src/web/shared/tips.js` und eine gleichnamige Aktion in `web/app/app.js` und/oder `functions/page.js`, für die Moderator-Seite (`for: ['mod']`, Patch 112) in `web/circle.html`. Ein Test prüft, dass beides da ist. Nach dem Deploy ist der Tipp ein Entwurf. Erst nach der Abnahme: Betreiber-Seite → *Add-Ons* → *Tutorial* → Tipp einschalten. Ein zweites Deployment ist nicht nötig.
