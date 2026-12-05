# Error codes on the pager

**English** · [Deutsch](ERRORS.de.md)

Every error on the pager display looks the same: **Fehler E31** (*error E31*) in red at the top, the message in the middle, sometimes with a detail line, and in grey at the bottom what happens next or what to do. The serial monitor logs the same as `Error E31: …`, including details that don't fit on the display.

The codes are defined in `firmware/src/errors.h`. First digit: **1** Wi-Fi and time, **2** pairing, **3** IoT Hub, **4** update, **5** display.

| Code | Display | Meaning | What to do |
|---|---|---|---|
| **E10** | WLAN nicht erreichbar · *network name* | The saved Wi-Fi doesn't answer. Shown after 30 s, the pager keeps trying every minute. | Check the router and the distance (2.4 GHz only). New network or password: hold BOOT for 8 s = setup. |
| **E11** | Keine Uhrzeit | No time from the internet after 30 s (NTP, UDP port 123). Without the correct time there is no IoT Hub login. The pager keeps trying. | Usually guest or company networks that block NTP. Use another network. |
| **E20** | PIN abgelehnt · *reason from the server* | The pairing PIN was refused: expired (15 minutes), already used or mistyped. From v0.6.0 also *Fremder IoT Hub* (foreign IoT Hub): the backend returned credentials for another IoT Hub than `IOT_HUB_HOST` in `claim.h`. | Create a new PIN on the operator page, hold BOOT for 8 s and enter it. |
| **E21** | PIN abgelehnt · *reason* · Bleibt gekoppelt | Like E20, but the pager was already paired. It keeps its existing access and carries on after 4 s. | Nothing, or try again with a new PIN. |
| **E22** | Kopplung nicht möglich · *reason* | The backend can't be reached or answers with an error, e.g. too many attempts. | Waits 30 s and tries again. If it lasts: is the Function App running (budget stop)? Is `DEVICE_BASE` in `claim.h` right? |
| **E23** | Keine Zugangsdaten | Wi-Fi is set up, but there is neither a PIN nor IoT Hub access. | Hold BOOT for 8 s, enter a new PIN. |
| **E30** | IoT Hub lehnt Zugang ab | IoT Hub refuses the login: the pager was removed from the circle or disabled. | Pair again: setup → *Pager zurücksetzen* (reset pager), then a new PIN. Online pagers with firmware v0.4.5 or newer reset themselves when removed and don't get here. |
| **E31** | IoT Hub nicht erreichbar · MQTT *n* | No connection to IoT Hub. *n* is the PubSubClient state: -4 timeout, -2 connection failed, 1–3 protocol or server problems. | Tries again every 5 s. If it lasts: Internet working? IoT Hub in the portal OK? After an update the pager falls back to the old version after 10 minutes. |
| **E40** | Update fehlgeschlagen · *reason* | A firmware update over the air didn't work, e.g. download aborted, checksum or signature wrong. The old version keeps running. | Reason on the operator page under *Wartung*. Network problems are retried after an hour, a bad signature or checksum never. See [OTA](OTA.md). |
| **E50** | Nachricht zu lang · *n* Bytes | A message doesn't fit on the display. The send page and the backend normally prevent this. | Only possible with plain-text test messages, e.g. sent from the Azure portal. |

Not errors, but status texts in grey while something is in progress: *WLAN verbinden …* (connecting to Wi-Fi), *Uhrzeit holen …* (getting the time), *PIN einlösen …* (redeeming PIN), *Update … %*.

## Adding a new error

1. Add it to `firmware/src/errors.h`, with the next free code in its area. Hint at most 18 characters, so it fits the round display.
2. Show it with `showError(Err::…, detail)`.
3. Add a row to this table and to [ERRORS.de.md](ERRORS.de.md).
