# CircleCast app (without a pager)

**English** · [Deutsch](APP.de.md)

The app is a virtual pager for people in the circle who have no hardware. It behaves like the pager, not like a messenger: it shows only the newest message, sends through the same queue with the same daily limit, and notifies on new messages. No history, no replies, no read receipts.

It is a web app (PWA) served by the Function App itself at `/api/app/start`: same address as the API, so no CORS and nothing else to host. Installed on the home screen it opens like an app.

## Set up once

1. **Allow apps** for the circle: operator page → *Circles* → *Bearbeiten* → *App und Home Assistant erlauben*, or the switch on the moderator page. Without it nobody can join with the app.
2. **Notifications (optional, recommended):** create a key pair once, on any computer with Node:
   ```bash
   npx web-push generate-vapid-keys
   ```
   and add three app settings: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (the two keys) and `VAPID_SUBJECT` (`mailto:` plus your e-mail address; push services use it to reach you if something goes wrong). Keep the private key secret. A new key pair means everyone has to allow notifications again.

Without the VAPID settings the app still works: it shows the newest message whenever it is opened.

## Join

1. On the operator page (tab *Pager*, choose the circle) or the moderator page (*Geräte*): **PIN erzeugen**. The circle must allow app and Home Assistant (switch on the circle).
2. Open the link on the phone:
   - **iPhone:** in Safari tap *Share* → *Add to Home Screen*, then open CircleCast from the home screen. Notifications on the iPhone only work in the app on the home screen (iOS 16.4 or newer), and the access is stored there.
   - **Android:** Chrome offers to install it; joining works in the browser too.
3. Enter the PIN, then **Mitteilungen erlauben** (allow notifications).

The operator and moderator pages list the app with a phone icon and its device ID (`app-…`). It counts as online when it was opened in the last 7 days. **Entfernen** ends its access at once; the app then shows *Nicht mehr im Circle*. The daily cleanup removes an app after 60 days without being opened.

## Using it

- **Start:** the round display with the newest message, an announcement (amber ring) or the logo. The newest message stays until the next one, like on the pager. During the quiet hours it shows the standby (logo, time, date, the circle's countdown; chosen in the app's settings, kept on the phone).
- **Nachricht senden:** like the send page: emojis, counter, live preview with the teal dot. The message goes into the circle's queue. If the operator has allowed **pictures** for your circle, *Bild* on top lets you crop a photo to the round display instead.
- **Settings:** notifications, standby choice, device info, **Circle verlassen** (leave).

Notifications replace each other (only the newest, like the pager). During the quiet hours the queue doesn't deliver, so there are no notifications either; announcements from the admin still come.

**New in CircleCast:** when there is a new function, the app shows at most three short steps with *Ausprobieren* (try it) when it opens. Meanwhile a bar at the bottom leads back to the next tip. Every tip comes once per device, and only once the function is on in the circle. To see them again: *Einstellungen* → *Tipps nochmal ansehen*. The pager's send page does the same.

**How it works:** *Pager* and *Senden* at the bottom, everything else behind the gear. What you sent circles around the display until it is its turn. A tap on a circle in the list opens *Senden* with that circle. Without a connection the app says that it shows the last state. Notifications can be switched off again in the settings.

**Vault (Patch 134):** once the operator allows the vault in your circle, *Send* has a lock on the edge of the display. Closed means that everybody gets the message as scrambled letters. *Change* opens *Cables and riddles*: plug the order yourself or have it drawn, and choose one of four riddle themes with 12 variations each (tap a theme again for the next one). The round button in the middle of the bar opens a ring with the **vault**: the secret messages of the last 24 hours. Everybody solves their riddle, drags their cable into the socket with that number and presses *Power on*. The number at the button says how many messages still wait for your cable. The pager's send page has all of it too.

**Growth rings (Patch 130):** once the operator allows them in your circle, the tab *Pager* has the button *Growth rings* above the display. Every message that appeared in one of your circles is a stroke (Patch 142, all circles together); week, month, year and all are rings. The slider below picks one ring, its amber dot is the strongest one. On the first day of a week, month or year you see the one that just ended. Only the time a message appeared is counted, never its text or who wrote it; announcements and channels don't count. Behind the gear under *Growth rings* you choose between *Rings* and *Wave* (Patch 132).

**Several circles (add-on, Patch 115/116):** gear → *Circle beitreten* (join), enter the PIN from the other circle's moderator, check the name, *Beitreten*. Your own circle stays. *Deine Circles* (your circles) shows every circle the device is in and whether it may write there; you can leave any but the home circle there. At most 6 circles per device. The pager's send page does the same. *Circle verlassen* in the app, however, takes the device out completely, out of every circle.

**Preview of the quiet hours (Patch 98):** the eye at *Anzeige in der Nachtruhe* shows the standby on the app's round display for 15 seconds and then goes back. On the send page the preview runs there and on the pager at the same time; with the pager offline only on the phone.

**Language:** German, English and Turkish. The phone's language counts automatically, and English if it is none of the three; change it under gear → *Language*. Before joining and for guests the choice is right on the page. The same goes for the pager's send page. Messages, names and the answers in the help are not translated, and the pager itself stays German. The pager only knows basic Latin letters (A–Z and for example ä, ö, ü, ß, ç, é). With others, such as ş, ğ, ı or Cyrillic ones, a hint appears while typing and the message can't be sent like that.

## Under the hood

Joining redeems the PIN with `POST /api/claim` (`type: "app"`); the app keeps device ID and token on the phone and sends them as `Authorization: Bearer <deviceId>:<token>`. It uses `/api/status`, `/api/send`, `/api/device/latest` and `/api/device/push` (see [SETUP](SETUP.md), "Without a pager"). If the operator lets the app read along in other circles, their messages show that circle's tag and colour like on a pager, and the notification says "CircleCast · <tag>"; the device info lists them. Delivery is Web Push from the backend (`backend/src/lib/push.js`), not IoT Hub, so apps cost none of its 8,000 messages a day. Files: `backend/src/web/app/` (page, script, service worker, manifest), served by `backend/src/functions/app.js`.
- **Translations:** `web/shared/i18n.js` picks the language, `lang.js` has one row per text (German, English, Turkish). The code has the German text: `T('Heute noch {0} Nachrichten', n)`. The backend always answers in German, the page translates the answer. A missing row fails `test/i18n.test.js`.
