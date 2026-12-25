#include "image_store.h"
#include "image_load.h"   // IMAGE_MAX_BYTES
#include "display.h"

#include <LittleFS.h>
#include <Preferences.h>

static const char* NS = "image";
static const char* FILE_NAME = "/image.jpg";
static const char* TEMP_NAME = "/new.jpg";

// Mounted only while needed. The first time the partition is empty and gets formatted.
struct Mounted {
  bool ok = LittleFS.begin(true, "/littlefs", 3, "spiffs");
  ~Mounted() { if (ok) LittleFS.end(); }
};

String imageStoredId() {
  Preferences prefs;
  prefs.begin(NS, true);
  String id = prefs.getString("id", "");
  prefs.end();
  return id;
}

static void storeId(const String& id) {
  Preferences prefs;
  prefs.begin(NS, false);
  if (id.length()) prefs.putString("id", id);
  else if (prefs.isKey("id")) prefs.remove("id");
  prefs.end();
}

// First completely under another name: a power cut in between leaves the old picture
bool imageSave(const String& id, const uint8_t* data, size_t size) {
  Mounted fs;
  if (!fs.ok) return false;
  File f = LittleFS.open(TEMP_NAME, "w");
  if (!f) return false;
  size_t written = f.write(data, size);
  f.close();
  if (written != size) {
    LittleFS.remove(TEMP_NAME);
    return false;
  }
  if (!LittleFS.rename(TEMP_NAME, FILE_NAME)) return false;   // replaces the old file
  storeId(id);
  return true;
}

bool imageDrawStored(const CircleMark& circle) {
  Mounted fs;
  if (!fs.ok) return false;
  File f = LittleFS.open(FILE_NAME, "r");
  if (!f) return false;
  size_t size = f.size();
  uint8_t* data = size && size <= IMAGE_MAX_BYTES ? (uint8_t*)malloc(size) : nullptr;
  bool ok = data && f.read(data, size) == size;
  f.close();
  if (ok) ok = showPicture(data, size, circle);
  free(data);
  return ok;
}

void imageClear() {
  if (!imageStoredId().length()) return;
  storeId("");
  Mounted fs;
  if (fs.ok) LittleFS.remove(FILE_NAME);
}
