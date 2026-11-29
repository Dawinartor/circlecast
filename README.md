# CircleCast

Ein kleiner runder Pager für den engsten Kreis. Wer ein Gerät hat, kann über einen QR-Code am Pager eine kurze Nachricht in die Runde schicken. Sie erscheint auf allen Pagern, gemächlich nacheinander statt im Sekundentakt.

## Aufbau

- `firmware/`: ESP32-C3 SuperMini + rundes GC9A01-Display (PlatformIO, Arduino)
- `backend/`: Azure Function App: Kopplung per PIN, Senden, Warteschlange (Node.js)
- `web/`: (geplant) Admin-Seite als Azure Static Web App

## So funktioniert es

- **Einrichten:** Beim ersten Start öffnet der Pager ein eigenes WLAN mit QR-Code. Im Setup-Portal werden WLAN und eine 6-stellige Kopplungs-PIN eingetragen. Im Code stehen keine Geheimnisse.
- **Senden:** BOOT-Taster 2 Sekunden halten zeigt den Sende-QR. Das Handy öffnet die Sende-Seite und schreibt in die Runde.
- **Regeln der Runde** (einstellbar in der Function App): max. 75 Zeichen, 2 Nachrichten pro Tag und Gerät, 1 wartende Nachricht, mindestens 60 Minuten Abstand, Nachtruhe 22–7 Uhr.
- **Taster:** kurz = Nachricht quittieren, 2 s halten = Sende-QR (noch einmal 2 s = zurück), 8 s halten = Setup.

## Dokumentation

- [Pinout und Verkabelung](firmware/docs/PINOUT.md)

## Lizenzen

- Schrift JetBrains Mono: SIL Open Font License 1.1 (`firmware/fonts/OFL.txt`)
