# Build and setup guide

**English** · [Deutsch](SETUP.de.md)

This guide takes you from loose parts to the first message on your own CircleCast circle. Plan about two hours, most of it for the Azure part the first time.

**Contents**

1. [What you need](#1-what-you-need)
2. [Wire the pager](#2-wire-the-pager)
3. [Create the Azure resources](#3-create-the-azure-resources)
4. [Deploy the backend](#4-deploy-the-backend)
5. [Flash the firmware](#5-flash-the-firmware)
6. [Pair the first pager](#6-pair-the-first-pager)
7. [Send the first message](#7-send-the-first-message)
8. [Rules of the circle](#8-rules-of-the-circle)
9. [Troubleshooting](#9-troubleshooting)
10. [Translating the interface](#translating-the-interface)

The user interface is in German. Wherever you see German text on the pager or a web page, this guide gives the English meaning, and the [glossary](#glossary-of-on-screen-texts) at the end lists all of them.

---

## 1. What you need

**Per pager**

| Part | Notes |
|---|---|
| ESP32-C3 SuperMini | USB-C, 2.4 GHz Wi-Fi only |
| Round 1.28″ TFT, GC9A01 controller, 240 × 240, SPI | The 8-pin module with a `BLK` (backlight) pin, so the firmware can set the brightness. |
| 8 thin wires | Soldered for the magnetic case; jumper wires (female–female) or a breadboard are enough to try it out |
| 4 M2 × 8 countersunk screws | Both cases, they hold the display |
| 4 M2 nuts | Prototype case, on the screws at the back |
| 4 M2 heat-set inserts, 3 mm long, 3.5 mm outer diameter | Magnetic case, melted into the lid |
| 2 magnets, 6 × 2 mm | Magnetic case, glued into the back |
| USB-C cable and a USB power supply | The pager runs on USB power, there is no battery. |

**Once, for the circle**

- An Azure subscription
- A computer with [PlatformIO](https://platformio.org/install) (CLI, or the VS Code / CLion plugin), [Node.js 22](https://nodejs.org/), [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) and [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local)

**Cost:** For a small circle this is close to free. IoT Hub runs on the free tier (8,000 messages per day), the Function App stays within the monthly free grant of the Flex Consumption plan, and Table Storage costs a few cents per month. Set a daily cap on Application Insights so logs can't surprise you.

The free tier counts in 0.5 KB blocks, also twin reads and updates. A full twin read from the backend is about 3.7 KB (8 blocks, mostly metadata Azure adds to every field), so the backend never reads whole twins in a loop: the operator page, the rollout and the daily cleanup use one twin query that only returns the fields they need (`backend/src/lib/twins.js`), the operator page keeps the firmware facts for 10 minutes (fresh while the *Wartung* tab is open), and the send page reads its pager's settings and device info once when it loads; settings saved there are also kept in the `Devices` table. The pagers keep quiet too (firmware v0.5.0 and newer): their connection token lasts a day, renewing it fetches nothing, and they report Wi-Fi and firmware only when something changed; the twin is only fetched after a restart or a real connection drop. That leaves a few units per pager and day plus about two per message and pager, so 100 pagers stay well below 8,000. Check the usage under IoT Hub → *Overview* (IoT Hub Usage) or *Metrics*, or in the tab *Betrieb* of the monitoring workbook (`monitoring/`).

## 2. Wire the pager

Eight wires, display directly to the ESP32-C3. The full table, the pin order of the display and notes on strapping pins are in [PINOUT.md](../firmware/docs/PINOUT.md).

![Pinout: 8-pin GC9A01 display and ESP32-C3 SuperMini](../firmware/docs/pinout.png)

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

> **Connect by the labels on the display board, not by position.** Other boards may use a different order; wired by position, the power supply can end up reversed and the data lines shifted.

`SDA` and `SCL` are SPI lines on this display despite their names. The BOOT button on the ESP32 (GPIO 9) is the pager's only button.

### Case

Both print files are in [`case/`](../case):

| Case | Size | File |
|---|---|---|
| Magnetic case, closed, for the fridge | 52 × 52 × 20 mm | [`circlecast-magnetic-20mm.3mf`](../case/circlecast-magnetic-20mm.3mf) |
| Prototype case, open stand in one piece | 48 × 50 × 76 mm | [`circlecast-prototyping-case-esp32c3-v1.3mf`](../case/circlecast-prototyping-case-esp32c3-v1.3mf) |

**Heat-set inserts (magnetic case):** set all four before assembling. Put an insert on the hole in a pillar of the lid, press it in slowly and straight with a soldering iron until it is flush, and let it cool down before driving in a screw. The M2 × 8 screws go through the front and the mounting holes of the display into these inserts.

**Fastening the display (prototype case):** hold the display against the opening from behind, put the four M2 × 8 screws through the case and the display from the front and tighten the M2 nuts at the back, only finger-tight. This case needs no heat-set inserts.

## 3. Create the Azure resources

Create everything in one resource group and one region. The names below are examples, pick your own.

| Resource | Settings |
|---|---|
| **IoT Hub** `iot-circlecast` | Tier **F1 (free)**, one per subscription. S1 works as well; B1 doesn't (no cloud-to-device messages, no twins). |
| **Storage account** `stcirclecast` | StorageV2, LRS. Holds the tables (devices, messages, PINs). The tables are created automatically on first use. |
| **User-assigned managed identity** `id-circlecast` | The backend signs in with it, no keys anywhere. |
| **Function App** `func-circlecast` | Hosting plan **Flex Consumption**, runtime **Node.js 22**, instance memory 512 MB. Under *Identity*, add the user-assigned identity. Application Insights is created along with it. |

Optional but recommended on the Function App: *Settings → Scale and concurrency*, set the maximum instance count to 2. That caps the cost even if something goes wrong.

### Roles for the managed identity

The identity needs two role assignments (*Access control (IAM) → Add role assignment → Managed identity*):

| Scope | Role | Why |
|---|---|---|
| IoT Hub | **IoT Hub Data Contributor** | create devices when a PIN is redeemed, send messages to the pagers, write the newest message and the brightness into their device twins, read their online state and device info |
| Storage account | **Storage Table Data Contributor** | read and write the tables |

With the Azure CLI:

```bash
PRINCIPAL=$(az identity show -g <resource-group> -n id-circlecast --query principalId -o tsv)
az role assignment create --assignee "$PRINCIPAL" --role "IoT Hub Data Contributor" \
  --scope $(az iot hub show -n iot-circlecast --query id -o tsv)
az role assignment create --assignee "$PRINCIPAL" --role "Storage Table Data Contributor" \
  --scope $(az storage account show -n stcirclecast --query id -o tsv)
```

To browse the tables in the portal yourself, give your own account *Storage Table Data Contributor* as well. Being Owner is not enough to read table contents.

### App settings

In the Function App under *Settings → Environment variables*:

| Name | Value |
|---|---|
| `AZURE_CLIENT_ID` | Client ID of the managed identity (overview page of `id-circlecast`) |
| `IOTHUB_HOST` | `iot-circlecast.azure-devices.net` |
| `TABLE_ENDPOINT` | `https://stcirclecast.table.core.windows.net` |

The rules of the circle are optional settings as well, see [section 8](#8-rules-of-the-circle).

## 4. Deploy the backend

```bash
az login
cd backend
npm install
func azure functionapp publish func-circlecast --javascript
```

At the end, `func` lists the functions it found: `assets`, `brightness`, `claim`, `dispatch`, `firmware`, `manage-*`, `page`, `pairing`, `pairing-status`, `send` and `status`. If that list is empty, `node_modules` is probably missing. Run `npm install` and publish again.

For local runs with `func start`, create `backend/local.settings.json` (it is git-ignored). Locally, the backend signs in with your `az login` account, so that account needs the same two roles as the managed identity.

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

## 5. Flash the firmware

1. Open `firmware/src/claim.h` and set your addresses (*Overview → Default domain* of the Function App, with `https://`, no trailing slash; the IoT Hub's *Hostname*):

   ```cpp
   #define DEVICE_BASE "https://func-circlecast-xxxx.westeurope-01.azurewebsites.net"
   #define SEND_BASE   DEVICE_BASE
   constexpr const char* IOT_HUB_HOST = "iot-circlecast.azure-devices.net";
   ```

   None of this is secret. `DEVICE_BASE` is where the pager redeems its PIN and loads updates, `SEND_BASE` is where the send QR code points (short path `/api/s`, the same send page as `/api/compose`); with a custom domain for the send page later, only `SEND_BASE` changes. The pager accepts IoT Hub credentials only for `IOT_HUB_HOST`: a PIN from another backend is refused (E20 *Fremder IoT Hub*). TLS trusts two roots, DigiCert Global Root G2 and Microsoft RSA Root CA 2017 (`firmware/certs/roots.pem`), so a certificate change on Azure's side doesn't lock the pagers out.

2. Create the key that signs firmware updates (once, see [OTA](OTA.md)). The firmware doesn't build without its public key:

   ```bash
   python3 firmware/tools/release.py keygen
   ```

3. Connect the ESP32 via USB-C and flash:

   ```bash
   pio run -d firmware -t upload -t monitor
   ```

   This is a `dev` build that ignores updates over the air. For pagers that should update themselves, flash an official build instead: `CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload`.

   If the upload fails: hold BOOT, press RST briefly, release BOOT, and try again. Close any serial monitor before uploading.

4. The display shows the CircleCast logo and then the setup screen, because nothing is configured yet.

## 6. Pair the first pager

**Create a PIN on the operator page**

1. Open `https://<your-function-app>/api/manage`.
2. It asks for a key: use the Function App's *App keys → default* key. The browser remembers it.
3. Tab **Circles** → open the circle → **Gerät koppeln** (pair device): the PIN shows at once (Patch 82; the circle can still be changed in the box, **PIN erzeugen** gives a new one). On the moderator page it is the view **Geräte** (devices). The PIN is valid for 15 minutes; a bar shows the time left. Pagers have no names; each gets a random device ID like `pager-3fa91c`, shown above the PIN. As soon as the pager has redeemed the PIN, the page says so. For this the page asks the Pairings table every 3 seconds, which costs no IoT Hub messages.

**Set up the pager**

1. The pager shows **Einrichtung / QR scannen** (setup / scan the QR code), alternating every 8 seconds with its Wi-Fi name `Pager-Setup-XXXX` and password as text.
2. Scan the QR code, or join that Wi-Fi by hand. The setup page opens by itself; if not, go to `http://192.168.4.1`.
3. Fill in **WLAN-Name** (your Wi-Fi, 2.4 GHz only), **WLAN-Passwort** (Wi-Fi password) and **Kopplungs-PIN** (pairing PIN), then **Speichern und neu starten** (save and restart).
4. The pager restarts, connects and redeems the PIN. If the circle has a welcome text, that is its first message (firmware v0.7.0 has no greeting of its own any more).

To change Wi-Fi or pair again later, hold BOOT for 8 seconds. Opening the setup portal changes nothing until you save, and an existing pairing stays active until a new PIN has been redeemed successfully. A short press on BOOT leaves the portal again (**BOOT = abbrechen**, BOOT = cancel), and so do 10 minutes without any activity on the setup page.

Before giving a pager away or throwing it out: press the bin icon (**Entfernen**, remove) next to the pager on the operator page (tab *Pager*) or the moderator page, which deletes the device in IoT Hub so its key, send link and queued messages stop working. If the pager is online (firmware v0.4.5 or newer), it resets itself first: it forgets the circle (device key, PIN, last message), keeps its Wi-Fi and restarts into the setup page with the QR code, ready for a new PIN. An offline pager shows error E30 afterwards. To wipe it completely, hold BOOT for 8 s and choose **Pager zurücksetzen** (reset pager) at the bottom of the setup page. This erases the whole NVS on the pager (Wi-Fi password, device key, last message, brightness); it restarts into the setup like a new one.

**Gefahrenzone** (danger zone, moderator page, gear): **Alle Geräte entfernen** (remove all devices) does the above for every device of the circle at once, and deletes open PINs; the history stays. **Circle zurücksetzen** (reset circle) also deletes every message (queue, put aside, history) and sets order and gap back to the defaults. Both ask you to type a word (ENTFERNEN / ZURÜCKSETZEN) and show what was removed. The rules in the app settings, the firmware release and the timer heartbeats are never touched. The remote reset is an IoT Hub direct method (`unpair`); the Function App's managed identity needs a role that may invoke it (*IoT Hub Data Contributor* covers it).

## 7. Send the first message

1. On the pager, hold BOOT for 2 seconds. The send QR code appears (**Senden / mit Handy scannen**, send / scan with your phone).
2. Scan it. The send page shows **Nachricht an deinen Circle** (message to your circle), the remaining messages for today and a live preview of the display.
3. Write something and tap **Senden** (send). The pager confirms with **Gesendet / In der Warteschlange** (sent / queued) and returns to its previous screen.
4. A timer checks the queue every minute. If the gap since the last message has passed and it isn't quiet hours, the message goes out to all pagers. No names are shown: on your own pager the message gets a small teal dot on top, the other pagers use the whole display for the text.

While your message waits, the send page shows **Deine Nachricht wartet** (your message is waiting); tap **Platz anzeigen** to see its place in the queue. On the operator page, **Jetzt senden** (send now) sends a queued message immediately, ignoring the gap and quiet hours; the rest of the queue keeps its rhythm. The history marks it **Vorgezogen** (sent early).

The pager always shows the newest message, also after a restart (no acknowledging since firmware v0.7.0). A short press only ends an announcement, the send confirmation or the standby preview early.

**Settings and device info:** The send page has a second tab, **Einstellungen** (settings). There you set the brightness (5–100 %), turn the display (**Display drehen**: 0°, 90°, 180° or 270° clockwise, for a display mounted the wrong way round or sideways; firmware v0.8.1 on, Patch 89c, desired property `rotation`), choose what the pager shows during the quiet hours (**Anzeige in der Nachtruhe**: under *Pager Hintergrund* switch logo, clock, date and **Countdown** on and off one by one (the countdown only while the circle's moderator has set one, from firmware v0.7.0; the layout adapts to what is chosen), nothing at all keeps the display dark; the clock format 14:05, 14:05:30 or 2:05 PM, the date format 24.12., Do, 24. Dez. or 24.12.2026, and the brightness during that time, 20 % by default; the eye button in the corner of that card shows the standby on the pager for 15 seconds, also during the day, and a short press on the pager ends it early), and see the pager's online state, device ID, Wi-Fi, firmware version and pairing date. Both settings go to the pager through its device twin, take effect immediately and survive a restart.

## 8. Rules of the circle

All optional, set them as app settings on the Function App. Changing a setting restarts the app, no deploy needed. `MAX_LENGTH`, `MAX_PER_DAY`, `MAX_WAITING` and `GAP_MINUTES` are the defaults for every circle: a circle can keep its own values (table `Circles`), and as long as it hasn't, the app settings apply. Quiet hours and retention are the same for all circles.

| Setting | Default | Meaning |
|---|---|---|
| `MAX_LENGTH` | 75 | characters per message (a line break or an emoji counts as one). Allowed are the characters of the pager font (Latin-1) and the ten emojis 🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕; the admin may also send the two CircleCast circles (⭕ and the admin circle) |
| `MAX_PER_DAY` | 2 | messages per pager per day (Europe/Berlin day) |
| `MAX_WAITING` | 1 | queued messages per pager at a time |
| `GAP_MINUTES` | 60 | gap between two messages in the circle, until one is chosen on the moderator page (15, 30, 45 or 60) |
| `QUIET_FROM` / `QUIET_UNTIL` | 22 / 7 | quiet hours (hour of day, Europe/Berlin). Equal values switch them off. The pagers go into standby meanwhile: at their own brightness (20 % unless changed on the send page), showing only what was chosen of logo, time and date, new messages appear afterwards. They learn changed hours at pairing, with the daily cleanup and whenever someone saves the standby choice. |
| `RETENTION_DAYS` | 14 | days a message is kept: in the history on the moderator page, in the device twins and on the pagers |
| `RINGS_YEARS` | 5 | years the daily counters of the recap are kept (at least 2). The sum of each year stays for good. |
| `TWIN_ONLY` | false | `true`: pagers from firmware v0.6.0 on get circle messages only through their device twin (`lastMessage`) instead of a cloud-to-device message plus the twin. Halves the IoT Hub units per message and pager (measured, see `monitoring/README.md`). Older pagers keep getting both. Switch it on only after the rollout of v0.6.0, see [RELEASE.md](RELEASE.md#firmware-v060-delivery-through-the-twin). |
| `PROTECT_OPERATOR_MIN` | 5 | Priority on the pager (Patch 75): minutes an operator announcement keeps the display. Messages of a lower rank wait on the pager (app and Home Assistant get them at once) and dispatch delivers them afterwards. |
| `PROTECT_MOD_MIN` | 5 | The same for a moderator's announcement (an operator announcement still goes through at once). |
| `PROTECT_PRIORITY_MIN` | 30 | The same for circle messages and channels the device marked as important (Patch 78). |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | – | notifications for the app (Web Push), see [APP.md](APP.md) |

Messages also have to fit on the round display. The send page blocks text that doesn't fit, and the backend checks again.

**Queue order, gap and putting aside** are set on the moderator page (gear → *Regeln*; putting aside under *Senden* → *Später*), and kept with the circle in the `Circles` table:

- **Reihenfolge** (order): *Fest* (fixed) sends in the order of the list, which the arrows change; new messages go to the end. *Reihum* (taking turns): whoever had a message out longest ago is next, each sender's own messages in order. *Zufall* (chance): the next message is drawn, older ones are more likely, and none waits longer than 12 hours.
- **Abstand** (gap): 15, 30, 45 or 60 minutes between two messages. Until you choose one, `GAP_MINUTES` applies.
- **Vormerken** (put aside for later): only for your own messages from the moderator page, never for what friends write. *Für später vormerken …* under *Nachricht an alle* (message to everyone), or the clock icon at one of your queued messages, takes it out of the queue until a set time or until you release it. Then it goes to the front of the queue and out in the next free slot; gap and quiet hours still apply. The cleanup leaves these messages alone.

**Daily cleanup:** Devices that exist only in IoT Hub and belong to no circle are removed once two runs at least 20 hours apart have found them. Every day at 06:30 (Europe/Berlin) the `cleanup` timer deletes sent and cancelled messages older than `RETENTION_DAYS` (queued and put-aside ones stay), removes an expired newest message from the device twins, deletes used and expired PINs and old throttle counters, and removes pagers that have been offline for more than 60 days, like **Entfernen** on the operator page (they have to be paired again). It logs only counts per table, plus ID and name of removed pagers, never message texts. The pagers learn `RETENTION_DAYS` through their device twin and drop their stored message after the same time without a new one. To run the cleanup right away, call `POST /api/manage/cleanup` with the function key in the `x-functions-key` header.

**Counters for the recap (Patch 129):** before it deletes anything, the cleanup counts how many messages appeared on the finished days, per circle and hour (table `Rings`: `d-<day>`, `y-<year>`, `meta`). Only the number is stored, no text and no sender. Announcements and channels don't count. The first run counts everything still in the history; a missed run is made up for, and if counting fails, the messages stay until the next run. *Circle zurücksetzen* (reset the circle) and deleting a circle take its counters along, *Alle Geräte entfernen* (remove all devices) doesn't.

**Without a pager (app, Home Assistant):** the same PIN from *Pager hinzufügen* works for them when the circle allows it (switch on the circle). `POST /api/claim` with `{ "pin": "…", "type": "app" }` (or `"ha"`) answers with a device ID (`app-…`, `ha-…`) and a token; the token is only stored as a hash. With the header `Authorization: Bearer <deviceId>:<token>` the device uses `POST /api/send` and `POST /api/status` like a send page (same daily limit and queue), `GET /api/device/latest` for the newest message and a running announcement (with `ETag`; `If-None-Match` gets a 304 while nothing changed; messages of circles the device reads along in carry `circle`, and `?after=<at>` adds `items`, the messages sent since, at most 5) and `POST /api/device/leave` to leave. The app is not in IoT Hub and costs none of its messages. Home Assistant from integration 0.5.0 gets its own IoT Hub identity with `POST /api/device/iot` (Patch 80, answer `{ host, deviceId, key }`, field `Devices.iot`), keeps an MQTT connection over WebSockets and fetches `latest` as soon as the desired property `nudge` in its twin changes: on every circle, channel and read-along message, every announcement and after a move. Like the app it gets everything at once (no priority); each nudge costs one IoT Hub message and counts in the IoT estimate like a pager. The operator page marks the devices with a phone or house icon; the app counts as online when it was opened in the last 7 days, linked Home Assistant by IoT Hub, older ones when they called in the last 15 minutes. **Entfernen** takes the token away at once; the daily cleanup removes them after 60 days without a call. Home Assistant: integration [circlecast-ha](https://github.com/Dawinartor/circlecast-ha); up to 0.4.0 it polls `latest` once a minute (almost always a 304), from 0.5.0 only after a nudge and every 30 minutes (every 5 while a secret message is open). From 0.6.0 on it only receives and no longer uses `POST /api/send`.

**Circle colours:** on the operator page a circle gets its colour from a hue slider: 18 hues of equal lightness (OKLCH 0.72, equally readable on the black display), none close to teal (own message) or amber (announcement), each rounded to the display's RGB565, plus white. The list is fixed in `backend/src/web/shared/circle-layout.js` (`CIRCLE_COLORS`), made by `node backend/scripts/circle-colors.mjs`; the backend accepts only these.

**First circle and deleting (Patch 90):** the circle that was there from the start (ID `inner`) is a circle like any other. On an installation from before Patch 90, run *System* → **Umstellung des ersten Circles** once after the deploy (`POST /api/manage/migrate-inner`; without `{ "run": true }` it only counts). It writes the circle into old devices and takes over old queue settings and `APPS_ALLOWED`; after that this app setting can go. **Löschen** works for an empty circle, only the last one always stays. *System* → *Entwickler* deletes a circle with all its devices (`circle-delete-force`; without `confirm` it only counts, otherwise the circle's tag, or its name if it has none): pagers that are online reset themselves, app and Home Assistant lose their token, waiting messages are cancelled, the history expires with `RETENTION_DAYS`.

**Moderators (Patch 118):** others can look after a circle without the function key, each with their own link. On the operator page **Moderator einladen** makes an invitation `https://<your-function-app>/api/mod#einladung-<id>.<secret>` (`POST /api/manage/invite-create` with `{ "name", "circleId" }`), valid once and for 7 days (table `Invites`). Opening it uses nothing up, only accepting does (`POST /api/invite`). Without `circleId` (Patch 119) the person makes a circle of their own: app and Home Assistant are allowed, tutorial and help are on while the add-ons are on at all; the tag and every other add-on are up to you. The person then gets their link `https://<your-function-app>/api/mod#<circleId>.<secret>` (table `Moderators`, only as a hash). `POST /api/manage/mod-link` with `{ "circleId", "modId" }` renews one moderator's link, `mod-remove` takes their access; without `modId` it is about the first moderator, whose link from before Patch 118 still works (`Circles.modTokenHash`). Both tables create themselves, the daily cleanup deletes old invitations. With the link, `POST /api/mod/<action>` and the header `x-circle-token: <circleId>.<secret>` does what the operator page does, for this circle only: `overview`, `cancel`, `send-now`, `broadcast`, `instant`, `queue-settings`, `move`, `park`, `unpark`, `reset-limit`, `remove`, `reset`, `pairing`, `pairing-status`, `circle-save` (daily limit, length, waiting messages, app switch), `guest-revoke`, `writer-revoke` and `countdown` (`{ label, date }`, both empty removes it; the circle's pagers get it as desired property `countdown`). Firmware, cleanup, send links and other circles stay with the operator; pagers of other circles that receive every circle appear in the moderator's overview only as "reads along", without ID. Opening the link shows the moderator page (`GET /api/mod`, see [MODERATOR.md](MODERATOR.md)). **Circle zurücksetzen** keeps a circle's name, tag, colour, welcome text and moderators.

**Channels (Patch 76/77/78/78b):** messages from outside the circle, from an RSS/Atom feed or as text the moderator writes into it. The operator turns them on on the tab **Add-Ons** and allows them per circle there; that is all he does for them. The moderator runs the circle's channels behind the gear under **Kanäle**: create (name, tag, colour, kind), edit, pause, delete, how many come a day (0–10, 3 when created; at most 5 active and 10 channels per circle), write into a text channel. A feed channel has a public https address (no local or private addresses) and optional rules (remove at the start / at the end, only with / never with these words); *Vorschau* shows the newest 5 entries as the pager would. The timer `feeds` reads every active feed every 30 minutes outside the quiet hours (`POST /api/manage/feeds-run` right away): the first fetch only takes note of what is there, after that the newest new entry goes out, only its title, shortened at a word with "…". 3 failures in a row show "Fehler" on the channel; logs never contain titles. Turning one up is refused if the IoT Hub could get more than 8,000 messages a day in the worst case (the estimate is on the operator's Circles tab). A channel message goes only to the circle's own devices that subscribed to the channel (not to devices reading along, not to guests), at most one per circle and dispatch run, during the quiet hours only the newest waits for the morning. Pagers from firmware v0.8.0 show a feed symbol before the tag in the channel's colour and no ring (Patch 79, field `channel` in the message; older firmware shows the channel like another circle), the app the channel the same way, the history "Kanal · <name>". Each device chooses on its send page, in the app or in Home Assistant (*Configure*) under **Kanäle** which channels it subscribes to (none at first) and which are **important** (Patch 78, `POST /api/settings`, field `Devices.channelSubs`). An important channel counts like a circle message on the pager (30 minutes protection); another one is skipped while a circle message or an important channel is protected. The channel card shows the number of subscriptions per channel. Actions (moderator, and operator for the circle): `channel-create`, `channel-update`, `channel-delete`, `channel-set`, `channel-post`, `channel-preview`; table `Channels` (with `circleId`, `perDay`). Channels from before 78b (without a circle) and the old table `ChannelGrants` are deleted by the daily cleanup.

**Circles and devices (Patch 82):** the operator page's tab **Circles** shows each circle folded to one line (name, tag, online, notes only for a pause, pending updates or locked devices); opened its numbers, rules and buttons and below them its devices, each folded again (status, icon, nickname, ID, notes like "+2" for reading along or "Limit"). Opened: circle (move), today, firmware, edit, remove. The browser keeps what is open. The tab "Pager" is gone. Since Patch 91c operator pagers have their own tab **Betreiber-Pager** and are managed there; in their circles only one line points to it.

**Nickname and icon (Patch 81):** in the device list of the operator page (tab Circles) and the moderator page (view Geräte) *Bearbeiten* opens the dialog **Gerät bearbeiten**: nickname (at most 24 characters) and icon (smartphone, laptop, tablet, Home Assistant, pager; default by device type). Operator and moderator share the value (`device-label`, fields `Devices.nickname`/`icon`). It only shows on these two pages (for the moderator also in queue and history, Patch 110), never on the display, the send page or in the app. On the operator page the dialog also holds **Liest außerdem mit** (operator pagers: more circles or "Alle (auch künftige)", saved with `device-update` `listen`).

**Writing into several circles (Patch 91):** pagers and apps may also write into other circles when the operator allows it. Operator page → *Gerät bearbeiten*: per circle **Aus** (off), **Liest mit** (reads along) or **Schreibt mit** (reads and writes; Home Assistant can only read along); **Alle Circles mitlesen** also covers future circles, but only for reading. It is saved with `POST /api/manage/device-update` (`listen`: a list or `"*"`, `write`: a list) in the table `Memberships` (role `listen` or `member`). `POST /api/status` then returns `targets`, and **@** as the first character of a message opens the list of circles on the send page; `POST /api/send` takes `circles: [ids]`. No key is needed. For an operator pager only reading along can be chosen, with its key it writes everywhere. The daily limit, waiting limit and length of each circle apply; without @ a message only goes to the home circle. The moderator sees under Geräte who else writes here (not from which circle) and can take it away (`writer-revoke`): what still waits there is cancelled, the device keeps reading along.

**Operator pager (Patch 88):** a pager paired with the switch **Betreiber-Pager** on (operator page → *Gerät koppeln*; never through a moderator link; such a PIN only works for a pager) may write into several circles with its **operator key**. The operator page makes the key in the dialog *Gerät bearbeiten* (`POST /api/manage/operator-key-create`, answered once with the send link `…/api/compose#<id>.<token>&k=<key>`; only the hash is stored), *Widerrufen* ends it at once. The send page sends it in the header `x-operator-key`. `POST /api/status` then returns `targets` (every active circle with its own daily count and waiting messages), `POST /api/send` takes `circles: [ids]`: one normal member message per circle with a shared `sendId`, all or nothing (daily limit, waiting, length of each circle), unmarked; the home circle only when chosen. A device that is in or reads along in several of the circles gets it once (State `send-<sendId>`, deleted by the cleanup after `RETENTION_DAYS`). Without `circles`, `/api/send` stays as before. Removing the device drops flag and key with it. **Send page (Patch 89):** open the link with `&k=…`; the key stays in the address (Patch 89b, so an iPhone home screen app keeps it; like the send token behind the `#`, it never reaches a server) and is also kept in the browser (settings → *Betreiber-Schlüssel entfernen*). Opening another link while the page is open reloads it. An **@ as the first character** opens the circle choice (single circles, *Alle anderen* without home, *Alle* with home), shown as chips above the text field, the button then reads e.g. "An 2 Circles senden". Waiting copies are listed per message with the place in each circle; *Zurückziehen* (`POST /api/withdraw` with `sendId`) takes back every copy still waiting. If the key no longer works, the page forgets it and sends to the home circle only again.

**Pictures (Patch 93):** with the add-on **Bilder** the send page and the app get a button with a camera. The browser crops the photo to the round display (move, zoom) and only sends a JPEG of 240 × 240 pixels, at most 30 KB and without metadata; the original never leaves the phone. `POST /api/send` takes `image` (base64) instead of `text`. A picture is a normal message: queue, gap, quiet hours, daily limit and protection times apply as for text, also for several circles, where the add-on has to be on. Guests and Home Assistant send no pictures. The JPEG is in the table `Images` and is deleted with its message. Pagers, app and Home Assistant only get a reference and fetch the picture with `GET /api/device/image?id=`, only for devices of the circle or reading along in it, and only once it went out. Pagers show pictures **from firmware v0.9.0 on** (no mark for own ones; pictures of other circles with the thin ring in their colour), older ones the text “Neues Bild. Dein Pager braucht ein Update.” The tab *Add-Ons* shows per circle how many pagers still need the update. The moderator sees waiting and sent pictures as a round thumbnail, a tap opens it big.

**Circles as a tag (Patch 109):** all over the operator page a circle is a tag made of its name and colour (`web/shared/circle-tag.js`), grey without a colour.

**Add-ons (Patch 86):** the operator page's tab **Add-Ons** shows one tile per add-on with its icon, a switch for every circle and the circles it is on in. A click on the tile opens a window with a short explanation and one switch per circle (Patch 102); an add-on works in a circle only if both are on. Add-ons are **channels**, **guest links** and **pictures** (Patch 93, off at first). Off only rests them: channels, subscriptions, feed state and guest links stay and work again once turned back on. Channels off: no feed fetches (not even with `feeds-run`), nothing is sent, channels and subscriptions disappear from the moderator page, send page, app and Home Assistant. Guest links off: `guest-create` answers 403, an existing link answers 403 "Gäste-Links sind gerade ausgeschaltet.", the moderator page hides the guest links; what already waits is still delivered. Without a setting both are on (State row `addons`); circles from before Patch 86 keep their guest links, new circles start without. API: `POST /api/manage/addon-set` `{ "addon": "channels" | "guests", "on": true | false }`, per circle `circle-update` with `channelsAllowed` or `guestsAllowed`.

**The look (Patch 95, everywhere since 117):** app and send page have a bar at the bottom with *Pager* and *Senden* (send), everything else is behind the gear under *Mehr* (`web/shared/shell.js`, `composer.js`, `orbits.js`). There is no older look any more, the add-on `ui` is gone. Guests see the same page with *Senden* only.

**Tutorial (Patch 95):** an add-on, off at first (`tips`, per circle `tipsAllowed`): the tips "Neu in CircleCast"; you release them in the add-on's window (Patch 107). They are in two lists there, **Sender-Tipps** (app and send page) and **Moderator-Tipps** (moderator page, Patch 113), drafts in the open, released tips of each list behind one line that unfolds (Patch 108). The home circle of the device counts. The moderator page has tips too (Patch 112); the circle keeps which were seen (`Circles.modTipsSeen`), a new moderator link shows them again. Opened with "Moderieren" you also see drafts. *Senden* (Patch 104): the round display shows live what is being made, below it is one bar with camera, text field and send button; the switch *Text / Bild* is gone, the circles are on a button at the top. *Pager* (Patch 105): what waits circles around the display, one orbit per circle in its colour; the number is the place in the queue, never a time. If the circle draws by chance it says "?". Below it one line per circle with the place or what is left today; a tap opens the text and *Zurückziehen* (`POST /api/withdraw` with `id` and `circleId` takes back only this one message).

**Size of a circle (Patch 126):** at most 12 devices that may write in it; pager, app and Home Assistant count alike, so do devices of other circles with "Lesen, schreiben". Who only reads along and guest links don't count. In a full circle pairing, joining and moving are refused; who is in it already stays (`backend/src/lib/circle-size.js`).

**Vault (Patch 133):** the add-on **Tresor** brings secret messages. Everybody gets them, but as noise, until enough people have plugged their cable into the right socket; the game is played on the phone. There are as many cables and sockets as devices that may write in the circle (pager and app, 2 to 8). An operator pager only plays in other circles when it sends the message itself and then counts among the 8 (Patch 144); who only reads along sees it without a cable. Two thirds of the cables open the message for all. The first half of the players has half as many fuses as there are cables, everybody after that one. Once the cables left are not enough, or 24 hours after it appeared, the text is gone for good. Text, order and solutions stay on the server in the table `Vaults` (`lib/vault.js`); `Messages` only says “Geheime Nachricht” until the end, which is also what the moderator sees. Sending: `POST /api/send` with `secret: { theme, variation, order }`; playing: `POST /api/vault`, `/api/vault/plug`. How many a device may send a day (1 to 10, 2 at first) is up to the operator, per circle in the window of the add-on; it counts beside the normal daily limit. Every plugged cable goes to all pagers that still show the message: at worst devices × limit × pagers × (devices + 1) IoT messages a day. The backend refuses what would bring this above 8,000. The riddles are packs in `backend/src/riddles/` (one theme and one language per file, German only so far). Pagers from firmware v0.10.1 on show a line per cable on the edge (Patch 140): short while it is missing, full once it is in, short and grey when it burnt out; letters take the colour of their cable. v0.10.0 shows dots instead of lines, older ones the noise and in the end the text.

**Recap (Patch 130, "Jahresringe" until 143):** the add-on **Rückblick** shows how many messages appeared in a circle, on the phone behind the gear (app and send page). Turn it on in the tab **Add-Ons** and allow it per circle. Counting has been going on in every circle since Patch 129, so there is something to see right away. `GET /api/device/rings?span=week|month|year|total` (signed in like `/api/device/latest`) returns all circles the device is in, added up (Patch 142: its home and the ones it reads along or writes in; private circles it may not hear are left out), and only counts; the add-on counts for the home circle. A message sent into several circles counts in each of them; the places of the strokes are worked out on the server. A ring holds at most 240 strokes, above that one stroke stands for several messages and the page says so. **On the pager (Patch 131, firmware v0.11.0):** everyone turns it on for their own pager on the send page, behind the gear under *Recap* → *On the pager*, each period by itself and all off at first: every week on Sunday, on the last day of the month, on 31 December, and everything since the beginning once a year on the day the counting began. They run for 90 seconds until the quiet hours begin; with several on one day only the longest period. Instead of the quiet hours each period can have a day and time of its own (Patch 132, in steps of 15 minutes, outside the quiet hours), and there are two styles, *Rings* and *Wave*, for pager and phone; in the app only the style. The choice is stored in `Devices.rings` (`POST /api/rings`), the pager gets rules in the twin (`rings`, one twin update per change) and loads the picture itself over HTTPS 2 to 5 minutes before (`GET /api/device/rings?for=pager`), so the display costs no IoT Hub messages. An announcement ends them, messages wait until they are over, and without Wi-Fi or on an error nothing is shown.

**Several circles (Patch 115):** an add-on (*Mehrere Circles*, `join`, per circle `joinAllowed`), off at first. The switch counts for the circle someone joins. The moderator makes a PIN under *Gerät hinzufügen* → *Beitreten* with a right (*Lesen, schreiben* = read and write, *Nur lesen* = only read), a pager or app of another circle redeems it (`POST /api/device/join` with `{ "pin" }` to look, with `"confirm": true` to join). The home circle stays, the new one is a row in `Memberships`. At most 5 more circles per device; it is also refused when more than 8,000 IoT Hub messages a day would become possible. Wrong PINs count against the same lock as pairing. The moderator can change the right or remove the device from the own circle (`POST /api/mod/member-set`, `member-remove`), the device leaves with `POST /api/device/leave-circle`. Off: nobody new, whoever is in stays. App and send page show *Circle beitreten* in every circle once the add-on is on at all, because whoever joins comes from outside (Patch 116, `web/shared/circles.js`). *Gerät bearbeiten* on the operator page still works for every circle, without this limit.

**Private circle (Patch 120):** the moderator turns it on behind the gear (`circle-save` with `private`, `Circles.private`), the operator only sees it (label *Privat*). Operator pagers and everything the operator only lets read along (also *Alle Circles mitlesen*) then get nothing from the circle any more; operator pagers no longer have it in their @ choice and can't move in, be paired or join. Existing rights only rest and work again once it is off. An operator pager whose home the circle already is stays a normal device in it. It is a promise of the interface, no encryption: through *Moderieren* and the tables the operator can still get at the messages.

**Help (Patch 96):** an add-on (`help`, per circle `helpAllowed`), off at first. App and send page show *Fragen und Antworten* (questions and answers) and *Deine Anfragen* (your requests). You run both on the operator page, tab **Hilfe**: answer requests, close them without an answer, open them again, a note only for you, take an answer over as a question. Every step stays in the **history** of the request, also an answer that was replaced. Requests go to the operator only, not to the circle or its moderator. Topics are pager, app, messages, other and, in violet, **Verbesserungsvorschlag** (an idea, `idea`, Patch 103). They carry device ID, nickname, circle, firmware, online state and kind of phone. At most 3 open and 5 a day per device, 500 characters. Solved requests stay until you delete them; the daily cleanup leaves them alone. Everything is in the table `Support` (created on first use), nothing goes over the IoT Hub, texts are never logged. API: `POST /api/help`, `POST /api/manage/help-*` and `faq-*` (list in `functions/manage.js`). Save the workspace function `CircleCastRequests` again (`monitoring/`) so the new names show up. On top of the tab is a dashboard (Patch 97): open requests as dots on the ring, the ones solved in the last 30 days, the typical time to an answer, the last 8 weeks and the topics. Solved requests can be searched.

**Welcome text and guest links (Patch 73):** `circle-update` with `welcomeText` sets a circle's welcome text (checked like a message, empty = none). A newly paired pager gets it as its stored message in the twin, the app and Home Assistant from `GET /api/device/latest` until the circle has a newer message. A device the operator moves to another circle gets that circle's welcome text the same way, once per circle (pagers only through the twin), otherwise the new circle's newest message; if it has none, a pager from firmware v0.8.0 shows the logo (`lastMessage` `{ id, clear: true }`, Patch 79); it is not stored in Messages and doesn't count against any limit. `POST /api/manage/guest-create` with `{ "circleId", "label", "days": 1-3 }` answers once with a send link `https://<your-function-app>/api/compose#guest-<id>.<token>` (only a hash is stored). A guest sends like a pager's send page, with the circle's daily limit per link; guests never receive. An expired or revoked link answers 401 "Dieser Link ist abgelaufen."; the daily cleanup deletes expired links, their waiting messages stay. Wrong PINs and wrong moderator links are counted per address: 10 a minute, then that address waits a minute (100 a minute from all addresses together stop everyone). Only a short hash of the address is kept.

The time zone is fixed to Europe/Berlin in `backend/src/lib/rules.js` (`TZ`, and `POSIX_TZ` for the pagers' standby clock) and in the web pages. Change it there if your circle lives elsewhere.

## 9. Troubleshooting

Errors on the pager show a code such as **Fehler E31**. All codes, with cause and fix, are in [ERRORS.md](ERRORS.md).

| Symptom | Cause and fix |
|---|---|
| Pager stays at **WLAN verbinden …** (connecting to Wi-Fi) | 2.4 GHz networks only. Many SuperMini boards need reduced transmit power, which the firmware already sets. Move closer to the router. |
| **E20 PIN abgelehnt** (PIN refused) | Expired (15 minutes), already used, or mistyped. Create a new one. |
| **E30 IoT Hub lehnt Zugang ab** (IoT Hub refuses access) | The device was deleted or disabled in IoT Hub. Pair again. |
| Operator or moderator page shows *Status unbekannt* (state unknown) | The managed identity lacks *IoT Hub Data Contributor*, or the role is still propagating (up to 10 minutes). |
| `func … publish` fails with "deployment ID couldn't be found" | The Function App is stopped. Start it first: `az functionapp start -g <rg> -n func-circlecast`. |
| No logs in the terminal | `func azure functionapp logstream` doesn't support Flex Consumption. Use *Application Insights → Logs*, for example `traces \| where timestamp > ago(15m) \| order by timestamp desc`. |
| ESP32 disappears from USB as soon as the display is connected | GND and VCC of the display are reversed. Unplug and check them against the board labels. |
| Display lit but no picture | The data lines are wired by position instead of by label. See *Troubleshooting the wiring* in [PINOUT.md](../firmware/docs/PINOUT.md). |
| A faint ghost of an old message on the display | Image retention of the LCD panel after showing the same picture for hours. It fades over time. |

## Translating the interface

All texts that people see are German. To translate them, these are the places:

| Where | What |
|---|---|
| `firmware/src/main.cpp`, `display.cpp`, `portal.cpp`, `claim.cpp`, `errors.h` | texts on the pager display and the setup portal |
| `backend/src/functions/page.js` | send page |
| `backend/src/web/operator.html` | operator page |
| `backend/src/web/circle.html` | moderator page (also opened by the operator: *Moderieren*) |
| `backend/src/functions/*.js`, `backend/src/lib/rules.js` | error messages the pages display |
| `backend/src/web/shared/circle-layout.js` | text of the display preview ("message too long") |

The display fonts contain ASCII, Latin-1 and common punctuation. For other scripts, regenerate them with `firmware/tools/make_vlw.py` after extending its `CHARSET`. The display layout exists twice, in the firmware and in `circle-layout.js` for the preview: if you change fonts or layout, change both.

## Glossary of on-screen texts

**Pager display**

| German | English |
|---|---|
| Einrichtung / QR scannen | Setup / scan the QR code |
| WLAN … Passwort … dann 192.168.4.1 | Wi-Fi … password … then 192.168.4.1 |
| Suche WLAN-Netze … | Scanning for Wi-Fi networks … |
| Gespeichert / Neustart … | Saved / restarting … |
| WLAN verbinden … | Connecting to Wi-Fi … |
| Uhrzeit holen … | Getting the time … |
| PIN einlösen … | Redeeming PIN … |
| Willkommen | Welcome |
| Setup startet … | Starting setup … |
| BOOT 8 s halten = Setup | Hold BOOT for 8 s = setup |
| Pager zurücksetzen / Zurückgesetzt | Reset pager (factory reset) / reset done |
| BOOT = abbrechen / Abgebrochen, Neustart … | BOOT = cancel / cancelled, restarting … |
| Fehler E… | Error E…, see [ERRORS.md](ERRORS.md) for every code |
| Verbindung fehlgeschlagen / Server nicht erreichbar | Connection failed / server not reachable |
| Nochmal in 30 s / Nochmal in 5 s / Versuche weiter | Retrying in 30 s / in 5 s / keeps trying |
| Bleibt gekoppelt | Stays paired (existing access kept) |
| Alte Version aktiv | The old version keeps running |
| Senden / mit Handy scannen | Send / scan with your phone |
| Gesendet / In der Warteschlange | Sent / queued |
| Durchsage | Announcement |
| Nachricht zu lang | Message too long (E50) |

**Web pages**

| German | English |
|---|---|
| Übersicht · Circles · Pager · Firmware · System | operator page: overview · circles · devices · firmware · system |
| Circle · Senden · Geräte | moderator page: display and queue · send to everyone · devices; the rest behind the gear |
| Zu tun | To do (things that need the admin) |
| Warteschlange · Verlauf · Nachricht an alle | Queue · history · message to everyone |
| Regeln des Circles · Abmelden | Rules of the circle · sign out |
| Reihenfolge: Fest / Reihum / Zufall · Abstand | Order: fixed / taking turns / chance · gap |
| Vormerken · Vorgemerkt · Freigeben · Jetzt senden | Put aside for later · put aside · release · send now |
| Update verteilen / Update ausstehend / Update fehlgeschlagen / Eigene Firmware | Distribute update / update pending / update failed / custom firmware |
| Jetzt senden / Vorgezogen | Send now / sent early |
| Admin (badge) | message sent by the admin through the queue |
| gesperrt | disabled (in IoT Hub) |
| Pager hinzufügen · Neuen Pager koppeln · PIN erzeugen | Add pager · pair a new pager · create PIN |
| Neue PIN · Pager gekoppelt · Noch einen | New PIN · pager paired · another one |
| Entfernen | Remove (from the circle) |
| Gefahrenzone · Alle Pager entfernen · Circle zurücksetzen | Danger zone · remove all pagers · reset circle |
| Aus dem Circle entfernt (display) | Removed from the circle |
| Limit zurücksetzen / Tageslimit erreicht | Reset limit / daily limit reached |
| heute x von y Nachrichten gesendet | x of y messages sent today |
| Sofort anzeigen (3 Min.) | Show now (3 min) |
| In die Warteschlange | Add to queue |
| Löschen | Delete |
| Nachtruhe | Quiet hours |
| Nachricht an deinen Circle / Heute noch x Nachrichten | Message to your circle / x messages left today |
| Deine Nachricht wartet | Your message is waiting |
| Platz anzeigen / Auf Platz x | Show place / in place x |
| So sehen es die anderen | This is how the others see it |
| Senden · Einstellungen | Send · Settings |
| Helligkeit einstellen / Helligkeit | Set brightness / brightness |
| Anzeige in der Nachtruhe · Pager Hintergrund: Logo / Uhrzeit / Datum · Uhrzeit Format · Datum Format | Display during quiet hours · pager background: logo / time / date · time format · date format |
| Vorschau am Pager · Dein Pager ist gerade offline. | Preview on the pager · your pager is offline right now. |
| Geräteinfo · Im Circle seit · Geräte-ID | Device info · in the circle since · device ID |
