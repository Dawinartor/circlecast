// Text layout of the round pager display, shared by the backend (fit check) and the
// send/admin pages (live preview). Mirrors firmware/src/display.cpp: every line gets as
// much width as the circle allows at its height, long words are hyphenated, and the text
// falls back from 20 px to 14 px. Font metrics are those of the JetBrains Mono VLW fonts.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CircleLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const FONTS = {
    20: { size: 20, advance: 12, height: 27 },
    14: { size: 14, advance: 8, height: 20 },
  };
  const RADIUS = 116;            // display radius 120 minus margin
  const HEADER_Y = 30;           // sender name line
  const COLORS = { text: '#ffffff', sender: '#7b7d7b', own: '#1d9e75', announce: '#ef9f27', error: '#ff0000' };

  // Same cleanup as the backend: single spaces, at most one empty line, no blanks at line ends
  function normalize(text) {
    return String(text ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const length = (text) => [...text].length;
  const width = (text, font) => length(text) * font.advance;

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
          const fit = Math.floor(cap / font.advance) - 1;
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

  // Layout of a circle message with a sender line on top (showMessageFrom / showAnnouncement)
  function layout(text) {
    const t = normalize(text);
    if (!t) return { fits: true, empty: true, font: 20, lines: [] };
    const r = fitted(t, FONTS[20], 5, 14) || fitted(t, FONTS[14], 7, 12);
    return r ? { fits: true, ...r } : { fits: false, font: 14, lines: [] };
  }

  function fits(text) {
    return layout(text).fits;
  }

  // Draws the pager screen on a canvas. kind: 'message' | 'own' | 'announce'
  function render(canvas, { from = '', text = '', kind = 'message' } = {}) {
    const result = layout(text);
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
      ctx.fillText('Nachricht zu lang', 120, 110);
      ctx.fillText('für das Display', 120, 134);
    } else {
      ctx.fillStyle = COLORS.text;
      ctx.font = font(result.font);
      for (const l of result.lines) ctx.fillText(l.text, 120, l.y);

      // Sender line, shortened like the firmware does
      const header = kind === 'announce' ? 'Durchsage' : from;
      const color = kind === 'announce' ? COLORS.announce : kind === 'own' ? COLORS.own : COLORS.sender;
      const dot = kind === 'own' ? 10 : 0;
      const maxW = chordWidth(HEADER_Y - 120, FONTS[14].height / 2) - dot;
      let name = header;
      if (width(name, FONTS[14]) > maxW) {
        const chars = [...header];
        let cut = chars.length;
        while (cut > 0 && (cut + 1) * FONTS[14].advance > maxW) cut--;
        name = chars.slice(0, cut).join('') + '…';
      }
      ctx.fillStyle = color;
      ctx.font = font(14);
      const x = 120 + dot / 2;
      ctx.fillText(name, x, HEADER_Y);
      if (kind === 'own') {
        ctx.beginPath();
        ctx.arc(x - width(name, FONTS[14]) / 2 - 7, HEADER_Y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      if (kind === 'announce') {
        ctx.strokeStyle = COLORS.announce;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(120, 120, 117.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
    return result;
  }

  return { normalize, length, layout, fits, render };
});
