// Pictures (Patch 93, v0.9.0): the JPEG of the stored message, kept in the data partition of the flash
// (LittleFS, 128 KB), its reference (PagerMessage.image) in NVS. It survives a restart like the message.
#pragma once

#include <Arduino.h>
#include "circle_mark.h"

String imageStoredId();                                             // "" = none
bool imageSave(const String& id, const uint8_t* data, size_t size); // replaces the one before
bool imageDrawStored(const CircleMark& circle);                     // full screen; false = not readable
void imageClear();
