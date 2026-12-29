// The round display as the pager shows it, on a canvas (Patch 92; before only in the app):
// announcement, standby in the quiet hours, a picture, the newest message, or the logo.
// Used by the app (web/app/app.js) and the "Pager" tab of the pager's send page (functions/page.js).
// Text and layout come from circle-layout.js; the standby uses its table like the firmware
// (firmware/src/standby.cpp), with the pager's clock and date formats.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const TZ = 'Europe/Berlin';
  const MUTED = '#9a978e';
  const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];

  // Year, month, day, weekday, hour, minute, second in Berlin
  function berlin(date = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((x) => [x.type, x.value]));
    return { year: +p.year, month: +p.month, day: +p.day, wday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hour: +p.hour, minute: +p.minute, second: +p.second };
  }
  const two = (n) => String(n).padStart(2, '0');

  // Like the firmware: "24h" 14:05, "24h-seconds" 14:05:30, "12h" 2:05 PM
  function clockText(t, format) {
    if (format === '12h') return (t.hour % 12 || 12) + ':' + two(t.minute) + ' ' + (t.hour < 12 ? 'AM' : 'PM');
    if (format === '24h-seconds') return two(t.hour) + ':' + two(t.minute) + ':' + two(t.second);
    return two(t.hour) + ':' + two(t.minute);
  }
  // "short" 24.12., "weekday" Do, 24. Dez., "full" 24.12.2026
  function dateText(t, format) {
    if (format === 'short') return two(t.day) + '.' + two(t.month) + '.';
    if (format === 'weekday') return WEEKDAYS[t.wday] + ', ' + t.day + '. ' + MONTHS[t.month - 1];
    return two(t.day) + '.' + two(t.month) + '.' + t.year;
  }

  // Quiet hours from the status settings ({ quietFrom, quietUntil }); equal = switched off
  function isQuiet(settings, date = new Date()) {
    if (!settings || settings.quietFrom === settings.quietUntil) return false;
    const { hour } = berlin(date);
    const { quietFrom: from, quietUntil: until } = settings;
    return from > until ? hour >= from || hour < until : hour >= from && hour < until;
  }

  // Black round screen, 240 × 240 units like the pager, whatever size the canvas has
  function blank(canvas) {
    const ctx = canvas.getContext('2d');
    const s = canvas.width / 240;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.clearRect(0, 0, 240, 240);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(120, 120, 120, 0, Math.PI * 2);
    ctx.fill();
    return ctx;
  }

  // The CircleCast logo (ring of dots, the sender in amber), like on the pager
  function drawLogo(ctx, cx, cy, size, color = '#1D9E75') {
    const k = size / 240;
    const at = (x, y) => [cx + (x - 120) * k, cy + (y - 120) * k];
    ctx.strokeStyle = color;
    ctx.lineWidth = 7 * k;
    ctx.beginPath();
    ctx.arc(cx, cy, 96 * k, 0, Math.PI * 2);
    ctx.stroke();
    const dots = [[72, 36.86, 22, '#EF9F27'], [168, 36.86, 16], [216, 120, 16], [168, 203.14, 16], [72, 203.14, 16], [24, 120, 16]];
    for (const [x, y, r, c] of dots) {
      ctx.fillStyle = c || color;
      ctx.beginPath();
      ctx.arc(...at(x, y), r * k, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Standby (Patch 74): the logo as the ring along the edge, clock, date and the circle's
  // countdown laid out by the same table as the firmware. parts: logo, clock, date, countdown;
  // countdown: { label, date } or null; clock/date: the pager's formats (app: the defaults)
  function drawStandby(canvas, { parts = ['logo', 'clock'], countdown = null, clock = '24h', date = 'full' } = {}) {
    const L = root.CircleLayout;
    const ctx = blank(canvas);
    const now = new Date();
    const t = berlin(now);
    const value = countdown ? L.countdownText(L.daysUntil(countdown.date, now)) : null;
    const shown = parts.filter((p) => p !== 'countdown' || value);
    if (parts.includes('logo')) drawLogo(ctx, 120, 120, 240);
    const row = L.standbyLayout(shown);
    if (!row) return;
    const line = (text, y, size, color) => {
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + size + 'px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(text, 120, y);
    };
    if (row.clock) {
      // The largest size that fits like on the pager: smaller for the longer formats
      const text = clockText(t, clock);
      const maxW = parts.includes('logo') ? 156 : 200;
      let size = row.clockFont === 48 ? 40 : 28;
      ctx.font = '600 ' + size + 'px "JetBrains Mono", ui-monospace, monospace';
      if (size === 40 && ctx.measureText(text).width > maxW) size = 28;
      line(text, row.clock, size, '#fff');
    }
    if (row.date) line(dateText(t, date), row.date, 18, row.clock || row.value ? MUTED : '#fff');
    if (row.value) {
      line(value, row.value, 18, '#fff');
      line(countdown.label, row.label, 13, MUTED);
    }
  }

  // One display on a canvas. authHeader(): the "Authorization" value for GET /api/device/image.
  // onChange(): a picture finished loading (or failed), draw again.
  function create(canvas, { authHeader, onChange }) {
    // A picture (Patch 93): fetched once, kept until another one is the newest. Never stored.
    let picture = null;   // { ref, img, failed }
    async function loadPicture(ref) {
      const mine = { ref, img: null, failed: false };
      picture = mine;
      try {
        const res = await fetch('/api/device/image?id=' + encodeURIComponent(ref), { cache: 'no-store', headers: { Authorization: authHeader() } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const url = URL.createObjectURL(await res.blob());
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          mine.img = img;
        } finally { URL.revokeObjectURL(url); }
      } catch { mine.failed = true; }
      if (picture === mine && onChange) onChange();
    }
    // Fills the round display; from another circle with the thin ring in its colour
    function drawPicture(msg) {
      const ctx = blank(canvas);
      if (!picture || picture.ref !== msg.image) { loadPicture(msg.image); return T('Bild wird geladen …'); }
      if (!picture.img) return picture.failed ? T('Das Bild lässt sich gerade nicht laden. Tippen zum Wiederholen.') : T('Bild wird geladen …');
      ctx.save();
      ctx.beginPath(); ctx.arc(120, 120, 120, 0, Math.PI * 2); ctx.clip();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(picture.img, 0, 0, 240, 240);
      if (msg.circle && msg.circle.color) {
        ctx.strokeStyle = msg.circle.color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(120, 120, 118, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
      return '';
    }
    canvas.addEventListener('click', () => { if (picture && picture.failed) { picture = null; if (onChange) onChange(); } });

    // The preview of the standby, also outside the quiet hours (Patch 98): draws every second until
    // the time is up, then onEnd(). An announcement goes first, like on the pager.
    let previewUntil = 0;
    let previewTimer = null;
    const previewLeft = () => Math.max(0, Math.ceil((previewUntil - Date.now()) / 1000));
    function preview(seconds, onEnd) {
      previewUntil = Date.now() + seconds * 1000;
      clearInterval(previewTimer);
      previewTimer = setInterval(() => {
        const over = Date.now() >= previewUntil;
        if (over) { clearInterval(previewTimer); previewUntil = 0; }
        if (onChange) onChange();
        if (over && onEnd) onEnd();
      }, 1000);
      if (onChange) onChange();
    }

    // latest: GET /api/device/latest; settings: { quietFrom, quietUntil }; standby: options of
    // drawStandby. Returns the hint under the display ('' = none).
    function draw({ latest, settings, standby }) {
      const announce = latest && latest.announce && Date.parse(latest.announce.until) > Date.now() ? latest.announce : null;
      const msg = latest && latest.message;
      if (announce) {
        root.CircleLayout.render(canvas, { text: announce.text, kind: 'announce', circle: announce.circle || null });
        return '';
      }
      if (previewLeft()) {
        drawStandby(canvas, standby);
        return T('Vorschau der Nachtruhe, noch {0} s', previewLeft());
      }
      if (isQuiet(settings)) {
        drawStandby(canvas, standby);
        return T('Nachtruhe – neue Nachrichten kommen danach');
      }
      if (msg && msg.image) return drawPicture(msg);
      if (msg) {
        // From a circle it reads along in: tag and colour of that circle; a channel: feed symbol
        root.CircleLayout.render(canvas, { text: msg.text, kind: msg.own ? 'own' : 'message', circle: msg.circle || null, channel: msg.channel || null, vault: msg.vault || null });
        return '';
      }
      drawLogo(blank(canvas), 120, 120, 200);
      return '';
    }
    return { draw, preview };
  }

  root.PagerDisplay = { create, drawStandby, drawLogo, blank, isQuiet, clockText, dateText, berlin };
})(typeof self !== 'undefined' ? self : this);
