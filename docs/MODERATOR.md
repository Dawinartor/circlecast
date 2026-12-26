# Moderating CircleCast

[Deutsch](MODERATOR.de.md)

With a **moderator link** you look after one circle without access to Azure: add and remove pagers, messages to everyone, the queue and the circle's rules. The operator gives you the link.

## Opening it

1. Tap the link. It looks like `https://…/api/mod#…`
2. The page keeps the link in this browser and takes it out of the address bar. From then on `https://…/api/mod` is enough.

**On the home screen:** Android (Chrome): ⋮ → *Add to Home screen*; the icon then opens the page directly. iPhone (Safari): Share → *Add to Home Screen*. The first time it is opened from the home screen, the page asks for the link once, because the iPhone gives home screen apps their own storage: paste the link and tap *Öffnen*.

The link works like a password for the circle: don't pass it on, don't show it in screenshots. When the operator creates a new link, the old one stops working at once, and the page asks for the new one.

## What you can do

| Tab | Content |
|---|---|
| **Übersicht** (overview) | Whether CircleCast runs, how many devices are online, what is waiting, what came last, order, gap, rules. "Zu tun" lists what needs attention. |
| **Pager** | Every device of the circle (pager, app with a phone icon, Home Assistant with a house icon): reset the daily limit, remove. **Pager hinzufügen** creates a PIN (valid for 15 minutes). "Liest mit: n Geräte aus anderen Circles" (n devices of other circles read along) counts devices the operator lets read along in your circle; they get your messages with your tag but don't send into your circle. Only the operator can change that. |
| **Nachrichten** (messages) | A message to everyone (queued, put aside for later, or shown right away for 3 minutes), the queue with order and gap (gear), messages put aside, and the history. While a pager is within the protection time of an announcement (5 minutes), it shows a new message only afterwards; the history then says e.g. "an 3/5 Pager (2 warten wegen einer Durchsage bis 13:05)" (2 wait for an announcement until 13:05). Pictures show as a round thumbnail in queue and history, a tap opens them big; a waiting picture is deleted like a message. |
| **Circle** | Change the daily limit, waiting messages per pager and the maximum length. The switch **Beitreten ohne Pager erlauben** (allow joining without a pager) makes the PIN work for the CircleCast app and Home Assistant too. **Kanäle** (channels): if the operator granted your circle channels, you set per channel how many messages a day come (0 = off, up to the grant, at most 5 channels at once). Only your own devices get channel messages. **Countdown**: a label (at most 12 characters) and a date, e.g. "Silvester" and 31 December; every pager of your circle can show it during the quiet hours (on its send page under *Pager Hintergrund*, from firmware v0.7.0), the app too. After the date it hides by itself. In the **Gefahrenzone** (danger zone): remove every device or reset the circle (only this circle; its name, welcome text and moderator link stay). **Gäste-Links** (guest links): send links for guests without a device, created by the operator (valid for at most 3 days, the circle's daily limit per link). You see name, expiry and today's messages and can **revoke** a link at once. Messages from guests carry the badge "Gast" in queue and history. |

Channels, guest links and pictures are add-ons: they only show when the operator has turned them on for your circle.

What stays with the operator: firmware updates, quiet hours and retention (for every circle), the circle's name, tag, colour and welcome text, creating guest links, other circles. If the operator pauses the circle, the page says "Dieser Circle ist pausiert" until it runs again.

## For the operator

Creating a link (with `curl` until the operator page exists, function key in the header):

```bash
curl -s -X POST -H "x-functions-key: <KEY>" -H "Content-Type: application/json" \
  -d '{"circleId":"<circle>"}' https://<function-app>/api/manage/mod-link
```

The answer carries the link exactly once; only a hash is stored. The same call again makes the old link stop working. Technical details: [SETUP.md](SETUP.md), "Moderator link".
