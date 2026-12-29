#!/usr/bin/env python3
"""Official firmware release for updates over the air (see docs/OTA.md).

    python3 firmware/tools/release.py keygen    once: create the signing key pair
    python3 firmware/tools/release.py           build, sign and put the release into backend/firmware/
    python3 firmware/tools/release.py full      only add the image for new pagers to the current release

The private key stays on this computer (default ~/.circlecast/ota_signing_key.pem, or the
path in CIRCLECAST_OTA_KEY). Only the public key goes into the repo and into the firmware.
A release is built from a clean working tree, so its version (git describe) names exactly
one commit. Tag the commit first, e.g. `git tag v0.3.0`.

Two files per chip: the signed app image for updates over the air, and the full image
(bootloader, partition table and app) that a new, empty chip gets over USB. The project page
(/api/projekt) offers the full image. "full" is for releases made before it existed; it needs
the build of that release to still be in firmware/.pio.

After the release: deploy the backend, then press "Update verteilen" on the admin page.
"""

import argparse
import base64
import datetime
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
FIRMWARE = REPO / "firmware"
OUT_DIR = REPO / "backend" / "firmware"
BUILD_DIR = FIRMWARE / ".pio" / "build"
PUBKEY = FIRMWARE / "certs" / "ota_signing_pub.pem"
DEFAULT_KEY = Path.home() / ".circlecast" / "ota_signing_key.pem"

# PlatformIO env -> chip as the firmware reports it (CONFIG_IDF_TARGET)
ENVS = {
    "c3": "esp32c3",
    # "c6": "esp32c6",   # once the C6 env exists in platformio.ini
}

# Fixed addresses on the C3 and C6; the app's comes from the partition table
BOOTLOADER_AT = 0x0
PARTITIONS_AT = 0x8000


def fail(text):
    print(f"\n{text}", file=sys.stderr)
    sys.exit(1)


def run(cmd, **kwargs):
    return subprocess.run(cmd, check=True, text=True, **kwargs)


def key_path():
    return Path(os.environ.get("CIRCLECAST_OTA_KEY", DEFAULT_KEY)).expanduser()


def find_pio():
    pio = shutil.which("pio") or shutil.which("platformio")
    if pio:
        return pio
    for candidate in (Path.home() / ".platformio/penv/bin/pio", Path.home() / ".platformio/penv/Scripts/pio.exe"):
        if candidate.exists():
            return str(candidate)
    fail("PlatformIO (pio) not found. Install it or run this from a PlatformIO terminal.")


def keygen(_args):
    key = key_path()
    if key.exists():
        fail(f"{key} already exists. A new key would lock out every pager that has the old one.")
    if PUBKEY.exists():
        print(f"Note: {PUBKEY.relative_to(REPO)} exists and will be replaced.")
    key.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(key.parent, 0o700)
    run(["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", str(key)])
    os.chmod(key, 0o600)
    run(["openssl", "ec", "-in", str(key), "-pubout", "-out", str(PUBKEY)], stderr=subprocess.DEVNULL)
    print(f"Private key: {key}")
    print(f"Public key:  {PUBKEY.relative_to(REPO)}  (commit this one)")
    print("\nBack up the private key, e.g. in your password manager. Without it, pagers can")
    print("only be updated over USB again. Never commit it.")


def git_clean():
    out = run(["git", "status", "--porcelain"], cwd=REPO, capture_output=True).stdout
    return not out.strip()


def git_version():
    return run(["git", "describe", "--tags", "--always", "--dirty"], cwd=REPO, capture_output=True).stdout.strip()


def sign(path, key):
    with tempfile.NamedTemporaryFile(suffix=".sig", delete=False) as tmp:
        sig_path = tmp.name
    try:
        run(["openssl", "dgst", "-sha256", "-sign", str(key), "-out", sig_path, str(path)])
        # Check against the public key the firmware carries, so a mismatched key fails here
        # and not on the pagers
        check = subprocess.run(
            ["openssl", "dgst", "-sha256", "-verify", str(PUBKEY), "-signature", sig_path, str(path)],
            capture_output=True, text=True,
        )
        if check.returncode != 0:
            fail(f"The signing key {key} does not match {PUBKEY.relative_to(REPO)}.")
        return base64.b64encode(Path(sig_path).read_bytes()).decode()
    finally:
        os.unlink(sig_path)


def app_offset(partitions):
    """Address of the first app slot in a partition table (32 bytes per entry, magic AA 50)."""
    for i in range(0, len(partitions) - 31, 32):
        magic, kind, subtype, offset, _size = struct.unpack_from("<HBBII", partitions, i)
        if magic != 0x50AA:
            break
        if kind == 0 and subtype == 0x10:   # app, ota_0
            return offset
    fail("No app slot ota_0 in partitions.bin.")


def full_image(build_dir):
    """Bootloader, partition table and app in one image for address 0x0. The gaps are 0xFF, like
    erased flash: this clears the settings, and with an empty otadata the bootloader starts ota_0."""
    bootloader = (build_dir / "bootloader.bin").read_bytes()
    partitions = (build_dir / "partitions.bin").read_bytes()
    app = (build_dir / "firmware.bin").read_bytes()
    if bootloader[0] != 0xE9 or app[0] != 0xE9:
        fail(f"{build_dir}: bootloader.bin or firmware.bin is not an ESP32 image.")
    image = bytearray()
    for data, offset in ((bootloader, BOOTLOADER_AT), (partitions, PARTITIONS_AT), (app, app_offset(partitions))):
        if len(image) > offset:
            fail(f"{build_dir}: the parts of the full image overlap at 0x{offset:x}.")
        image += b"\xff" * (offset - len(image)) + data
    return bytes(image)


def add_full(build_dir, chip, version):
    """Writes the full image into OUT_DIR and returns its entry for the manifest."""
    image = full_image(build_dir)
    name = f"circlecast-{chip}-{version}-full.bin"
    (OUT_DIR / name).write_bytes(image)
    return {"file": name, "size": len(image), "sha256": hashlib.sha256(image).hexdigest()}


def write_manifest(manifest):
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


def full(_args):
    path = OUT_DIR / "manifest.json"
    if not path.exists():
        fail(f"No release in {OUT_DIR.relative_to(REPO)}/. Make one with: python3 firmware/tools/release.py")
    manifest = json.loads(path.read_text())
    for pio_env, chip in ENVS.items():
        build = manifest["builds"].get(chip)
        if not build:
            continue
        build_dir = BUILD_DIR / pio_env
        binary = build_dir / "firmware.bin"
        if not binary.exists() or hashlib.sha256(binary.read_bytes()).hexdigest() != build["sha256"]:
            fail(f"{binary.relative_to(REPO)} is not the build of {manifest['version']} any more.\n"
                 "The next release brings the full image by itself.")
        build["full"] = add_full(build_dir, chip, manifest["version"])
        print(f"{chip}: {build['full']['file']} ({build['full']['size']:,} bytes)")
    write_manifest(manifest)
    print("\nNext: deploy the backend. The project page then offers it to new pagers.")


def release(args):
    key = key_path()
    if not key.exists():
        fail(f"Signing key {key} not found. Create it once with: python3 firmware/tools/release.py keygen")
    if not PUBKEY.exists():
        fail(f"{PUBKEY.relative_to(REPO)} is missing. Run keygen first.")
    if not git_clean():
        if not args.allow_dirty:
            fail("Uncommitted changes. Commit them first, so the version names exactly one commit\n"
                 "(or --allow-dirty for a test release).")
        print("Warning: building from a dirty tree, the version ends in -dirty.")

    version = git_version()
    pio = find_pio()
    env = {**os.environ, "CIRCLECAST_CHANNEL": "official"}
    builds = {}
    files = []
    for pio_env, chip in ENVS.items():
        print(f"\n== Building {pio_env} ({chip}), {version} ==")
        run([pio, "run", "-d", str(FIRMWARE), "-e", pio_env], env=env)
        binary = BUILD_DIR / pio_env / "firmware.bin"
        data = binary.read_bytes()
        name = f"circlecast-{chip}-{version}.bin"
        builds[chip] = {
            "file": name,
            "size": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "sig": sign(binary, key),
        }
        files.append((binary, name))

    # The backend serves exactly what is in this folder: replace the previous release
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for old in OUT_DIR.glob("*.bin"):
        old.unlink()
    for binary, name in files:
        shutil.copyfile(binary, OUT_DIR / name)
    for pio_env, chip in ENVS.items():
        builds[chip]["full"] = add_full(BUILD_DIR / pio_env, chip, version)
    manifest = {
        "version": version,
        "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "builds": builds,
    }
    write_manifest(manifest)

    print(f"\nRelease {version} is in {OUT_DIR.relative_to(REPO)}/:")
    for chip, b in builds.items():
        print(f"  {chip}: {b['file']} ({b['size']:,} bytes)")
        print(f"  {' ' * len(chip)}  {b['full']['file']} ({b['full']['size']:,} bytes, for new pagers over USB)")
    print("\nNext:")
    print("  1. Deploy the backend (cd backend && func azure functionapp publish <app> --javascript)")
    print("     From then on the project page (/api/projekt) offers this version")
    print("  2. Admin page -> Wartung -> \"Update verteilen\"")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("keygen", help="create the signing key pair (once)")
    sub.add_parser("full", help="add the image for new pagers to the current release")
    parser.add_argument("--allow-dirty", action="store_true", help="release with uncommitted changes (testing only)")
    args = parser.parse_args()
    if args.command == "keygen":
        keygen(args)
    elif args.command == "full":
        full(args)
    else:
        release(args)


if __name__ == "__main__":
    main()
