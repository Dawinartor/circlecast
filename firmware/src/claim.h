// Backend (Azure Function App): PIN einlösen und Sende-Seite
#pragma once

#include <Arduino.h>

// Öffentliche Adresse der Function App. Kein Geheimnis, darf im Repo stehen.
// Mit eigener Domain später z. B. "https://pager.davanna.de".
#define BACKEND_BASE "https://func-pager-dev-gwc-001-dahsgebwc7fsahfn.germanywestcentral-01.azurewebsites.net"

constexpr const char* CLAIM_URL     = BACKEND_BASE "/api/claim";
constexpr const char* SEND_PAGE_URL = BACKEND_BASE "/api/senden";

enum class ClaimStatus {
    Ok,          // Zugangsdaten erhalten
    Rejected,    // PIN falsch, abgelaufen oder schon benutzt
    Retry,       // Netzwerk- oder Serverproblem, später erneut versuchen
  };

struct ClaimResult {
    ClaimStatus status;
    String connectionString;
    String name;
    String message;   // Fehlertext für Display und Serial Monitor
};

ClaimResult claimPin(const String& pin);
