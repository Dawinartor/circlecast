// Gerätekonfiguration im NVS (Flash) statt im Quellcode
#pragma once

#include <Arduino.h>

struct PagerConfig {
  String ssid;
  String password;
  String connectionString;   // Device Connection String aus dem IoT Hub

  bool valid() const { return ssid.length() && connectionString.length(); }
};

struct IotHubCredentials {
  String host;
  String deviceId;
  String key;
};

PagerConfig loadConfig();
void saveConfig(const PagerConfig& cfg);
bool parseConnectionString(const String& cs, IotHubCredentials& out);
