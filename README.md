<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/svg/circlecast-logo-horizontal-dark.svg">
    <img src="brand/svg/circlecast-logo-horizontal-light.svg" alt="CircleCast" width="420">
  </picture>
</p>

<p align="center">
  <strong>A small round pager for your closest circle of friends.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ESP32--C3-SuperMini-1D9E75?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-C3">
  <img src="https://img.shields.io/badge/Display-GC9A01_round-1D9E75?style=flat-square" alt="GC9A01">
  <img src="https://img.shields.io/badge/PlatformIO-Arduino-EF9F27?style=flat-square&logo=platformio&logoColor=white" alt="PlatformIO">
  <img src="https://img.shields.io/badge/Azure-IoT_Hub_·_Functions-EF9F27?style=flat-square&logo=microsoftazure&logoColor=white" alt="Azure">
  <img src="https://img.shields.io/badge/Node.js-22-5F5E5A?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22">
</p>

<p align="center">
  <b>English</b> · <a href="README.de.md">Deutsch</a>
</p>

<p align="center">
  <img src="brand/readme/display-animation.webp" alt="Display animation: boot, new message" width="300">
</p>

Everyone in the circle has one of these pagers on their desk. Scan the QR code on your pager, type a short message on your phone, and it shows up on every pager in the circle. Not instantly, though: messages arrive one at a time, at least an hour apart, and never at night. CircleCast is deliberately slow. It's meant for small signs of life, not for chatting.

> [!NOTE]
> The code and docs are in English. The user interface (pager display, send page, operator and moderator pages, setup portal) is currently in **German**. See [Translating the interface](docs/SETUP.md#translating-the-interface) if you want to change that.

## Features

- **Round display, round layout.** Each line gets as much width as the circle allows at its height, long words are hyphenated, and the text switches from 20 px to 14 px when needed. Line breaks are supported.
- **Send from your phone.** Hold the button for 2 s, scan the QR code, write. No app, no account: the link is signed with the pager's own key. The send page shows a live preview of the round display and has ten emojis (🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕, from Twemoji), small in the text or big when one stands alone; the operator page also has the two CircleCast circles, which only the admin can send, and its *Einstellungen* (settings) tab sets the display brightness and shows device info (Wi-Fi, firmware, device ID).
- **Also without a pager.** Friends without hardware join with the same PIN in the CircleCast app (a web app for the home screen): the newest message, sending through the same queue, a notification on new messages. See [docs/APP.md](docs/APP.md).
- **Home Assistant.** The integration [circlecast-ha](https://github.com/Dawinartor/circlecast-ha) (HACS) joins with the same PIN: newest message as a sensor, pictures as an image entity, an event for automations and a dashboard card that draws the round display. It only receives; sending is for pagers and the app (from integration 0.6.0 on).
- **Slow on purpose.** One queue for the whole circle, a minimum gap between messages, a daily limit per pager, and quiet hours at night. All rules are app settings, so changing them needs no deploy.
- **Quiet at night.** During the quiet hours the pager dims and shows any of the logo, the time, the date and the circle's countdown (set by the moderator, e.g. "Silvester · noch 25 Tage"). Each person chooses what and how bright on the send page. Messages that arrive meanwhile appear in the morning.
- **Your own messages are marked.** There are no names: your own pager marks it with a small teal dot on top, so you know it was delivered. Right after sending, it confirms that the message is queued.
- **The latest message stays.** It is kept in flash and shown again after every restart, also after a firmware update, until the next one arrives (since firmware v0.7.0 there is no acknowledging: the pager always shows the newest message). A pager that was switched off for a while picks up the newest message from its device twin when it reconnects. After 14 days without a new message it is gone: from the pager, the twin and the history.
- **Operator page and moderator page.** The operator page (function key) shows every circle and device: system status, IoT Hub usage, creating circles with name, tag and colour, inviting moderators, pausing, moving devices between circles, reading along in other circles: any device (pager, app, Home Assistant) can also get the messages of chosen circles or of all of them, also future ones (a message of another circle shows that circle's tag at the bottom and a thin ring in its colour, on the pager from firmware v0.6.0; if two circles are due at once, a device gets one message per minute), firmware updates and an announcement to all circles. Each circle is managed on the moderator page, by its moderator (link) or by the operator (*Moderieren*): paired pagers with online status, the queue (delete a message or send it right away), history with delivery count, pairing new pagers by PIN, resetting a daily limit, removing a pager from the circle (an online pager resets itself and shows the setup QR code), a folded danger zone to remove all pagers or reset the whole circle, and messages to the whole circle: through the queue, or as an announcement shown instantly on all pagers for 3 minutes. The queue can go in a fixed order (with arrows), take turns or go by chance, with a gap of 15, 30, 45 or 60 minutes, and the admin's own messages can be put aside for a set time. Plus the rules of the circle (daily limit, length, app switch).
- **Channels.** Messages from outside in the circle: from an RSS/Atom feed (shortened to fit the display) or as text the moderator writes into it. The operator allows channels per circle, the moderator creates them and chooses how many come a day (up to 10, at most 5 active channels). They go only to the circle's own devices, with the channel's tag and colour. Each person subscribes to the ones they want and marks important channels: those count like circle messages on the display, the others give way.
- **No secrets in the code.** Wi-Fi and pairing PIN are entered in a captive portal on the pager. The backend authenticates with a managed identity, without any keys.

## How it works

```
Phone ── send page ──► Azure Function App ──► queue (Table Storage)
                         │                       │  timer: gap, daily limit, quiet hours
                         │                       ▼
                         │                    IoT Hub ──MQTT──► all pagers
                         ├── operator page (function key)
                         └── moderator page (moderator link)
```

| Button (BOOT) | Action |
|---|---|
| short press | ends an announcement, the send confirmation or the standby preview early (nothing else) |
| hold 2 s | show the send QR code (again: back to the previous screen) |
| hold 8 s | open the setup portal (Wi-Fi, pairing PIN) |

**Pairing:** On the operator page (tab *Pager*) or the moderator page you tap **PIN erzeugen** (create PIN) and get a 6-digit PIN, valid for 15 minutes. On the pager you open the setup portal, connect to its Wi-Fi, and enter your Wi-Fi details and the PIN. The pager exchanges the PIN for its IoT Hub credentials and stores them in flash.

## Repository

| Folder | Content |
|---|---|
| [`firmware/`](firmware) | ESP32-C3 SuperMini + round GC9A01 display (PlatformIO, Arduino, LovyanGFX) |
| [`backend/`](backend) | Azure Function App (Node.js 22): pairing, sending, queue, operator and moderator pages |
| [`case/`](case) | 3D-printed cases (3MF) |
| [`brand/`](brand) | Logo, colors and web icons |
| [`docs/`](docs) | Build and setup guide |

## Build your own

You need an ESP32-C3 SuperMini, a round 1.28″ GC9A01 display (the 8-pin module with backlight control), eight wires and an Azure subscription. For a small circle, the Azure part costs next to nothing (IoT Hub free tier, Functions free grant, a few cents for Table Storage). The full walkthrough, from wiring to the first message, is in **[docs/SETUP.md](docs/SETUP.md)**.

<p align="center">
  <a href="firmware/docs/PINOUT.md"><img src="firmware/docs/pinout.png" alt="Pinout: 8-pin GC9A01 display and ESP32-C3 SuperMini" width="560"></a>
</p>

## Documentation

The Function App serves a public project page to share at `/api/projekt` (in German): demo, components, cases with a 3D view and download, wiring step by step and the current firmware to flash from the browser.

- [Build and setup guide](docs/SETUP.md)
- [CircleCast app (without a pager)](docs/APP.md)
- [Home Assistant integration (separate repo)](https://github.com/Dawinartor/circlecast-ha)
- [Moderating a circle](docs/MODERATOR.md)
- [Pinout and wiring](firmware/docs/PINOUT.md)
- [Firmware updates over the air](docs/OTA.md)
- [Release checklist](docs/RELEASE.md)
- [Error codes on the pager](docs/ERRORS.md)
- [Logo and colors](brand/README.md)

## Built with Claude

CircleCast is a learning project. I wanted to get to know the Azure cloud by building something real, and I built it together with [Claude](https://claude.ai) by Anthropic: IoT Hub, Function Apps, managed identities, Table Storage and Application Insights, plus the firmware and the web pages around them. We worked through it step by step, and along the way I learned how the pieces fit together.

## Licenses

- No license has been chosen for CircleCast itself yet. Until then, all rights are reserved.
- Font JetBrains Mono: SIL Open Font License 1.1 ([`firmware/fonts/OFL.txt`](firmware/fonts/OFL.txt))
- Font Figtree (project page): SIL Open Font License 1.1 ([`Figtree.LICENSE.txt`](backend/src/web/project/Figtree.LICENSE.txt))
- esptool-js 0.8.1 by Espressif (project page, flashing in the browser): Apache License 2.0 ([`esptool.LICENSE.txt`](backend/src/web/project/esptool.LICENSE.txt))
- Emoji graphics: [Twemoji](https://github.com/jdecked/twemoji), © Twitter, Inc and other contributors, licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([`brand/emoji/twemoji/LICENSE-GRAPHICS`](brand/emoji/twemoji/LICENSE-GRAPHICS)). The two circles (⭕ and the admin circle) are CircleCast's own.
