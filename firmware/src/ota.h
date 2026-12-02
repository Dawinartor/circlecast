// Firmware updates over the air (OTA)
//
// The backend puts the update into the device twin (desired property "ota"):
//   {"version":"v0.3.0","path":"/api/firmware/circlecast-esp32c3-v0.3.0.bin",
//    "size":1234567,"sha256":"<hex>","sig":"<base64 ECDSA P-256 signature over the SHA-256>"}
// The pager downloads it from the backend into the app slot that is not running and checks
// size, hash and signature (public key in certs/ota_signing_pub.pem). Only then does it
// switch slots and restart.
//
// Only official builds take part (see tools/version.py). A pager with self-built firmware
// ignores "ota": its owner flashes it himself.
//
// Fallback: after the restart the update is "pending" until the pager is connected to
// IoT Hub. If it restarts too often before that, or stays without IoT Hub for too long
// while Wi-Fi works, it switches back to the previous slot and remembers the version as bad,
// so the old firmware doesn't install it again.
#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

const char* firmwareVersion();   // e.g. "v0.3.0"
const char* firmwareChannel();   // "official" or "dev"
const char* firmwareChip();      // e.g. "esp32c3"
bool isOfficialBuild();

void otaBootCheck();             // first thing in setup(): counts restarts of a pending update
void otaConfirm();               // after connecting to IoT Hub: the running update works
void otaHealthTick();            // while IoT Hub can't be reached: falls back after a while

// true = desired "ota" asks for a version this pager should install now
bool otaWanted(JsonVariantConst ota);

// Downloads, checks and installs the update, then restarts. Only returns on failure, with
// the error text (also kept for the report). progress(percent) is called while downloading.
String otaInstall(JsonVariantConst ota, void (*progress)(int percent));

// Reported property "ota": {"state":"ok|failed|rolledBack|pending","target":"…","error":"…"}
void fillOtaReport(JsonObject out);
