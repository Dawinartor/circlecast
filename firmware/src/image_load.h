// Pictures (Patch 93, v0.9.0): the download of one JPEG over HTTPS, with its own TLS
// connection next to the one for MQTT. That connection is closed again before anything is drawn.
#pragma once

#include <Arduino.h>

constexpr size_t IMAGE_MAX_BYTES = 30 * 1024;   // the CircleCast picture format: 240 x 240, baseline JPEG

struct ImageData {
  uint8_t* data = nullptr;
  size_t size = 0;
  uint32_t lowestHeap = 0;     // free heap at the tightest moment of the download
  ImageData() = default;
  ImageData(const ImageData&) = delete;
  ImageData& operator=(const ImageData&) = delete;
  ~ImageData() { free(data); }
};

// path: "/api/device/image?id=…". Returns "" or what went wrong (e.g. "HTTP 404").
String imageDownload(const String& path, const String& deviceId, const String& token, ImageData& out);
