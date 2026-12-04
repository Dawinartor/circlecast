// The emojis, drawn as images from include/emoji/Emoji.h: ten Twemoji (🚨 🌸 ❤️ 🎉 😂 📖 🍕 ☀️ 😭 ☕) and the
// two CircleCast circles only the admin can send (⭕ and U+E000). The pager shows all of them alike.
// In a message they stay normal UTF-8 characters; only the display swaps them for pictures.
#pragma once

#include <stddef.h>

// Emoji at byte i of a UTF-8 text: its index (0 to EMOJI_COUNT-1) or -1. bytes = length of its sequence,
// including a following variation selector U+FE0F
int emojiAt(const char* text, size_t len, size_t i, size_t* bytes);

// Index of the emoji if the text is exactly one emoji (spaces around it allowed), else -1
int emojiOnly(const char* text, size_t len);

// Draws emoji index with its top-left corner at x/y. px: EMOJI_PX_20, EMOJI_PX_14 or EMOJI_PX_BIG
void drawEmoji(int index, int px, int x, int y);

// Picture sizes, see tools/make_emoji.py
constexpr int EMOJI_INLINE_20 = 22;   // in the 20 px font, a cell two characters wide
constexpr int EMOJI_INLINE_14 = 16;   // in the 14 px font
constexpr int EMOJI_BIG = 112;        // alone on the display
