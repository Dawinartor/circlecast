// Setup-Portal: eigenes WLAN + Webseite zum Eintragen von WLAN und Connection String
#pragma once

#include "config.h"

// Startet das Setup-WLAN und die Einrichtungsseite. Kehrt nicht zurück:
// nach dem Speichern startet der Pager neu.
[[noreturn]] void runSetupPortal(const PagerConfig& current);
