#!/usr/bin/env python3
"""Wandelt eine TTF-Schrift in eine VLW-Smooth-Font (Kantenglättung) für LovyanGFX um
und schreibt sie als C-Header, der direkt in die Firmware kompiliert wird.

Aufruf:
  pip install freetype-py
  python3 tools/make_vlw.py <schrift.ttf> <pixelgröße> <variablenname> <ausgabe.h>

Beispiel:
  python3 tools/make_vlw.py JetBrainsMono-SemiBold.ttf 20 JetBrainsMono20 include/fonts/JetBrainsMono20.h
"""
import struct
import sys

import freetype

# ASCII, Latin-1 (Umlaute, ß, °, € fehlt dort) und gängige Typografie-Zeichen
CHARSET = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x100))
    + [0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x20AC]
)


def build_vlw(ttf_path: str, size: int) -> bytes:
    face = freetype.Face(ttf_path)
    face.set_pixel_sizes(0, size)

    glyphs = []
    for code in sorted(set(CHARSET)):
        if face.get_char_index(code) == 0:
            continue  # Zeichen fehlt in der Schrift
        face.load_char(code, freetype.FT_LOAD_RENDER | freetype.FT_LOAD_TARGET_LIGHT)
        g = face.glyph
        bm = g.bitmap
        w, h = bm.width, bm.rows
        pixels = bytearray()
        for row in range(h):
            start = row * bm.pitch
            pixels += bytes(bm.buffer[start:start + w])
        glyphs.append((code, h, w, g.advance.x >> 6, g.bitmap_top, g.bitmap_left, bytes(pixels)))

    ascent = face.size.ascender >> 6
    descent = -(face.size.descender >> 6)

    out = bytearray(struct.pack(">6i", len(glyphs), 11, size, 0, ascent, descent))
    for code, h, w, adv, top, left, _ in glyphs:
        out += struct.pack(">7i", code, h, w, adv, top, left, 0)
    for *_, pixels in glyphs:
        out += pixels
    return bytes(out)


def write_header(data: bytes, name: str, path: str, source: str, size: int) -> None:
    lines = [
        "// Automatisch erzeugt mit tools/make_vlw.py, nicht von Hand ändern.",
        f"// Quelle: {source}, {size} px, Lizenz: SIL Open Font License 1.1 (siehe fonts/OFL.txt)",
        "#pragma once",
        "#include <stdint.h>",
        "",
        f"const uint8_t {name}[{len(data)}] = {{",
    ]
    for i in range(0, len(data), 20):
        lines.append("  " + ",".join(f"0x{b:02x}" for b in data[i:i + 20]) + ",")
    lines.append("};")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    ttf, px, var, out_path = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
    vlw = build_vlw(ttf, px)
    write_header(vlw, var, out_path, ttf.split("/")[-1], px)
    print(f"{out_path}: {len(vlw)} Bytes")
