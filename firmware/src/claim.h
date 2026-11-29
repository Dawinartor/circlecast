// Backend (Azure Function App): PIN redeem and send page
#pragma once

#include <Arduino.h>

// Public address of the Function App. Not a secret, fine to keep in the repo.
// With a custom domain later e.g. "https://circlecast.davanna.de".
#define BACKEND_BASE "https://func-pager-dev-gwc-001-dahsgebwc7fsahfn.germanywestcentral-01.azurewebsites.net"

constexpr const char* CLAIM_URL     = BACKEND_BASE "/api/claim";
constexpr const char* SEND_PAGE_URL = BACKEND_BASE "/api/compose";

enum class ClaimStatus {
    Ok,          // credentials received
    Rejected,    // PIN wrong, expired or already used
    Retry,       // network or server problem, retry later
  };

struct ClaimResult {
    ClaimStatus status;
    String connectionString;
    String name;
    String message;   // error text for display and serial monitor
};

ClaimResult claimPin(const String& pin);
