# CircleCast – logo and brand colors

**English** · [Deutsch](README.de.md)

<p align="center">
  <img src="svg/circlecast-icon.svg" alt="CircleCast icon" width="120">
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="svg/circlecast-logo-horizontal-dark.svg">
    <img src="svg/circlecast-logo-horizontal-light.svg" alt="CircleCast logo" width="320">
  </picture>
</p>

The logo shows a circle of friends: a ring of dots, one of which (amber) sends waves toward the center.
Its geometry matches the boot animation in the firmware exactly (`firmware/src/logo.cpp`, 240×240).

## Colors

| Name | Hex | RGB565 (display) | Used for |
|---|---|---|---|
| Teal | `#1D9E75` | `0x1CEE` | ring, friend dots, your own messages |
| Amber | `#EF9F27` | `0xECE4` | sender, waves, "Cast" on dark, announcements |
| Amber dark | `#BA7517` | – | "Cast" on light backgrounds (contrast) |
| Ink | `#1F1F1D` | – | text on light |
| Paper | `#F1EFE8` | – | text on dark |
| Display | `#0B0B0B` | – | app icon background |

Typeface of the wordmark: JetBrains Mono SemiBold, the same as on the display. In the SVGs it is converted to paths, so no font is needed.

## Files

- `svg/` – master files, scalable
  - `circlecast-icon.svg` – logo, transparent
  - `circlecast-icon-small.svg` – simplified for very small sizes (no waves, thicker dots)
  - `circlecast-icon-mono-dark.svg` / `-mono-light.svg` – single color, e.g. for embossing a case
  - `circlecast-logo-horizontal-light.svg` / `-dark.svg` – logo with wordmark for light/dark backgrounds
  - `circlecast-app-icon.svg`, `circlecast-maskable.svg` – sources of the app icons
- `png/` – logo and wordmark as PNG
- `web/` – favicons and app icons, ready for a web app (copy them into its public folder). The backend serves copies of them from `backend/src/web/icons/`.
- `emoji/` – the emojis of the pagers: `twemoji/` holds the ten for everyone (🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕), graphics from [Twemoji](https://github.com/jdecked/twemoji) under CC-BY 4.0 (`twemoji/LICENSE-GRAPHICS`, credited in the README); `circle-client.svg` (⭕, the ring like the client icon) and `circle-admin.svg` (U+E000, the logo with its waves) are drawn in the brand colors and only the admin can send them. `firmware/tools/make_emoji.py` turns them into images for the display, copies them to `backend/src/web/emoji/` for the web pages and builds a small color font from them (`backend/src/web/shared/CircleCastEmoji.woff2`), so the text boxes show them instead of the phone's own emojis; run it after changing one.
- `readme/` – display animation (README) and social preview image (set it under *Settings → General → Social preview* on GitHub; it is not linked from the docs)

## Using them in a web app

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
