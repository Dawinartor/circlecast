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
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/readme/display-animation-dark.gif">
    <img src="brand/readme/display-animation-light.gif" alt="Display-Animation: Start, neue Nachricht, quittieren" width="300">
  </picture>
</p>

Wer ein Gerät hat, kann über einen QR-Code am Pager eine kurze Nachricht in die Runde schicken. Sie erscheint auf allen Pagern, gemächlich nacheinander statt im Sekundentakt.

## Aufbau

- `firmware/`: ESP32-C3 SuperMini + rundes GC9A01-Display (PlatformIO, Arduino)
- `backend/`: Azure Function App: Kopplung per PIN, Senden, Warteschlange (Node.js)
- `brand/`: Logo, Farben und Web-Icons ([Übersicht](brand/README.md))
- `web/`: (geplant) Admin-Seite als Azure Static Web App

## So funktioniert es

- **Einrichten:** Beim ersten Start öffnet der Pager ein eigenes WLAN mit QR-Code. Im Setup-Portal werden WLAN und eine 6-stellige Kopplungs-PIN eingetragen. Im Code stehen keine Geheimnisse.
- **Senden:** BOOT-Taster 2 Sekunden halten zeigt den Sende-QR. Das Handy öffnet die Sende-Seite und schreibt in die Runde.
- **Empfangen:** Der Sender-Punkt im Logo springt an eine zufällige Stelle im Kreis, Wellen laufen zur Mitte, dann erscheint die Nachricht mit Absender.
- **Regeln der Runde** (einstellbar in der Function App): max. 75 Zeichen, 2 Nachrichten pro Tag und Gerät, 1 wartende Nachricht, mindestens 60 Minuten Abstand, Nachtruhe 22–7 Uhr.
- **Taster:** kurz = Nachricht quittieren, 2 s halten = Sende-QR (noch einmal 2 s = zurück), 8 s halten = Setup.

## Dokumentation

- [Pinout und Verkabelung](firmware/docs/PINOUT.md)
- [Logo und Farben](brand/README.md)

## Lizenzen

- Schrift JetBrains Mono: SIL Open Font License 1.1 (`firmware/fonts/OFL.txt`)
