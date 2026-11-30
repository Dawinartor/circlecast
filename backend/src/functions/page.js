// GET /api/compose  Send page for the phone. The send QR on the pager points to
// /api/compose#<deviceId>.<token>. The token sits behind the '#', so it never reaches the server logs.
const { app } = require('@azure/functions');

const PAGE = `<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#111111">
<title>CircleCast – Nachricht senden</title>
<link rel="icon" type="image/png" href="/api/assets/favicon-32.png">
<link rel="apple-touch-icon" href="/api/assets/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="CircleCast">
<meta name="apple-mobile-web-app-capable" content="yes">
<link rel="preload" href="/api/assets/JetBrainsMono-SemiBold.woff2" as="font" type="font/woff2" crossorigin>
<script src="/api/assets/circle-layout.js?v=1"></script>
<style>
@font-face{font-family:"JetBrains Mono";font-weight:600;font-display:swap;src:url(/api/assets/JetBrainsMono-SemiBold.woff2) format("woff2")}
:root{color-scheme:light dark;--bg:#111;--fg:#eee;--muted:#9a9a9a;--card:#1c1c1c;--line:#333;--accent:#2b6cb0;--warn:#b7791f;--err:#c53030}
@media (prefers-color-scheme:light){:root{--bg:#f6f5f2;--fg:#1f2328;--muted:#656d76;--card:#fff;--line:#ddd}}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:440px;margin:0 auto;padding:24px 16px}
h1{font-size:22px;margin:0 0 4px}
.sub{color:var(--muted);margin:0 0 20px}
textarea{width:100%;height:120px;padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:16px/1.4 ui-monospace,monospace;resize:none}
.row{display:flex;justify-content:space-between;align-items:center;margin:8px 0 16px;color:var(--muted);font-size:14px}
.over{color:var(--err);font-weight:600}
button{width:100%;padding:14px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-size:17px;font-weight:600}
button:disabled{opacity:.45}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:16px;font-size:15px}
.card b{display:block;margin-bottom:4px}
.msg{padding:10px 12px;border-radius:8px;margin-top:16px}
.ok{background:#22543d;color:#fff}.bad{background:var(--err);color:#fff}
.hidden{display:none}
.preview{text-align:center;margin:0 0 16px}
.preview canvas{width:200px;height:200px}
.preview span{display:block;color:var(--muted);font-size:13px}
</style></head><body><main>
<h1>Pager</h1>
<p class="sub" id="who">Verbinde …</p>
<div id="form" class="hidden">
  <textarea id="text" placeholder="Nachricht an die Runde" autocomplete="off"></textarea>
  <div class="row"><span id="limit"></span><span id="count">0/75</span></div>
  <div class="preview"><canvas id="preview" width="400" height="400"></canvas><span id="previewNote">So sehen es die anderen</span></div>
  <button id="send">Senden</button>
</div>
<div id="feedback" class="msg hidden"></div>
<div class="card" id="queue"></div>
</main>
<script>
const [device, token] = decodeURIComponent(location.hash.slice(1)).split('.');
const $ = (id) => document.getElementById(id);
let state = null;

const time = (iso) => new Date(iso).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
const day = (iso) => {
  const d = new Date(iso), today = new Date();
  const fmt = (x) => x.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
  return fmt(d) === fmt(today) ? 'heute' : 'am ' + d.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long' });
};
const chars = (s) => CircleLayout.length(CircleLayout.normalize(s));
if (document.fonts) document.fonts.ready.then(() => render());   // redraw the preview in the real font

function feedback(text, ok) {
  const f = $('feedback');
  f.textContent = text;
  f.className = 'msg ' + (ok ? 'ok' : 'bad');
}

function render() {
  if (!state) return;
  const r = state.rules;
  $('who').textContent = 'Du sendest als ' + state.name;
  $('form').classList.remove('hidden');
  $('limit').textContent = state.remainingToday === 1 ? 'Heute noch 1 Nachricht' : 'Heute noch ' + state.remainingToday + ' Nachrichten';
  const n = chars($('text').value);
  const preview = CircleLayout.render($('preview'), { from: state.name, text: $('text').value });
  $('previewNote').textContent = preview.fits ? 'So sehen es die anderen' : 'Passt so nicht aufs Display, bitte kürzer fassen';
  $('previewNote').className = preview.fits ? '' : 'over';
  $('count').textContent = n + '/' + r.maxLength;
  $('count').className = n > r.maxLength ? 'over' : '';
  $('send').disabled = !n || n > r.maxLength || !preview.fits || state.waitingCount >= r.maxWaiting || state.remainingToday <= 0;

  const q = $('queue');
  q.replaceChildren();
  const title = document.createElement('b');
  const line = document.createElement('span');
  if (state.waiting) {
    title.textContent = 'Deine Nachricht wartet (Platz ' + state.waiting.position + ')';
    line.textContent = '„' + state.waiting.text + '“ erscheint ' + day(state.waiting.eta) + ' gegen ' + time(state.waiting.eta) + ' Uhr.';
  } else {
    title.textContent = state.queueLength ? state.queueLength + ' Nachricht(en) in der Warteschlange' : 'Warteschlange leer';
    const gap = r.gapMinutes % 60 === 0 ? (r.gapMinutes === 60 ? '1 Stunde' : (r.gapMinutes / 60) + ' Stunden') : r.gapMinutes + ' Minuten';
    const quiet = r.quietFrom === r.quietUntil ? '' : ', nachts (' + r.quietFrom + '–' + r.quietUntil + ' Uhr) ist Pause';
    line.textContent = 'Eine neue Nachricht erscheint ' + day(state.nextFreeSlot) + ' gegen ' + time(state.nextFreeSlot) + ' Uhr. Zwischen zwei Nachrichten liegt mindestens ' + gap + quiet + '.';
  }
  q.append(title, line);
}

async function api(path, extra) {
  const res = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device, token, ...extra }) });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function load() {
  if (!device || !token) { $('who').textContent = 'Kein Sende-Link. Bitte den QR-Code am Pager scannen.'; return; }
  const { res, data } = await api('status');
  if (!res.ok) { $('who').textContent = data.error || 'Fehler beim Laden.'; return; }
  state = data;
  render();
}

$('text').addEventListener('input', render);
$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  const { res, data } = await api('send', { text: $('text').value });
  if (data.status) state = data.status;
  if (res.ok) { $('text').value = ''; feedback('Gesendet. Deine Nachricht steht in der Warteschlange.', true); }
  else feedback(data.error || 'Senden fehlgeschlagen.', false);
  render();
});

load();
setInterval(load, 60000);
</script></body></html>`;

app.http('page', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'compose',
  handler: async () => ({
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
    body: PAGE,
  }),
});
