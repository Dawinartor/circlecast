// Setup portal: own Wi-Fi access point + web page to enter Wi-Fi and pairing PIN
#pragma once

#include "config.h"

// Starts the setup access point and setup page. Does not return:
// the pager restarts after saving.
[[noreturn]] void runSetupPortal(const PagerConfig& current);
