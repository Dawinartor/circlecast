# Moderating CircleCast

[Deutsch](MODERATOR.de.md)

With a **moderator link** you look after one circle without access to Azure: add and remove pagers, messages to everyone, the queue and the circle's rules. The operator gives you the link.

## Opening it

**Invited:** tap the invitation and accept it. Depending on the invitation you help moderate an existing circle or make your own, with a name and a colour. It is valid for 7 days and works once. The page then shows your own moderator link: copy it and keep it, it gets you back in on another device too. A circle can have several moderators, each with their own link.

**With your link:**

1. Tap the link. It looks like `https://…/api/mod#…`
2. The page keeps the link in this browser and takes it out of the address bar. From then on `https://…/api/mod` is enough.

**On the home screen:** Android (Chrome): ⋮ → *Add to Home screen*; the icon then opens the page directly. iPhone (Safari): Share → *Add to Home Screen*. The first time it is opened from the home screen, the page asks for the link once, because the iPhone gives home screen apps their own storage: paste the link and tap *Öffnen*.

The link works like a password for the circle: don't pass it on, don't show it in screenshots. When the operator creates a new link, the old one stops working at once, and the page asks for the new one.

## What you can do

At the bottom is a bar with three views, everything else is behind the gear at the top right.

| View | What it has |
|---|---|
| **Circle** | The round display shows what the pagers show right now. The waiting messages circle around it, the number is their place; below it is the same queue as a list with name and time. **⋯** moves a message forward or back (with the order "Fest"), shows it right away or deletes it; your own can be put aside for later. On top stands what needs attention, e.g. a reached daily limit with **Freigeben** (allow more today). |
| **Senden** (send) | A message to everyone: **Einreihen** (into the queue), **Sofort** (right away for 3 minutes as an announcement, also in the quiet hours) or **Später** (from a point in time, or until you release it). The display shows how it will look while you type. |
| **Geräte** (devices) | Every device of the circle (pager, app with a phone icon, Home Assistant with a house icon): change name and icon, reset the daily limit, remove. For a new device you create a PIN here (valid for 15 minutes). **Aus anderen Circles** (from other circles) lists devices that are in your circle too: **⋯** sets whether one may read and write or only read, or removes it from your circle. In its own circle it goes on as before. Devices the operator only lets read along are a number below it. |
| **Gear** | Everything rarely needed: rules, messages put aside, history, countdown, channels, guest links, app and Home Assistant, danger zone, sign out. |

**Inviting someone from another circle** (add-on *Mehrere Circles*): **Geräte** → **Gerät hinzufügen** → **Beitreten** (join), choose **Lesen, schreiben** (read and write) or **Nur lesen** (only read) and pass the PIN on. It is redeemed with a device that is in a circle already: in the app or on the send page under gear → *Circle beitreten*. A PIN is only good for what is selected right now, either a new device or joining. A device can be in at most 6 circles. Home Assistant can't join.

**Behind the gear:**

- **Regeln** (rules): order (Fest = as listed, Reihum = taking turns, Zufall = by chance) and gap of the queue, and per device the daily limit, waiting messages and length.
- **Verlauf** (history): who wrote what and when, and how many devices got it. While a pager is within the protection time of an announcement (5 minutes), it shows a new message only afterwards; then it says e.g. "an 3 von 5 Geräten (2 warten wegen einer Durchsage bis 13:05)" (2 wait for an announcement until 13:05). Pictures show as a round thumbnail, a tap opens them big.
- **Countdown:** a label (at most 12 characters) and a date, e.g. "Silvester" and 31 December; every pager of your circle can show it during the quiet hours (on its send page under *Pager Hintergrund*, from firmware v0.7.0), the app too. After the date it hides by itself.
- **Kanäle** (channels): messages from feeds or texts for everyone who subscribes; you set how many come a day (0 = off, at most 5 channels at once). They only go to your own devices.
- **Gäste-Links** (guest links): send links for guests without a device, created by the operator (valid for at most 3 days, the circle's daily limit per link). You can **revoke** a link at once. Messages from guests carry the badge "Gast".
- **App und Home Assistant:** turned on, the PIN works for the CircleCast app and Home Assistant too. Whoever is in already stays when you turn it off again.
- **Privater Circle** (private circle): the operator's pagers no longer read along and can't write into it. From other circles only devices you see by name under *Geräte* still hear it. Only you can turn it on and off. Announcements to every circle still arrive, and on their own page the operator can still see messages.
- **Language:** German, English or Turkish, for this browser. Without a choice the browser's language counts (anything but German and Turkish becomes English); on the invitation and when opening the link the choice is at the bottom. Messages and names are not translated. In the danger zone you type the word shown in your language to confirm.
- **Gefahrenzone** (danger zone): remove every device or reset the circle (only this circle; its name, welcome text and moderator link stay).

The first time you open the page, short tips show where things are; gear → *Tipps nochmal ansehen* shows them again.

Channels, guest links, pictures, *Mehrere Circles* (several circles) and the tips (*Tutorial*) are add-ons: they only show when the operator has turned them on for your circle.

What stays with the operator: firmware updates, quiet hours and retention (for every circle), the circle's name, tag, colour and welcome text, creating guest links, other circles. If the operator pauses the circle, the page says "Dieser Circle ist pausiert" until it runs again.

## For the operator

Operator page → *Circles* → open a circle → **Moderatoren** → **Moderator einladen** (invite): enter a name (only you see it) and send the link. The button on top next to *Circle anlegen* invites someone who makes **a circle of their own** with it. Open invitations are on top and can be taken back. Each moderator shows when they were last there; **Neuer Link** (new link) helps someone who lost theirs, **Entfernen** (remove) takes the access of that one only. The page shows a link exactly once, only a hash is stored. Technical details: [SETUP.md](SETUP.md), "Moderators".
