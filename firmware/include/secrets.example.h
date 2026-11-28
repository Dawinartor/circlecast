// Vorlage: kopieren nach include/secrets.h und ausfüllen.
// secrets.h steht in .gitignore und landet nie im Repo.
#pragma once

#define WIFI_SSID     "DeinWLAN"
#define WIFI_PASSWORD "DeinWLANPasswort"

// Azure-Portal: IoT Hub -> Devices -> pager-01 -> Primary connection string
#define IOTHUB_CONNECTION_STRING "HostName=iot-pager-dev-gwc-001.azure-devices.net;DeviceId=pager-01;SharedAccessKey=..."