# Release checklist

**English** · [Deutsch](RELEASE.de.md)

How a change gets onto the pagers of your circle, step by step. The background, the one-time setup of the signing key and how the fallback works are in [OTA.md](OTA.md). Run all commands from the root of the repo.

## 1. Check the change

```bash
git status                          # clean, nothing left over
(cd backend && npm test)            # backend tests green?
pio run -d firmware -e c3           # does it build?
```

Only the backend changed? Then deploy it (step 3) and you're done: no tag, no release.

## 2. Build the release

```bash
git tag v0.3.4                      # next free version
python3 firmware/tools/release.py
```

`release.py` builds an official firmware, signs it and puts it into `backend/firmware/`. Next to it goes a full image (`…-full.bin`: bootloader, partition table and app) for new pagers, which the project page offers. It refuses a working tree with uncommitted changes or untracked files, so the version names exactly one commit.

## 3. Deploy the backend

```bash
cd backend && func azure functionapp publish <your-function-app> --javascript && cd ..
```

If the deployment fails with "deployment ID couldn't be found", the Function App is stopped. Start it first.

From now on the project page `/api/projekt` shows the new version and offers it to new pagers, so already before step 4. Test a release on a pager first.

Then check that everything is up:

```bash
node backend/scripts/smoke-test.mjs https://<your-function-app>.azurewebsites.net
```

It calls `/api/health` (Table Storage, IoT Hub, heartbeats of the timers), the send page, the operator page, the project page and an asset, and exits with 1 if anything failed. With `CIRCLECAST_FUNCTION_KEY` set it checks the admin API too. Right after the first deploy with Patch 51, `cleanup` shows "degraded (no run yet)" until its first run at 06:30.

## 4. Distribute

Operator page → tab **Firmware** (*maintenance*) → **„Update verteilen“** (*distribute update*), or first to a test pager only: the button in its row under *Firmware je Pager*. The number on the tab shows how many pagers are waiting for it, and the *Übersicht* (overview) lists them under *Zu tun* (to do).

Online pagers start right away, the others when they next connect. To watch one: `pio device monitor -d firmware`. You should see `OTA: loading …`, `installed, restarting` and after the restart `OTA: … confirmed`. The *Firmware* tab then shows the new version.

## 5. Push

```bash
git push origin main --tags
```

## Firmware v0.6.0: delivery through the twin

From v0.6.0 a pager shows a circle message as soon as its device twin changes, so the backend can leave out the cloud-to-device message (half the IoT Hub units per message and pager). Switch it on only when the pagers run v0.6.0:

1. Release v0.6.0 as above and try it on one test pager first: send a message, it must show up as before.
2. When the *Firmware* tab shows v0.6.0 everywhere: Function App → *Environment variables* → `TWIN_ONLY` = `true`, save (the app restarts).
3. Send a message and compare the IoT Hub units in the workbook with a day before (see [monitoring](../monitoring/README.md)). Pagers that are still older keep getting both, so nothing gets lost in between.

Back: delete `TWIN_ONLY` or set it to `false`.

v0.6.0 also changes the send QR code to the shorter `/api/s`, trusts a second TLS root (Microsoft RSA Root CA 2017) and shows messages of other circles on operator pagers with the circle's tag and colour. The backend must be deployed first: it serves `/api/s` and sends the circle along.

## New pagers

A pager gets updates over the air only if it runs an official build. Flash every new pager once over USB, easiest on the project page `/api/projekt` → *Firmware* (Chrome or Edge on a computer; the page is in German). This erases Wi-Fi and pairing, so it is not for paired pagers. Or from the repo:

```bash
CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload -t monitor
```

The monitor must show `CircleCast <version> (official, esp32c3)`. A plain upload, e.g. from the IDE, is a `dev` build: it ignores updates, and the operator page marks it as *Eigene Firmware* (custom firmware).

## Pitfalls

- **Don't flash over USB after tagging.** The pager would already run the release version and get nothing to update. To test an update, tag a new version.
- **Close the serial monitor before a USB upload**, otherwise the port is busy.
- `-d firmware` only works from the repo root. Inside `firmware/`, leave it out.
- If an update fails, the pager keeps or goes back to the old version. The reason is on the *Firmware* tab, the error codes on the display are in [ERRORS.md](ERRORS.md). Fix it, tag a new version and distribute again.

## Tips for new functions

A patch with something new for users brings a tip: an entry in `backend/src/web/shared/tips.js` and an action with the same name in `web/app/app.js` and/or `functions/page.js`, for the moderator page (`for: ['mod']`, Patch 112) in `web/circle.html`. A test checks that both are there. After the deploy the tip is a draft. Once the patch is accepted: operator page → *Add-Ons* → *Tutorial* → switch the tip on. No second deploy needed.
