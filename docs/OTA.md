# Firmware updates over the air

**English** · [Deutsch](OTA.de.md)

Pagers with official firmware update themselves over Wi-Fi. Nobody has to plug a pager into a computer for an update, which matters once the pagers live with friends.

## How it works

1. `firmware/tools/release.py` builds the firmware as an **official** build, signs it with your private key and puts it into `backend/firmware/` together with a `manifest.json`.
2. You deploy the backend. It serves the images at `/api/firmware/…`.
3. On the operator page, the **Firmware** tab → **„Update verteilen“** (*distribute update*) writes the update into the device twin of every official pager that runs another version. For a single pager use the button in its row of *Firmware je Pager* (Patch 89d, e.g. a test pager first); the other pagers keep what they have.
4. The pager downloads the image into its second app slot and checks size, SHA-256 and the **signature** against the public key built into its firmware (`firmware/certs/ota_signing_pub.pem`). Only then does it switch slots and restart.
5. The new firmware counts as *pending* until it has connected to IoT Hub. If it restarts more than three times before that, or Wi-Fi works but IoT Hub stays out of reach for ten minutes, it switches back to the old slot. That version is then marked as bad, so the old firmware doesn't install it again.

The **Firmware** tab of the operator page shows the version of each pager and its update state: *Update ausstehend* (pending), *Update fehlgeschlagen* (failed, with the reason) or *Eigene Firmware* (custom firmware).

## Official and custom firmware

Every build carries a channel, set by `firmware/tools/version.py`:

| Channel | Built by | Updates over the air |
|---|---|---|
| `official` | `release.py`, or `CIRCLECAST_CHANNEL=official` | yes |
| `dev` | everything else, e.g. a build from CLion | no, the pager ignores offered updates |

The project is open source, so anyone may build and flash their own firmware. Such a pager keeps working in the circle as long as it goes through pairing, but it is the owner's own business: it gets no updates, and the operator page marks it as *Eigene Firmware*.

The channel is a label, not a protection. What protects the pagers is the signature: a pager only installs an image signed with the private key of its circle. For everything else the backend remains the security boundary: a pager can only do what its pairing allows, and the operator page can remove it at any time.

## Set up once

1. Create the signing key pair:

   ```bash
   python3 firmware/tools/release.py keygen
   ```

   The private key goes to `~/.circlecast/ota_signing_key.pem` (or the path in `CIRCLECAST_OTA_KEY`). **Back it up**, e.g. in a password manager, and never commit it. Without it, pagers can only be updated over USB again.

2. Commit the public key `firmware/certs/ota_signing_pub.pem`. The firmware doesn't build without it.

3. Flash every pager once over USB with an official build, so it has the public key and the update code:

   ```bash
   CIRCLECAST_CHANNEL=official pio run -d firmware -e c3 -t upload
   ```

   From then on, updates come over the air.

If you run your own circle from this repo, create your own key pair. It replaces the public key in the repo, so your pagers only accept your releases.

## Release an update

The full checklist, including new pagers and pitfalls, is in [RELEASE.md](RELEASE.md).

```bash
git tag v0.3.0                      # the version is "git describe"
python3 firmware/tools/release.py   # needs a clean working tree
cd backend && func azure functionapp publish <your-function-app> --javascript
```

Then press **„Update verteilen“** on the *Firmware* tab. It also tidies up out-of-date offers, e.g. after a pager fell back, so press it once after withdrawing a release as well. Online pagers start right away, the others when they next connect. The pager shows the download progress on its display and restarts with the new version.

Pagers never get the full image `…-full.bin` (since Patch 137) over the air, it is only for new pagers over USB. If an older release lacks it, `python3 firmware/tools/release.py full` adds it, as long as that release's build is still in `firmware/.pio`.

`backend/firmware/` is not in git: each release replaces it, and it reaches Azure with the next deployment.

## Limits

- The fallback protects against firmware that starts but can't connect. Firmware that crashes before `setup()` runs (e.g. in a static constructor) is not caught, the pager then needs USB.
- The partition table (`min_spiffs.csv`, two app slots of 1.9 MB each) must not change over the air.
- The ESP32-C6 needs its own PlatformIO env and an entry in `ENVS` in `release.py`, see the comment in `platformio.ini`.
