#include "image_load.h"
#include "claim.h"     // DEVICE_BASE, root_ca

#include <WiFiClientSecure.h>
#include <HTTPClient.h>

namespace {

// Receives the body, plain or chunked, into one buffer of the picture's size
class ImageSink : public Stream {
public:
  ImageSink(ImageData& out, size_t capacity) : out_(out), capacity_(capacity) {}
  uint32_t lowestHeap = UINT32_MAX;   // while TLS for MQTT and HTTPS and the buffer all exist

  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* bytes, size_t len) override {
    if (out_.size + len > capacity_) return 0;
    memcpy(out_.data + out_.size, bytes, len);
    out_.size += len;
    lowestHeap = min(lowestHeap, ESP.getFreeHeap());
    return len;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}

private:
  ImageData& out_;
  size_t capacity_;
};

}  // namespace

String imageDownload(const String& path, const String& deviceId, const String& token, ImageData& out) {
  WiFiClientSecure tls;
  tls.setCACert(root_ca);
  tls.setHandshakeTimeout(15);   // seconds
  HTTPClient http;
  http.setReuse(false);
  http.setTimeout(10000);
  if (!http.begin(tls, String(DEVICE_BASE) + path)) return "URL";
  http.addHeader("Authorization", "Bearer " + deviceId + ":" + token);
  int code = http.GET();
  if (code != 200) {
    http.end();
    return code > 0 ? "HTTP " + String(code) : HTTPClient::errorToString(code);
  }
  int announced = http.getSize();   // -1 = chunked
  if (announced > (int)IMAGE_MAX_BYTES) {
    http.end();
    return "larger than 30 KB";
  }
  size_t capacity = announced > 0 ? announced : IMAGE_MAX_BYTES;
  free(out.data);
  out.size = 0;
  out.data = (uint8_t*)malloc(capacity);
  if (!out.data) {
    http.end();
    return "no memory for the picture";
  }
  ImageSink sink(out, capacity);
  int written = http.writeToStream(&sink);
  http.end();
  out.lowestHeap = sink.lowestHeap == UINT32_MAX ? 0 : sink.lowestHeap;
  if (written < 0) return HTTPClient::errorToString(written);
  if (!out.size || (announced > 0 && (int)out.size != announced)) return "download cut off";
  return "";
}
