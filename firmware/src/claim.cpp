#include "claim.h"

#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "config.h"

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
    req["type"] = "pager";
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
        String cs = doc["connectionString"].as<String>();
        IotHubCredentials hub;
        if (!parseConnectionString(cs, hub) || !hub.host.equalsIgnoreCase(IOT_HUB_HOST)) {
            Serial.printf("Claim: credentials for %s, expected %s\n", hub.host.c_str(), IOT_HUB_HOST);
            return {ClaimStatus::Rejected, "", "", "Fremder IoT Hub"};
        }
        return {ClaimStatus::Ok, cs, doc["name"] | "", ""};
    }
    if (code == 403 || code == 400) {
        return {ClaimStatus::Rejected, "", "", error.length() ? error : "PIN ungültig"};
    }
    // 429 (too many attempts), 5xx or anything unexpected: retry later
    return {ClaimStatus::Retry, "", "", error.length() ? error : "Serverfehler " + String(code)};
}