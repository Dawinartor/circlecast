#include "claim.h"

#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// Dasselbe Root-Zertifikat wie für den IoT Hub (DigiCert Global Root G2)
extern const char root_ca[] asm("_binary_certs_DigiCertGlobalRootG2_crt_pem_start");

ClaimResult claimPin(const String& pin) {
    WiFiClientSecure tls;
    tls.setCACert(root_ca);

    HTTPClient http;
    http.setTimeout(15000);
    if (!http.begin(tls, CLAIM_URL)) {
        return {ClaimStatus::Retry, "", "", "Verbindung fehlgeschlagen"};
    }
    http.addHeader("Content-Type", "application/json");

    JsonDocument req;
    req["pin"] = pin;
    String body;
    serializeJson(req, body);

    int code = http.POST(body);
    String response = code > 0 ? http.getString() : "";
    http.end();
    Serial.printf("Claim: HTTP %d %s\n", code, response.c_str());

    if (code <= 0) {
        return {ClaimStatus::Retry, "", "", "Server nicht erreichbar"};
    }

    JsonDocument doc;
    bool parsed = deserializeJson(doc, response) == DeserializationError::Ok;
    String error = parsed ? doc["error"] | "" : "";

    if (code == 200 && parsed && doc["connectionString"].is<const char*>()) {
        return {ClaimStatus::Ok, doc["connectionString"].as<String>(), doc["name"] | "", ""};
    }
    if (code == 403 || code == 400) {
        return {ClaimStatus::Rejected, "", "", error.length() ? error : "PIN ungültig"};
    }
    // 429 (zu viele Versuche), 5xx oder Unerwartetes: später erneut
    return {ClaimStatus::Retry, "", "", error.length() ? error : "Serverfehler " + String(code)};
}