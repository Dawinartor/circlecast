// Text layout of the round pager display, shared by the backend (fit check) and the
// send/admin pages (live preview). Mirrors firmware/src/display.cpp: every line gets as
// much width as the circle allows at its height, long words are hyphenated, and the text
// falls back from 20 px to 14 px. Font metrics are those of the JetBrains Mono VLW fonts.
// The emojis are pictures two characters wide; one emoji alone is drawn big (firmware/src/emoji.cpp):
// ten Twemoji for everyone and two CircleCast circles only the admin can send. Other characters
// the pager has no glyph for are not allowed.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CircleLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const plain = (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const T = I ? I.t : plain;
  // On the round display only where it is the page's own (app); elsewhere it shows what the pager shows
  const D = (text, ...v) => (I && I.display ? I.t : plain)(text, ...v);
  const FONTS = {
    20: { size: 20, advance: 12, height: 27 },
    14: { size: 14, advance: 8, height: 20 },
  };
  const RADIUS = 116;            // display radius 120 minus margin
  const HEADER_Y = 30;           // own dot / "Durchsage" on top
  const OWN_DOT_R = 4;           // teal dot on the sender's own pager (firmware: showOwnMessage)
  const COLORS = { text: '#ffffff', own: '#1d9e75', announce: '#ef9f27', error: '#ff0000', foreign: '#d3d3d3' };
  const FOOTER_Y = 210;          // tag of another circle at the bottom (firmware: drawCircleTag)
  // Feed symbol before a channel's tag (Patch 79, firmware v0.8.0: drawChannelTag): a dot and two
  // quarter rings around the bottom-left corner of a 12 px box, 5 px gap to the tag
  const FEED_ICON = { size: 12, gap: 5, dot: { x: 2.5, y: 9.5, r: 2 }, arcs: [[5, 7], [9, 11]] };
  // Circle colours for operator pagers that receive every circle (logo, tag and ring in this colour,
  // Patch 71). 18 hues of equal lightness (OKLCH 0.72, so each is equally readable on black), none
  // near teal (own message) or amber (announcement), rounded to the display's RGB565, plus white.
  // Made by backend/scripts/circle-colors.mjs; fixed values, so backend, pages and firmware agree.
  const CIRCLE_COLORS = [
    { hue: 0, color: '#FF699C', name: 'Himbeere' },
    { hue: 15, color: '#FF6D84', name: 'Koralle' },
    { hue: 30, color: '#FF7163', name: 'Rot' },
    { hue: 45, color: '#FF7531', name: 'Orange' },
    { hue: 105, color: '#B5AA00', name: 'Senf' },
    { hue: 120, color: '#94B200', name: 'Limette' },
    { hue: 135, color: '#6BBE31', name: 'Grün' },
    { hue: 195, color: '#00BABD', name: 'Türkis' },
    { hue: 210, color: '#00BACE', name: 'Cyan' },
    { hue: 225, color: '#00B6E7', name: 'Himmelblau' },
    { hue: 240, color: '#10AEFF', name: 'Blau' },
    { hue: 255, color: '#63A6FF', name: 'Kornblume' },
    { hue: 270, color: '#849EFF', name: 'Lavendel' },
    { hue: 285, color: '#9C96FF', name: 'Flieder' },
    { hue: 300, color: '#B58AFF', name: 'Violett' },
    { hue: 315, color: '#CE79F7', name: 'Orchidee' },
    { hue: 330, color: '#E771DE', name: 'Magenta' },
    { hue: 345, color: '#F76DBD', name: 'Pink' },
    { hue: null, color: '#EFEFEF', name: 'Weiß' },
  ];
  const TAG_MAX = 10;   // circle tag under the message on operator pagers

  // Same order and characters as firmware/tools/make_emoji.py. Pictures: /api/assets/emoji-<name>.svg (see setAssetBase)
  // Twemoji graphics (c) Twitter, Inc and other contributors, CC-BY 4.0 (brand/emoji/twemoji).
  // admin: only the admin page offers it and the backend refuses it from the send page; every pager shows it.
  const EMOJIS = [
    { char: '\u{1F6A8}', name: 'siren', label: T('Blaulicht') },
    { char: '\u{1F338}', name: 'blossom', label: T('Kirschblüte') },
    { char: '\u2764', name: 'heart', label: T('Herz') },
    { char: '\u{1F389}', name: 'party', label: T('Party') },
    { char: '\u{1F602}', name: 'laugh', label: T('Tränen lachen') },
    { char: '\u{1F4D6}', name: 'book', label: T('Buch') },
    { char: '\u{1F355}', name: 'pizza', label: T('Pizza') },
    { char: '\u2600', name: 'sun', label: T('Sonne') },
    { char: '\u{1F62D}', name: 'sob', label: T('Weinen') },
    { char: '\u2615', name: 'coffee', label: T('Kaffee') },
    { char: '\u2B55', name: 'circle-client', label: 'Client Circle', admin: true },
    { char: '\uE000', name: 'circle-admin', label: 'Admin Circle', admin: true },
  ];
  // Shown as a picture on the phone only with the variation selector (❤️ / ☀️, not ❤ / ☀)
  const NEEDS_VS16 = new Set(['\u2764', '\u2600']);
  const EMOJI = new Map(EMOJIS.map((e) => [e.char, e]));
  const EMOJI_PX = { 20: 22, 14: 16, big: 112 };

  // Characters in the pager fonts (firmware/tools/make_vlw.py, CHARSET)
  const GLYPHS = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x20AC]);
  const hasGlyph = (ch) => {
    const cp = ch.codePointAt(0);
    return ch === '\n' || (cp >= 0x20 && cp < 0x7F) || (cp >= 0xA0 && cp < 0x100) || GLYPHS.has(cp) || EMOJI.has(ch);
  };

  // Same cleanup as the backend: single spaces, at most one empty line, no blanks at line ends
  function normalize(text) {
    return String(text ?? '')
      .normalize('NFC')
      .replace(/[\uFE0E\uFE0F]/g, '')               // variation selectors (❤️ = ❤ + U+FE0F)
      .replace(/\r\n?/g, '\n')
      .split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const length = (text) => [...text].length;
  const cells = (ch) => (EMOJI.has(ch) ? 2 : 1);
  const width = (text, font) => [...text].reduce((w, ch) => w + cells(ch), 0) * font.advance;

  // Characters that can't be sent (each once, in order): no glyph on the pager, and for everyone
  // but the admin also the admin-only emojis. They get the same message as any other such character.
  function unsupported(text, { admin = false } = {}) {
    return [...new Set([...normalize(text)].filter((ch) => !hasGlyph(ch) || (!admin && EMOJI.get(ch)?.admin)))];
  }

  // Letters the pager has no glyph for (ş, ж, 你 …) get their own words (Patch 123), or null if chars
  // (from unsupported) has none. The text itself is never changed.
  function letterHint(chars) {
    const letters = (chars || []).filter((ch) => /[\p{L}\p{M}]/u.test(ch) && !EMOJI.has(ch));
    if (!letters.length) return null;
    return T('Der Pager kennt nur einfache lateinische Buchstaben (A–Z, ä, ö, ü). Nicht möglich: {0}', letters.slice(0, 4).join(' ') + (letters.length > 4 ? ' …' : ''));
  }

  // The emojis someone may send: all for the admin, the others without the admin-only ones
  const emojisFor = (admin) => EMOJIS.filter((e) => admin || !e.admin);

  // The emoji if the text is exactly one of them, else null
  function emojiOnly(text) {
    const t = normalize(text);
    return EMOJI.has(t) ? t : null;
  }

  function chordWidth(yCenter, halfHeight) {
    const d = Math.abs(yCenter) + halfHeight;
    if (d >= RADIUS) return 0;
    return Math.trunc(2 * Math.sqrt(RADIUS * RADIUS - d * d)) - 8;
  }

  // Tries to set the text in exactly n lines. Returns the lines or null.
  function layoutLines(text, n, yShift, font) {
    const lh = font.height + 4, half = Math.trunc(font.height / 2);
    const words = [];
    for (const part of text.split(/(\n)/)) {
      if (part === '\n') words.push('\n');
      else words.push(...part.split(' ').filter(Boolean));
    }
    const lines = [];
    let wi = 0;
    for (let li = 0; li < n; li++) {
      const cap = chordWidth(Math.trunc((li * 2 - (n - 1)) * lh / 2) + yShift, half);
      let line = '';
      while (wi < words.length) {
        const cur = words[wi];
        if (cur === '\n') { wi++; break; }
        const cand = line ? line + ' ' + cur : cur;
        if (width(cand, font) <= cap) { line = cand; wi++; continue; }
        if (!line) {                                  // single word too long -> hyphenate
          const chars = [...cur];
          let fit = 0;                                // longest start that fits with the hyphen
          while (fit < chars.length && width(chars.slice(0, fit + 1).join('') + '-', font) <= cap) fit++;
          if (fit < 1) return null;
          line = chars.slice(0, fit).join('') + '-';
          words[wi] = chars.slice(fit).join('');
        }
        break;
      }
      lines.push(line);
    }
    return wi >= words.length ? lines : null;
  }

  function fitted(text, font, maxLines, yShift) {
    for (let n = 1; n <= maxLines; n++) {
      const lines = layoutLines(text, n, yShift, font);
      if (!lines) continue;
      const lh = font.height + 4;
      return { font: font.size, lines: lines.map((t, i) => ({ text: t, y: 120 + yShift + Math.trunc((i * 2 - (n - 1)) * lh / 2) })) };
    }
    return null;
  }

  // Layout of a circle message (firmware/src/display.cpp does the same):
  //   header  room on top for the own dot or "Durchsage" (text moves down)
  //   footer  room at the bottom for the tag of another circle on operator pagers (text moves
  //           up, the mirror image of header, so whatever fits with one fits with the other)
  //   both    an announcement on an operator pager: header, text in the middle, tag
  //   neither the text uses the whole circle
  // admin: the admin-only emojis are allowed (see unsupported).
  function layout(text, header = true, { admin = false, footer = false } = {}) {
    const t = normalize(text);
    const yShift = header && footer ? 0 : header ? 14 : footer ? -14 : 0;
    if (!t) return { fits: true, empty: true, font: 20, lines: [], yShift };
    const bad = unsupported(t, { admin });
    if (bad.length) return { fits: false, unsupported: bad, font: 14, lines: [], yShift };
    if (EMOJI.has(t)) return { fits: true, big: t, font: 20, lines: [], yShift };
    const r = header && footer ? fitted(t, FONTS[20], 5, 0) || fitted(t, FONTS[14], 6, 0)
      : header ? fitted(t, FONTS[20], 5, 14) || fitted(t, FONTS[14], 7, 12)
      : footer ? fitted(t, FONTS[20], 5, -14) || fitted(t, FONTS[14], 7, -12)
      : fitted(t, FONTS[20], 8, 0) || fitted(t, FONTS[14], 8, 0);
    return r ? { fits: true, yShift, ...r } : { fits: false, font: 14, lines: [], yShift };
  }

  // Fit check of the backend and the pages: with room on top, as the sender's own pager shows it.
  // Whatever fits there also fits on the other pagers.
  // announce: an instant announcement, checked with header and footer, since operator pagers show
  // it with the circle's tag at the bottom.
  function fits(text, { admin = false, announce = false } = {}) {
    return layout(text, true, { admin, footer: announce }).fits;
  }

  // Draws the pager screen on a canvas. kind: 'message' (other pagers) | 'own' (sender's pager,
  // dot on top) | 'announce'. fits is always the strict check, so the preview shows the error
  // whenever sending would be refused. admin: the admin page, where the two circles are allowed.
  // circle { tag, color }: a message of another circle the device reads along in, drawn like
  // firmware showCircleMessage: text moved up, tag at the bottom and a thin ring in its colour
  // (no own dot). With an announcement: header, text in the middle, tag.
  // channel { tag, color } (Patch 79): a channel message, the same place for the text, at the
  // bottom the feed symbol and the tag in the channel's colour, no ring.
  // vault { state, seats } (Patch 134): a secret message, "text" is what may be read right now. Its cables
  // are lines on the edge, a letter whose cable is in has the colour of the cable (firmware v0.10.1).
  function render(canvas, { text = '', kind = 'message', admin = false, circle = null, channel = null, vault = null } = {}) {
    if (channel) circle = null;
    const strict = layout(text, true, { admin, footer: kind === 'announce' });
    const result = !strict.fits ? strict
      : (circle || channel) && kind !== 'announce' ? layout(text, false, { admin, footer: true })
      : kind === 'message' ? layout(text, false, { admin }) : strict;
    const scale = canvas.width / 240;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, 240, 240);
    ctx.save();
    ctx.beginPath();
    ctx.arc(120, 120, 120, 0, Math.PI * 2);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const font = (size) => `600 ${size}px "JetBrains Mono", ui-monospace, monospace`;

    if (!result.fits) {
      ctx.fillStyle = COLORS.error;
      ctx.font = font(14);
      ctx.fillText(result.unsupported ? T('Zeichen kann der') : T('Nachricht zu lang'), 120, 110);
      ctx.fillText(result.unsupported ? T('Pager nicht zeigen') : T('für das Display'), 120, 134);
    } else {
      ctx.fillStyle = COLORS.text;
      ctx.font = font(result.font);
      if (result.big) drawEmoji(ctx, result.big, 120 - EMOJI_PX.big / 2, 120 + result.yShift - EMOJI_PX.big / 2, EMOJI_PX.big);
      const cables = vault ? vaultSeats(vault) : [];
      const letters = cables.length && vault.state !== 'cracked' ? vaultLetters(text, cables, vault.state) : null;
      for (const l of result.lines) drawLine(ctx, l.text, l.y, FONTS[result.font], letters);
      for (const a of vaultArcs(cables, { lost: !!vault && vault.state === 'lost' })) drawArc(ctx, a);

      if (circle) {                  // another circle: its tag at the bottom, ring in its colour
        const color = circle.color || COLORS.foreign;
        if (circle.tag) {
          ctx.fillStyle = color;
          ctx.font = font(14);
          ctx.fillText(circle.tag, 120, FOOTER_Y);
        }
        if (kind !== 'announce' && !cables.length) {   // the edge belongs to the cables
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(120, 120, 118, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (channel) drawChannelTag(ctx, channel, font(14));
      if (kind === 'own' && !circle && !channel) {   // only marks the sender's own pager, no name
        ctx.fillStyle = COLORS.own;
        ctx.beginPath();
        ctx.arc(120, HEADER_Y, OWN_DOT_R, 0, Math.PI * 2);
        ctx.fill();
      }
      if (kind === 'announce') {    // amber header and ring, like showAnnouncement
        ctx.fillStyle = COLORS.announce;
        ctx.font = font(14);
        ctx.fillText(D('Durchsage'), 120, HEADER_Y);
        ctx.strokeStyle = COLORS.announce;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(120, 120, 117.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
    return { ...result, fits: strict.fits };
  }

  // Feed symbol and tag, centred together on the footer line (firmware: drawChannelTag)
  function drawChannelTag(ctx, channel, font) {
    const color = channel.color || COLORS.foreign;
    ctx.font = font;
    const tag = String(channel.tag || '');
    const tagW = tag ? ctx.measureText(tag).width : 0;
    const width = FEED_ICON.size + (tag ? FEED_ICON.gap + tagW : 0);
    const x = Math.round(120 - width / 2);
    const top = FOOTER_Y - FEED_ICON.size / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + FEED_ICON.dot.x, top + FEED_ICON.dot.y, FEED_ICON.dot.r, 0, Math.PI * 2);
    ctx.fill();
    for (const [r0, r1] of FEED_ICON.arcs) {
      ctx.beginPath();
      ctx.arc(x, top + FEED_ICON.size, r1, -Math.PI / 2, 0);
      ctx.arc(x, top + FEED_ICON.size, r0, 0, -Math.PI / 2, true);
      ctx.closePath();
      ctx.fill();
    }
    if (tag) {
      ctx.textAlign = 'left';
      ctx.fillText(tag, x + FEED_ICON.size + FEED_ICON.gap, FOOTER_Y);
      ctx.textAlign = 'center';
    }
  }

  // ---------- Emoji pictures (browser only) ----------
  // Where the pictures are: the pages of the Function App use /api/assets/, the Home Assistant
  // card (repo circlecast-ha) serves its own copy and calls setAssetBase before loadEmojis
  let assetBase = '/api/assets/';
  function setAssetBase(base) { assetBase = String(base).replace(/\/?$/, '/'); }
  const images = new Map();
  // Loads the pictures once; onLoad redraws the preview when they are there
  function loadEmojis(onLoad) {
    if (typeof Image === 'undefined' || images.size) return;
    for (const e of EMOJIS) {
      const img = new Image();
      img.onload = () => onLoad && onLoad();
      img.src = assetBase + 'emoji-' + e.name + '.svg';
      images.set(e.char, img);
    }
  }

  function drawEmoji(ctx, ch, x, y, px) {
    const img = images.get(ch);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, x, y, px, px);
  }

  // One line centered at x = 120, emojis as pictures in a cell two characters wide (like drawLineE)
  // ---------- Secret messages (backend/src/lib/vault.js vaultView) ----------
  const VAULT = { noise: '#8f8c82', ash: '#5c5a52', r: 116, width: 5, gap: 10, stub: 10 };
  // "2:00B6E7:1,4:FF699C:0" -> [{ at, color, plug }], plug: 0 open, 1 right, 2 burnt
  const vaultSeats = (vault) => String(vault.seats || '').split(',').map((s) => s.match(/^(\d{1,2}):([0-9A-F]{6}):([012])$/i)).filter(Boolean)
    .map((m) => ({ at: Number(m[1]), color: '#' + m[2], plug: Number(m[3]) }));
  // Gives every letter its colour, in the order they are drawn. The i-th one that is no space belongs
  // to the cable i % n; a hyphen the layout put in at the end of a line belongs to none.
  function vaultLetters(text, cables, state) {
    const all = [...normalize(text)].filter((ch) => ch !== ' ' && ch !== '\n');
    let i = 0;
    return (ch) => {
      if (ch === ' ' || ch !== all[i]) return VAULT.noise;
      const c = cables[i++ % cables.length];
      return state === 'open' && c.plug === 1 ? c.color : VAULT.noise;
    };
  }
  // The edge is shared out equally, clockwise from the top in the order of the places (Patch 140).
  // A cable that is in fills its part, an open one only shows the start of it; burnt, or all of them
  // once it is lost: the start in ash. -> [{ from, to, color }] in degrees, 0 = right, clockwise.
  // gap: free degrees between two parts, stub: degrees an open one shows
  function vaultArcs(cables, { lost = false, gap = VAULT.gap, stub = VAULT.stub } = {}) {
    const part = 360 / cables.length;
    return cables.map((c, i) => {
      const rank = cables.filter((o, j) => o.at < c.at || (o.at === c.at && j < i)).length;
      const from = 270 + part * rank + gap / 2;
      const ash = lost || c.plug === 2;
      return { from, to: from + (!ash && c.plug === 1 ? part - gap : stub), color: ash ? VAULT.ash : c.color };
    });
  }
  function drawArc(ctx, { from, to, color }) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = VAULT.width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(120, 120, VAULT.r, from * Math.PI / 180, to * Math.PI / 180);
    ctx.stroke();
    ctx.restore();
  }

  function drawLine(ctx, text, y, font, colorOf = null) {
    if (!colorOf && ![...text].some((ch) => EMOJI.has(ch))) { ctx.fillText(text, 120, y); return; }
    let x = 120 - Math.trunc(width(text, font) / 2);
    const px = EMOJI_PX[font.size];
    ctx.textAlign = 'left';
    for (const ch of text) {
      if (colorOf) ctx.fillStyle = colorOf(ch);
      if (EMOJI.has(ch)) drawEmoji(ctx, ch, x + (2 * font.advance - px) / 2, y - Math.trunc(px / 2), px);
      else ctx.fillText(ch, x, y);
      x += cells(ch) * font.advance;
    }
    ctx.textAlign = 'center';
  }

  // Emoji button in the corner of a textarea. A tap opens a small floating panel with the
  // emojis above the text (two rows); a tap on one inserts it at the cursor and closes the panel.
  // The panel floats over the page, so nothing below it moves. onInput runs after inserting.
  const SMILEY = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" '
    + 'stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8"/>'
    + '<circle cx="9" cy="10" r=".6" fill="currentColor"/><circle cx="15" cy="10" r=".6" fill="currentColor"/></svg>';
  const PICKER_CSS = '.emoji-wrap{position:relative}'
    + '.emoji-wrap textarea{padding-right:48px}'
    + '.emoji-toggle{position:absolute;right:6px;bottom:8px;width:38px;height:38px;padding:0;display:flex;align-items:center;'
    + 'justify-content:center;border:0;border-radius:10px;background:transparent;color:var(--muted);cursor:pointer}'
    + '.emoji-toggle[aria-expanded="true"]{color:var(--teal);background:var(--teal-bg)}'
    + '.emoji-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:5;display:grid;grid-template-columns:repeat(var(--cols),44px);gap:4px;padding:6px;'
    + 'background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,.35)}'
    + '.emoji-pop[hidden]{display:none}'
    + '.emoji-pop button{width:44px;height:44px;padding:0;display:flex;align-items:center;justify-content:center;'
    + 'border:0;border-radius:10px;background:transparent;cursor:pointer}'
    + '.emoji-pop button:hover,.emoji-pop button:focus-visible{background:var(--teal-bg)}'
    + '.emoji-pop .emoji-admin{grid-column:6;position:relative;margin-left:8px}'
    + '.emoji-pop .emoji-admin::before{content:"";position:absolute;left:-7px;top:6px;bottom:6px;border-left:1px solid var(--line)}';

  // Two rows: the ten for everyone in five columns. admin: the admin page also offers the two
  // circles, one below the other in a sixth column behind a thin line (Client Circle on top).
  function emojiPicker(textarea, onInput, { admin = false } = {}) {
    const offered = emojisFor(admin);
    if (!document.getElementById('emoji-picker-css')) {
      const style = document.createElement('style');
      style.id = 'emoji-picker-css';
      style.textContent = PICKER_CSS;
      document.head.append(style);
    }
    const wrap = document.createElement('div');
    wrap.className = 'emoji-wrap';
    textarea.replaceWith(wrap);
    wrap.append(textarea);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'emoji-toggle';
    toggle.innerHTML = SMILEY;
    toggle.setAttribute('aria-label', T('Emoji einfügen'));
    toggle.setAttribute('aria-expanded', 'false');
    const pop = document.createElement('div');
    pop.className = 'emoji-pop';
    pop.setAttribute('role', 'group');
    pop.setAttribute('aria-label', T('Emojis'));
    pop.hidden = true;
    wrap.append(toggle, pop);

    const setOpen = (open) => {
      pop.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    const keepFocus = (ev) => ev.preventDefault();     // the keyboard stays open while picking
    toggle.addEventListener('pointerdown', keepFocus);
    toggle.addEventListener('click', () => setOpen(pop.hidden));

    pop.style.setProperty('--cols', '5');
    if (admin) pop.style.gridTemplateColumns = 'repeat(5,44px) 52px';   // the sixth column holds the circles and the line
    let adminRow = 0;
    for (const e of offered) {
      const b = document.createElement('button');
      b.type = 'button';
      if (e.admin) {
        b.className = 'emoji-admin';
        b.style.gridRow = String(++adminRow);   // placed first by the grid, the ten fill around them
      }
      b.title = e.label;
      b.setAttribute('aria-label', e.label);
      const img = document.createElement('img');
      img.src = assetBase + 'emoji-' + e.name + '.svg';
      img.alt = '';
      img.width = img.height = 28;
      b.append(img);
      b.addEventListener('pointerdown', keepFocus);
      b.addEventListener('click', () => {
        const start = textarea.selectionStart ?? textarea.value.length;
        const shown = NEEDS_VS16.has(e.char) ? e.char + '\uFE0F' : e.char;
        textarea.setRangeText(shown, start, textarea.selectionEnd ?? start, 'end');
        setOpen(false);
        if (onInput) onInput();
      });
      pop.append(b);
    }
    // Tap anywhere else or Escape closes it
    document.addEventListener('pointerdown', (ev) => { if (!wrap.contains(ev.target)) setOpen(false); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') setOpen(false); });
  }

  // ---------- Standby during the quiet hours (Patch 74) ----------
  // Any of logo, clock, date and countdown. The logo is the ring along the edge; the text elements
  // are stacked in the middle, in the order clock, date, countdown (value line "noch 12 Tage" in
  // 20 px, under it the label in 14 px). One row per combination of text elements, key = bits
  // clock 1, date 2, countdown 4; numbers are the centre line (y) of each element and the
  // largest clock font. The firmware builds its table from this very block
  // (firmware/tools/standby_layout.py reads what is between the markers), so it must stay JSON.
  const STANDBY_LAYOUT = /* standby-layout:begin */ {
    "1": { "clock": 120, "clockFont": 48 },
    "2": { "date": 120 },
    "3": { "clock": 108, "date": 152, "clockFont": 48 },
    "4": { "value": 112, "label": 138 },
    "5": { "clock": 100, "value": 148, "label": 172, "clockFont": 48 },
    "6": { "date": 104, "value": 136, "label": 160 },
    "7": { "clock": 90, "date": 120, "value": 148, "label": 172, "clockFont": 32 }
  } /* standby-layout:end */;
  const COUNTDOWN_LABEL_MAX = 12;   // fits the bottom line inside the logo ring (14 px font, 8 px per character)
  const COUNTDOWN_MAX_DAYS = 999;   // "noch 999 Tage" is the longest value line

  // Row for the chosen elements: parts = array of 'clock' | 'date' | 'countdown' (others ignored), or null
  function standbyLayout(parts) {
    const key = (parts.includes('clock') ? 1 : 0) + (parts.includes('date') ? 2 : 0) + (parts.includes('countdown') ? 4 : 0);
    return STANDBY_LAYOUT[key] || null;
  }

  // Days from the day of "now" in Europe/Berlin to the date "YYYY-MM-DD" (negative = past), or null
  function daysUntil(date, now = new Date()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m) return null;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now).map((x) => [x.type, x.value]));
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(+p.year, +p.month - 1, +p.day)) / 86400000);
  }

  // Value line of the countdown, as on the pager (firmware lib/standby_logic/countdown.cpp); null = past
  // say: I18n.t for a line in the page around the display
  function countdownText(days, say = D) {
    if (days === null || days < 0) return null;
    if (days === 0) return say('heute');
    if (days === 1) return say('noch 1 Tag');
    return say('noch {0} Tage', Math.min(days, COUNTDOWN_MAX_DAYS));
  }

  return { vaultSeats, vaultArcs, drawArc, STANDBY_LAYOUT, COUNTDOWN_LABEL_MAX, COUNTDOWN_MAX_DAYS, standbyLayout, daysUntil, countdownText,
    EMOJIS, CIRCLE_COLORS, TAG_MAX, FEED_ICON, emojisFor, normalize, length, unsupported, letterHint, emojiOnly, layout, fits, render, setAssetBase, loadEmojis, emojiPicker };
});
