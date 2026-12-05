// Backend (Azure Function App): PIN redeem, send page and the IoT Hub the pager belongs to
#pragma once

#include <Arduino.h>

// Public addresses, not secrets, fine to keep in the repo. Split so the send page can move to
// its own domain later (e.g. "https://circlecast.davanna.de") while the pagers keep talking to
// the Function App:
//   DEVICE_BASE  what the pager itself calls: PIN redeem and firmware downloads
//   SEND_BASE    what the QR code on the pager opens (short path /api/s = the send page)
#define DEVICE_BASE "https://func-pager-dev-gwc-001-dahsgebwc7fsahfn.germanywestcentral-01.azurewebsites.net"
#define SEND_BASE   DEVICE_BASE

constexpr const char* CLAIM_URL     = DEVICE_BASE "/api/claim";
constexpr const char* SEND_PAGE_URL = SEND_BASE "/api/s";

// The only IoT Hub this firmware connects to. A PIN that returns credentials for another hub
// is refused, so a wrong or foreign backend can't take the pager over.
constexpr const char* IOT_HUB_HOST  = "iot-pager-dev-gwc-001.azure-devices.net";

// TLS roots for Function App, IoT Hub and firmware downloads (certs/roots.pem):
// DigiCert Global Root G2 and Microsoft RSA Root Certificate Authority 2017
extern const char root_ca[] asm("_binary_certs_roots_pem_start");

enum class ClaimStatus {
    Ok,          // credentials received
    Rejected,    // PIN wrong, expired or already used, or credentials for another IoT Hub
    Retry,       // network or server problem, retry later
  };

struct ClaimResult {
    ClaimStatus status;
    String connectionString;
    String name;
    String message;   // error text for display and serial monitor
};

ClaimResult claimPin(const String& pin);
