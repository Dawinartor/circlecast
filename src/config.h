// Gerätekonfiguration im NVS (Flash) statt im Quellcode
#pragma once

#include <Arduino.h>

struct PagerConfig {
  String ssid;
  String password;
  String connectionString;   // Device Connection String aus dem IoT Hub
  String pin;                // Kopplungs-PIN, die beim nächsten Start eingelöst wird
  String name;               // Anzeigename des Pagers (kommt vom Server)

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