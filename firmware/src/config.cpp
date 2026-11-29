#include "config.h"
#include <Preferences.h>

static const char* NS = "pager";

PagerConfig loadConfig() {
  Preferences prefs;
  PagerConfig cfg;
  prefs.begin(NS, true);
  cfg.ssid             = prefs.getString("ssid", "");
  cfg.password         = prefs.getString("pass", "");
  cfg.connectionString = prefs.getString("cs", "");
  cfg.pin              = prefs.getString("pin", "");
  cfg.name             = prefs.getString("name", "");
  prefs.end();
  return cfg;
}

void saveConfig(const PagerConfig& cfg) {
  Preferences prefs;
  prefs.begin(NS, false);
  prefs.putString("ssid", cfg.ssid);
  prefs.putString("pass", cfg.password);
  prefs.putString("cs", cfg.connectionString);
  prefs.putString("pin", cfg.pin);
  prefs.putString("name", cfg.name);
  prefs.end();
}

bool parseConnectionString(const String& cs, IotHubCredentials& out) {
  out = IotHubCredentials{};
  int start = 0;
  while (start < (int)cs.length()) {
    int end = cs.indexOf(';', start);
    if (end < 0) end = cs.length();
    String part = cs.substring(start, end);
    part.trim();
    int eq = part.indexOf('=');
    if (eq > 0) {
      String k = part.substring(0, eq);
      String v = part.substring(eq + 1);   // the key itself may contain '='
      if (k == "HostName") out.host = v;
      else if (k == "DeviceId") out.deviceId = v;
      else if (k == "SharedAccessKey") out.key = v;
    }
    start = end + 1;
  }
  return out.host.length() && out.deviceId.length() && out.key.length();
}