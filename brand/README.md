# CircleCast – Logo und Markenfarben

Logo „Freundeskreis“: Ring aus Freunden, ein Punkt sendet (amber) mit Wellen zur Mitte.
Die Geometrie entspricht genau der Firmware (`firmware/src/logo.cpp`, 240×240).

## Farben

| Name | Hex | RGB565 (Display) | Verwendung |
|---|---|---|---|
| Teal | `#1D9E75` | `0x1CEE` | Ring, Freunde-Punkte |
| Amber | `#EF9F27` | `0xECE4` | Sender, Wellen, „Cast“ auf dunkel |
| Amber dunkel | `#BA7517` | – | „Cast“ auf hellem Hintergrund (Kontrast) |
| Tinte | `#1F1F1D` | – | Text auf hell |
| Papier | `#F1EFE8` | – | Text auf dunkel |
| Display | `#0B0B0B` | – | Hintergrund App-Icon |

Schrift im Schriftzug: JetBrains Mono SemiBold (wie auf dem Display), in den SVGs als Pfade – keine Schriftart nötig.

## Dateien

- `svg/` – Master-Dateien, beliebig skalierbar
  - `circlecast-icon.svg` – Logo, transparent
  - `circlecast-icon-small.svg` – vereinfacht für sehr kleine Größen (ohne Wellen, dickere Punkte)
  - `circlecast-icon-mono-dark.svg` / `-mono-light.svg` – einfarbig, z. B. für Gehäuse-Prägung
  - `circlecast-logo-horizontal-light.svg` / `-dark.svg` – Logo mit Schriftzug für hellen/dunklen Hintergrund
  - `circlecast-app-icon.svg`, `circlecast-maskable.svg` – Quellen der App-Icons
- `png/` – Logo und Schriftzug als PNG
- `web/` – fertig für die PWA/Static Web App (in den öffentlichen Ordner der Web-App kopieren)

## Einbinden in der Web-App

```html
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0B0B0B">
```

```json
{
  "name": "CircleCast",
  "short_name": "CircleCast",
  "background_color": "#0B0B0B",
  "theme_color": "#0B0B0B",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```
