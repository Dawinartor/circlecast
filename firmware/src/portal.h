// Setup portal: own Wi-Fi access point + web page to enter Wi-Fi and pairing PIN
#pragma once

#include "config.h"

// Starts the setup access point and setup page. Does not return: the pager restarts after
// saving. If it was set up before, a short press on BOOT or 10 minutes without any
// activity on the setup page restart it unchanged.
// It can also be reset to factory state there (erases the whole NVS).
[[noreturn]] void runSetupPortal(const PagerConfig& current);
