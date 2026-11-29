// Device configuration in NVS (flash) instead of source code
#pragma once

#include <Arduino.h>

struct PagerConfig {
  String ssid;
  String password;
  String connectionString;   // device connection string from IoT Hub
  String pin;                // pairing PIN, redeemed on next boot
  String name;               // display name of the pager (set by the server)

  bool valid() const { return ssid.length() && (connectionString.length() || pin.length()); }
};

struct IotHubCredentials {
  String host;
  String deviceId;
  String key;
};

PagerConfig loadConfig();
void saveConfig(const PagerConfig& cfg);
bool parseConnectionString(const String& cs, IotHubCredentials& out);