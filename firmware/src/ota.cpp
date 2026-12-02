#include "ota.h"
#include "claim.h"   // BACKEND_BASE

#include <Preferences.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_ota_ops.h>
#include <esp_partition.h>
#include <mbedtls/md.h>
#include <mbedtls/pk.h>
#include <mbedtls/base64.h>

// Set by tools/version.py; the fallbacks only matter if the script didn't run
#ifndef CC_FW_VERSION
#define CC_FW_VERSION "unknown"
#endif
#ifndef CC_FW_CHANNEL
#define CC_FW_CHANNEL "dev"
#endif

extern const char root_ca[] asm("_binary_certs_DigiCertGlobalRootG2_crt_pem_start");
extern const char ota_pubkey[] asm("_binary_certs_ota_signing_pub_pem_start");

static const char* NS = "ota";
static const char* PATH_PREFIX = "/api/firmware/";
constexpr uint8_t MAX_PENDING_BOOTS = 3;                     // restarts before IoT Hub, then fall back
constexpr uint32_t PENDING_TIMEOUT_MS = 10UL * 60 * 1000;    // Wi-Fi up but no IoT Hub for this long
constexpr uint32_t RETRY_AFTER_MS = 60UL * 60 * 1000;        // after a download problem
constexpr uint32_t STALL_MS = 20000;                         // no data during the download

const char* firmwareVersion() { return CC_FW_VERSION; }
const char* firmwareChannel() { return CC_FW_CHANNEL; }
const char* firmwareChip() { return CONFIG_IDF_TARGET; }
bool isOfficialBuild() { return strcmp(CC_FW_CHANNEL, "official") == 0; }

// ---------- State in NVS ----------
struct OtaState {
  bool pending = false;   // installed, not yet confirmed by an IoT Hub connection
  uint8_t boots = 0;      // restarts while pending
  String prev;            // label of the slot to fall back to
  String target;          // version of the last attempt
  String state;           // "", "pending", "ok", "failed", "rolledBack"
  String error;           // last error, German (shown on the admin page)
  String bad;             // version that must not be installed again
};

static OtaState loadState() {
  Preferences prefs;
  OtaState s;
  prefs.begin(NS, true);
  s.pending = prefs.getBool("pending", false);
  s.boots   = prefs.getUChar("boots", 0);
  s.prev    = prefs.getString("prev", "");
  s.target  = prefs.getString("target", "");
  s.state   = prefs.getString("state", "");
  s.error   = prefs.getString("error", "");
  s.bad     = prefs.getString("bad", "");
  prefs.end();
  return s;
}

static void saveState(const OtaState& s) {
  Preferences prefs;
  prefs.begin(NS, false);
  prefs.putBool("pending", s.pending);
  prefs.putUChar("boots", s.boots);
  prefs.putString("prev", s.prev);
  prefs.putString("target", s.target);
  prefs.putString("state", s.state);
  prefs.putString("error", s.error);
  prefs.putString("bad", s.bad);
  prefs.end();
}

static bool pendingNow = false;      // cached, otaHealthTick runs often
static bool retryWait = false;
static uint32_t retryAt = 0;

// ---------- Fallback ----------
static void rollBack(OtaState& s, const char* reason) {
  Serial.printf("OTA: %s, falling back to %s\n", reason, s.prev.c_str());
  s.pending = false;
  s.boots = 0;
  s.bad = firmwareVersion();          // the old firmware must not install this one again
  s.state = "rolledBack";
  s.error = reason;
  pendingNow = false;
  const esp_partition_t* prev =
      esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_ANY, s.prev.c_str());
  if (!prev || esp_ota_set_boot_partition(prev) != ESP_OK) {
    s.state = "failed";
    s.error = String(reason) + ", Rückfall nicht möglich";
    saveState(s);
    Serial.println("OTA: fallback slot not usable, staying on this firmware");
    return;
  }
  saveState(s);
  delay(200);
  ESP.restart();
}

void otaBootCheck() {
  OtaState s = loadState();
  if (!s.pending) return;
  if (s.target != firmwareVersion()) {
    // Not running the update: the bootloader already went back to the old slot
    s.pending = false;
    s.boots = 0;
    s.bad = s.target;
    s.state = "rolledBack";
    s.error = "Neue Firmware startet nicht";
    saveState(s);
    Serial.printf("OTA: %s did not start, back on %s\n", s.target.c_str(), firmwareVersion());
    return;
  }
  s.boots++;
  saveState(s);
  pendingNow = true;
  Serial.printf("OTA: %s pending, start %u of %u\n", s.target.c_str(), s.boots, MAX_PENDING_BOOTS);
  if (s.boots > MAX_PENDING_BOOTS) rollBack(s, "Startet ohne Verbindung neu");
}

void otaConfirm() {
  if (!pendingNow) return;
  OtaState s = loadState();
  s.pending = false;
  s.boots = 0;
  s.state = "ok";
  s.error = "";
  saveState(s);
  pendingNow = false;
  esp_ota_mark_app_valid_cancel_rollback();   // for bootloaders with their own rollback; harmless otherwise
  Serial.printf("OTA: %s confirmed\n", firmwareVersion());
}

void otaHealthTick() {
  if (!pendingNow || WiFi.status() != WL_CONNECTED || millis() < PENDING_TIMEOUT_MS) return;
  OtaState s = loadState();
  rollBack(s, "Keine Verbindung zum IoT Hub");
}

// ---------- Offer ----------
bool otaWanted(JsonVariantConst ota) {
  const char* version = ota["version"] | "";
  if (!*version || strcmp(version, firmwareVersion()) == 0) return false;
  if (!isOfficialBuild()) {
    static bool told = false;
    if (!told) Serial.printf("OTA: %s offered, ignored (not an official build)\n", version);
    told = true;
    return false;
  }
  if (retryWait && (int32_t)(millis() - retryAt) < 0) return false;
  retryWait = false;
  return loadState().bad != version;
}

// ---------- Install ----------
static String hexOf(const uint8_t* data, size_t len) {
  static const char* digits = "0123456789abcdef";
  String out;
  out.reserve(len * 2);
  for (size_t i = 0; i < len; i++) {
    out += digits[data[i] >> 4];
    out += digits[data[i] & 0x0F];
  }
  return out;
}

// Receives the download: writes it into the update slot and hashes it on the way
class OtaSink : public Stream {
public:
  OtaSink(mbedtls_md_context_t& md, size_t size, void (*progress)(int)) : md_(md), size_(size), progress_(progress) {}
  size_t done = 0;
  String writeError;

  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* data, size_t len) override {
    if (writeError.length()) return 0;
    if (done + len > size_) {
      writeError = "Datei größer als angekündigt";
      return 0;
    }
    if (Update.write(const_cast<uint8_t*>(data), len) != len) {
      writeError = String("Update: ") + Update.errorString();
      return 0;
    }
    mbedtls_md_update(&md_, data, len);
    done += len;
    int step = done * 20 / size_;   // every 5 %
    if (progress_ && step != lastStep_) {
      lastStep_ = step;
      progress_(step * 5);
    }
    return len;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}

private:
  mbedtls_md_context_t& md_;
  size_t size_;
  void (*progress_)(int);
  int lastStep_ = -1;
};

String otaInstall(JsonVariantConst ota, void (*progress)(int percent)) {
  OtaState s = loadState();
  String version = ota["version"] | "";
  String path    = ota["path"] | "";
  String sha     = ota["sha256"] | "";
  String sigB64  = ota["sig"] | "";
  size_t size    = ota["size"] | 0;
  sha.toLowerCase();

  // bad = this version can't work (wrong data or signature), don't try it again.
  // Otherwise (network, server) try again in an hour.
  auto fail = [&](const String& error, bool bad) -> String {
    Serial.printf("OTA %s failed: %s\n", version.c_str(), error.c_str());
    s.state = "failed";
    s.target = version;
    s.error = error;
    if (bad) s.bad = version;
    saveState(s);
    if (!bad) {
      retryWait = true;
      retryAt = millis() + RETRY_AFTER_MS;
    }
    return error;
  };

  if (!path.startsWith(PATH_PREFIX) || path.indexOf("..") >= 0) return fail("Ungültiger Pfad", true);
  if (sha.length() != 64) return fail("Ungültige Prüfsumme", true);
  uint8_t sig[160];
  size_t sigLen = 0;
  if (mbedtls_base64_decode(sig, sizeof(sig), &sigLen, (const uint8_t*)sigB64.c_str(), sigB64.length()) != 0 || !sigLen) {
    return fail("Ungültige Signatur", true);
  }
  const esp_partition_t* next = esp_ota_get_next_update_partition(nullptr);
  if (!next) return fail("Kein Platz für Updates", true);   // partition table without a second app slot
  if (size == 0 || size > next->size) return fail("Firmware zu groß", true);

  WiFiClientSecure tls;
  tls.setCACert(root_ca);
  HTTPClient http;
  http.setTimeout(STALL_MS);
  if (!http.begin(tls, String(BACKEND_BASE) + path)) return fail("Verbindung fehlgeschlagen", false);
  int code = http.GET();
  if (code != 200) {
    http.end();
    return fail("Download: HTTP " + String(code), false);
  }
  int announced = http.getSize();   // -1 with chunked transfer: then only the byte count below decides
  if (announced >= 0 && announced != (int)size) {
    http.end();
    return fail("Dateigröße passt nicht", true);
  }
  if (!Update.begin(size, U_FLASH)) {
    http.end();
    return fail(String("Update: ") + Update.errorString(), false);
  }
  Serial.printf("OTA: loading %s (%u bytes) into %s\n", version.c_str(), (unsigned)size, next->label);

  mbedtls_md_context_t md;
  mbedtls_md_init(&md);
  mbedtls_md_setup(&md, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 0);
  mbedtls_md_starts(&md);

  // writeToStream handles plain and chunked responses and passes the body on in pieces
  OtaSink sink(md, size, progress);
  int written = http.writeToStream(&sink);
  http.end();
  uint8_t hash[32];
  mbedtls_md_finish(&md, hash);
  mbedtls_md_free(&md);
  size_t done = sink.done;
  String writeError = sink.writeError;
  if (written < 0 && !writeError.length() && done != size) writeError = "Download: " + HTTPClient::errorToString(written);

  if (writeError.length()) {
    Update.abort();
    return fail(writeError, false);
  }
  if (done != size) {
    Update.abort();
    return fail("Download abgebrochen", false);
  }
  if (hexOf(hash, sizeof(hash)) != sha) {
    Update.abort();
    return fail("Prüfsumme falsch", true);
  }

  // The signature decides: only firmware signed with the private key of this circle runs
  mbedtls_pk_context pk;
  mbedtls_pk_init(&pk);
  int rc = mbedtls_pk_parse_public_key(&pk, (const unsigned char*)ota_pubkey, strlen(ota_pubkey) + 1);
  if (rc == 0) rc = mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, hash, sizeof(hash), sig, sigLen);
  mbedtls_pk_free(&pk);
  if (rc != 0) {
    Update.abort();
    Serial.printf("OTA: signature check failed (-0x%04x)\n", -rc);
    return fail("Signatur ungültig", true);
  }

  if (!Update.end()) return fail(String("Update: ") + Update.errorString(), false);   // also switches the boot slot

  s.pending = true;
  s.boots = 0;
  s.prev = esp_ota_get_running_partition()->label;
  s.target = version;
  s.state = "pending";
  s.error = "";
  saveState(s);
  Serial.printf("OTA: %s installed, restarting\n", version.c_str());
  delay(300);
  ESP.restart();
  return "";   // not reached
}

void fillOtaReport(JsonObject out) {
  OtaState s = loadState();
  out["state"] = s.pending ? String("pending") : (s.state.length() ? s.state : String("none"));
  if (s.target.length()) out["target"] = s.target;
  else out["target"] = nullptr;
  if (s.error.length()) out["error"] = s.error;
  else out["error"] = nullptr;
}
