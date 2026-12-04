# CircleCast – Logo und Markenfarben

[English](README.md) · **Deutsch**

<p align="center">
  <img src="svg/circlecast-icon.svg" alt="CircleCast-Icon" width="120">
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="svg/circlecast-logo-horizontal-dark.svg">
    <img src="svg/circlecast-logo-horizontal-light.svg" alt="CircleCast-Logo" width="320">
  </picture>
</p>

Das Logo zeigt einen Freundeskreis: einen Ring aus Punkten, von denen einer (Amber) Wellen zur Mitte schickt.
Seine Geometrie entspricht exakt der Start-Animation in der Firmware (`firmware/src/logo.cpp`, 240×240).

## Farben

| Name | Hex | RGB565 (Display) | Verwendet für |
|---|---|---|---|
| Teal | `#1D9E75` | `0x1CEE` | Ring, Freundes-Punkte, eigene Nachrichten |
| Amber | `#EF9F27` | `0xECE4` | Absender, Wellen, „Cast“ auf dunklem Grund, Durchsagen |
| Amber dunkel | `#BA7517` | – | „Cast“ auf hellem Grund (Kontrast) |
| Ink | `#1F1F1D` | – | Text auf hellem Grund |
| Paper | `#F1EFE8` | – | Text auf dunklem Grund |
| Display | `#0B0B0B` | – | Hintergrund des App-Icons |

Schrift der Wortmarke: JetBrains Mono SemiBold, dieselbe wie auf dem Display. In den SVGs ist sie in Pfade umgewandelt, es wird also keine Schrift benötigt.

## Dateien

- `svg/` – Master-Dateien, skalierbar
  - `circlecast-icon.svg` – Logo, transparent
  - `circlecast-icon-small.svg` – vereinfacht für sehr kleine Größen (ohne Wellen, dickere Punkte)
  - `circlecast-icon-mono-dark.svg` / `-mono-light.svg` – einfarbig, z. B. zum Prägen in ein Gehäuse
  - `circlecast-logo-horizontal-light.svg` / `-dark.svg` – Logo mit Wortmarke für hellen/dunklen Grund
  - `circlecast-app-icon.svg`, `circlecast-maskable.svg` – Quellen der App-Icons
- `png/` – Logo und Wortmarke als PNG
- `web/` – Favicons und App-Icons, fertig für eine Web-App (in deren Public-Ordner kopieren). Das Backend liefert Kopien davon aus `backend/src/web/icons/` aus.
- `emoji/` – die Emojis der Pager: `twemoji/` enthält die zehn für alle (🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕), Grafiken von [Twemoji](https://github.com/jdecked/twemoji) unter CC-BY 4.0 (`twemoji/LICENSE-GRAPHICS`, Nachweis in der README); `circle-client.svg` (⭕, der Ring wie im Client-Icon) und `circle-admin.svg` (U+E000, das Logo mit Wellen) sind in den Markenfarben gezeichnet und nur für den Admin. `firmware/tools/make_emoji.py` macht daraus Bilder fürs Display, kopiert sie nach `backend/src/web/emoji/` für die Webseiten und baut daraus eine kleine Farbschrift (`backend/src/web/shared/CircleCastEmoji.woff2`), damit die Textfelder sie statt der Handy-Emojis zeigen; nach einer Änderung neu ausführen.
- `readme/` – Display-Animation (README) und Social-Preview-Bild (auf GitHub unter *Settings → General → Social preview* hinterlegen; es ist in der Doku nicht verlinkt)

## Einbinden in eine Web-App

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
