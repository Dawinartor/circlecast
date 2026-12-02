# PlatformIO pre-script: stamps the build with its version and channel.
#
#   CC_FW_VERSION  "git describe" of the repo, e.g. "v0.3.0", "v0.3.0-4-g1a2b3c4" or
#                  "v0.3.0-dirty" with uncommitted changes
#   CC_FW_CHANNEL  "official" for release builds (tools/release.py sets CIRCLECAST_CHANNEL),
#                  "dev" for everything else, e.g. a build from CLion
#
# Only official builds install updates over the air (see docs/OTA.md). The channel is a
# label for the admin page, not a protection: anyone can build with it. What protects the
# pagers is the signature check in ota.cpp.
Import("env")  # noqa: F821  (provided by PlatformIO)

import os
import subprocess

project_dir = env["PROJECT_DIR"]  # noqa: F821


def git_version():
    try:
        out = subprocess.run(
            ["git", "describe", "--tags", "--always", "--dirty"],
            cwd=project_dir, capture_output=True, text=True, check=True,
        )
        return out.stdout.strip() or "unknown"
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


channel = os.environ.get("CIRCLECAST_CHANNEL", "dev")
if channel not in ("official", "dev"):
    channel = "dev"
version = git_version()

pubkey = os.path.join(project_dir, "certs", "ota_signing_pub.pem")
if not os.path.isfile(pubkey):
    raise SystemExit(
        "\ncerts/ota_signing_pub.pem is missing. Create the update signing key once with\n"
        "    python3 firmware/tools/release.py keygen\n"
        "and commit the public key it writes (see docs/OTA.md).\n"
    )

env.Append(CPPDEFINES=[  # noqa: F821
    ("CC_FW_VERSION", env.StringifyMacro(version)),  # noqa: F821
    ("CC_FW_CHANNEL", env.StringifyMacro(channel)),  # noqa: F821
])
print(f"CircleCast firmware {version} ({channel})")
