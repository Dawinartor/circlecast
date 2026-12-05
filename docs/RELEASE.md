# Release checklist

**English** · [Deutsch](RELEASE.de.md)

How a change gets onto the pagers of your circle, step by step. The background, the one-time setup of the signing key and how the fallback works are in [OTA.md](OTA.md). Run all commands from the root of the repo.

## 1. Check the change

```bash
git status                          # clean, nothing left over
pio run -d firmware -e c3           # does it build?
```

Only the backend changed? Then deploy it (step 3) and you're done: no tag, no release.

## 2. Build the release

```bash
git tag v0.3.4                      # next free version
python3 firmware/tools/release.py
```

`release.py` builds an official firmware, signs it and puts it into `backend/firmware/`. It refuses a working tree with uncommitted changes or untracked files, so the version names exactly one commit.

## 3. Deploy the backend

```bash
cd backend && func azure functionapp publish <your-function-app> --javascript && cd ..
```

If the deployment fails with "deployment ID couldn't be found", the Function App is stopped. Start it first.

Then check that everything is up:

```bash
node backend/scripts/smoke-test.mjs https://<your-function-app>.azurewebsites.net
```

It calls `/api/health` (Table Storage, IoT Hub, heartbeats of the timers), the send page, the operator page and an asset, and exits with 1 if anything failed. With `CIRCLECAST_FUNCTION_KEY` set it checks the admin API too. Right after the first deploy with Patch 51, `cleanup` shows "degraded (no run yet)" until its first run at 06:30.

## 4. Distribute

Operator page → tab **Firmware** (*maintenance*) → **„Update verteilen“** (*distribute update*). The number on the tab shows how many pagers are waiting for it, and the *Übersicht* (overview) lists them under *Zu tun* (to do).

Online pagers start right away, the others when they next connect. To watch one: `pio device monitor -d firmware`. You should see `OTA: loading …`, `installed, restarting` and after the restart `OTA: … confirmed`. The *Firmware* tab then shows the new version.

## 5. Push

```bash
git push origin main --tags
```

## New pagers

A pager gets updates over the air only if it runs an official build. Flash every new pager once over USB:

```bash
CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload -t monitor
```

The monitor must show `CircleCast <version> (official, esp32c3)`. A plain upload, e.g. from the IDE, is a `dev` build: it ignores updates, and the operator page marks it as *Eigene Firmware* (custom firmware).

## Pitfalls

- **Don't flash over USB after tagging.** The pager would already run the release version and get nothing to update. To test an update, tag a new version.
- **Close the serial monitor before a USB upload**, otherwise the port is busy.
- `-d firmware` only works from the repo root. Inside `firmware/`, leave it out.
- If an update fails, the pager keeps or goes back to the old version. The reason is on the *Firmware* tab, the error codes on the display are in [ERRORS.md](ERRORS.md). Fix it, tag a new version and distribute again.
