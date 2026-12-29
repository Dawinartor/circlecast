# Firmware-Updates über WLAN (OTA)

[English](OTA.md) · **Deutsch**

Pager mit offizieller Firmware aktualisieren sich selbst über WLAN. Für ein Update muss niemand einen Pager an einen Computer anschließen. Das zählt, sobald die Pager bei Freunden stehen.

## So funktioniert es

1. `firmware/tools/release.py` baut die Firmware als **offiziellen** Build, signiert sie mit deinem privaten Schlüssel und legt sie zusammen mit einer `manifest.json` in `backend/firmware/`.
2. Du deployst das Backend. Es stellt die Images unter `/api/firmware/…` bereit.
3. Auf der Betreiber-Seite trägt der Tab **Firmware** → **„Update verteilen“** das Update in den Device Twin jedes offiziellen Pagers ein, der eine andere Version hat. Einzeln geht es über den Knopf in der Zeile eines Pagers in der Liste *Firmware je Pager* (Patch 89d, z. B. erst ein Testpager); die übrigen Pager behalten dann, was sie haben.
4. Der Pager lädt das Image in seinen zweiten App-Bereich und prüft Größe, SHA-256 und die **Signatur** gegen den öffentlichen Schlüssel in seiner Firmware (`firmware/certs/ota_signing_pub.pem`). Erst dann wechselt er den Bereich und startet neu.
5. Die neue Firmware gilt als *ausstehend*, bis sie mit dem IoT Hub verbunden war. Startet sie vorher mehr als dreimal neu, oder läuft das WLAN, aber der IoT Hub bleibt zehn Minuten unerreichbar, wechselt der Pager zurück auf den alten Bereich. Diese Version gilt dann als fehlerhaft, die alte Firmware installiert sie nicht noch einmal.

Der Tab **Firmware** der Betreiber-Seite zeigt bei jedem Pager die Version und den Update-Stand: *Update ausstehend*, *Update fehlgeschlagen* (mit Grund) oder *Eigene Firmware*.

## Offizielle und eigene Firmware

Jeder Build trägt einen Kanal, gesetzt von `firmware/tools/version.py`:

| Kanal | Gebaut von | Updates über WLAN |
|---|---|---|
| `official` | `release.py` oder `CIRCLECAST_CHANNEL=official` | ja |
| `dev` | alles andere, z. B. ein Build aus CLion | nein, der Pager ignoriert angebotene Updates |

Das Projekt ist Open Source, jeder darf eigene Firmware bauen und flashen. Ein solcher Pager funktioniert im Circle weiter, solange er gekoppelt ist, aber er ist Sache seines Besitzers: Er bekommt keine Updates, und die Betreiber-Seite markiert ihn als *Eigene Firmware*.

Der Kanal ist eine Kennzeichnung, kein Schutz. Geschützt werden die Pager durch die Signatur: Ein Pager installiert nur Images, die mit dem privaten Schlüssel seines Circles signiert sind. Für alles andere bleibt das Backend die Sicherheitsgrenze: Ein Pager kann nur, was seine Kopplung erlaubt, und die Betreiber-Seite kann ihn jederzeit entfernen.

## Einmalig einrichten

1. Schlüsselpaar zum Signieren erzeugen:

   ```bash
   python3 firmware/tools/release.py keygen
   ```

   Der private Schlüssel landet in `~/.circlecast/ota_signing_key.pem` (oder unter dem Pfad in `CIRCLECAST_OTA_KEY`). **Sichere ihn**, z. B. im Passwort-Manager, und committe ihn nie. Ohne ihn lassen sich die Pager nur noch per USB aktualisieren.

2. Den öffentlichen Schlüssel `firmware/certs/ota_signing_pub.pem` committen. Ohne ihn baut die Firmware nicht.

3. Jeden Pager einmal per USB mit einem offiziellen Build flashen, damit er den öffentlichen Schlüssel und den Update-Code hat:

   ```bash
   CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload
   ```

   Ab dann kommen Updates über WLAN.

Wer mit diesem Repo einen eigenen Circle betreibt, erzeugt sein eigenes Schlüsselpaar. Es ersetzt den öffentlichen Schlüssel im Repo, damit die eigenen Pager nur die eigenen Releases annehmen.

## Ein Update veröffentlichen

Die vollständige Checkliste, mit neuen Pagern und Stolperfallen, steht in [RELEASE.de.md](RELEASE.de.md).

```bash
git tag v0.3.0                      # die Version ist "git describe"
python3 firmware/tools/release.py   # braucht einen sauberen Arbeitsstand
cd backend && func azure functionapp publish <deine-function-app> --javascript
```

Danach im Tab *Firmware* **„Update verteilen“** drücken. Das räumt auch veraltete Angebote auf, z. B. nach einem Rückfall; nach dem Zurückziehen eines Releases also ebenfalls einmal drücken. Pager, die online sind, starten sofort, die anderen beim nächsten Verbinden. Der Pager zeigt den Fortschritt auf dem Display und startet mit der neuen Version neu.

Die Gesamtdatei `…-full.bin` (seit Patch 137) bekommen Pager nie über WLAN, sie ist nur für neue Pager per USB. Fehlt sie bei einem älteren Release, ergänzt sie `python3 firmware/tools/release.py full`, solange dessen Build noch in `firmware/.pio` liegt.

`backend/firmware/` ist nicht in git: Jedes Release ersetzt den Ordner, und er kommt mit dem nächsten Deployment nach Azure.

## Grenzen

- Der Rückfall schützt vor Firmware, die startet, aber keine Verbindung bekommt. Firmware, die schon vor `setup()` abstürzt (z. B. in einem statischen Konstruktor), fängt er nicht ab, dann braucht der Pager USB.
- Die Partitionstabelle (`min_spiffs.csv`, zwei App-Bereiche mit je 1,9 MB) darf sich über WLAN nicht ändern.
- Der ESP32-C6 braucht ein eigenes PlatformIO-env und einen Eintrag in `ENVS` in `release.py`, siehe Kommentar in `platformio.ini`.
