// Template: copy to include/secrets.h and fill in.
// secrets.h is in .gitignore and never ends up in the repo.
#pragma once

#define WIFI_SSID     "DeinWLAN"
#define WIFI_PASSWORD "DeinWLANPasswort"

// Azure portal: IoT Hub -> Devices -> pager-01 -> Primary connection string
#define IOTHUB_CONNECTION_STRING "HostName=iot-pager-dev-gwc-001.azure-devices.net;DeviceId=pager-01;SharedAccessKey=..."