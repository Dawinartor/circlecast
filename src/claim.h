// Kopplungs-PIN beim Backend (Azure Function /api/claim) gegen Zugangsdaten tauschen
#pragma once

#include <Arduino.h>

// Öffentliche Adresse der Function App. Kein Geheimnis, darf im Repo stehen.
// Mit eigener Domain später z. B. "https://pager.davanna.de/api/claim".
constexpr const char* CLAIM_URL =
  "https://func-pager-dev-gwc-001-dahsgebwc7fsahfn.germanywestcentral-01.azurewebsites.net/api/claim";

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