// GET /api/compose and /api/s  Send page for the phone. The send QR on the pager points to
// /api/s#<deviceId>.<token> (firmware v0.6.0 on, before /api/compose#…). The token sits behind
// the '#', so it never reaches the server logs.
// The same page opens a guest send link (/api/compose#guest-<id>.<token>, lib/guests.js):
// only sending, no settings tab.
// An operator pager's link from the operator page adds "&k=<operator key>" (Patch 88/89): the page
// sends it in the header x-operator-key. Then "@" as the first character chooses the circles
// (web/shared/send-choice.js). The key stays in the address (Patch 89b): an iPhone's home screen
// app keeps only the address, not what the page stored in Safari. Like the send token it sits
// behind the "#", so it never reaches a server.
// "Pager" tab (Patch 92): the round display as the pager shows it (GET /api/device/latest with the
// send token in the header) and, if switched on in the settings, notifications like the app's
// (service worker /api/assets/pager-sw.js). Opened from the home screen the page starts there,
// from the QR code in the browser on "Senden". Guests have neither.
// New look (Patch 95, web/shared/shell.js) while the add-on "ui" is on in the circle: the same bar
// and "Mehr" as in the app. Guests keep the plain page.
// "Text | Bild" on top (Patch 93) only where the add-on pictures is on: the photo is cropped in the
// browser (web/shared/image-editor.js), only the 240 x 240 JPEG is sent.
const { app } = require('@azure/functions');
const { htmlHeaders } = require('../lib/security');

const PAGE = `<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b0b0b">
<title>CircleCast – Nachricht senden</title>
<link rel="icon" type="image/png" href="/api/assets/favicon-32.png">
<link rel="apple-touch-icon" href="/api/assets/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="CircleCast">
<meta name="apple-mobile-web-app-capable" content="yes">
<link rel="preload" href="/api/assets/JetBrainsMono-SemiBold.woff2" as="font" type="font/woff2" crossorigin>
<script src="/api/assets/circle-layout.js?v=8"></script>
<script src="/api/assets/send-choice.js?v=5"></script>
<script src="/api/assets/target-picker.js?v=3"></script>
<script src="/api/assets/composer.js?v=1"></script>
<script src="/api/assets/pager-display.js?v=2"></script>
<script src="/api/assets/tips.js?v=11"></script>
<script src="/api/assets/tip-sheet.js?v=13"></script>
<script src="/api/assets/orbits.js?v=2"></script>
<script src="/api/assets/shell.js?v=4"></script>
<script src="/api/assets/help.js?v=2"></script>
<script src="/api/assets/circles.js?v=1"></script>
<script src="/api/assets/image-crop.js?v=1"></script>
<script src="/api/assets/image-editor.js?v=2"></script>
<style>
/* The CircleCast emojis (Twemoji) in the text, instead of the phone's own (only for these characters) */
@font-face{font-family:"CircleCast Emoji";font-display:swap;src:url(/api/assets/CircleCastEmoji.woff2) format("woff2");unicode-range:U+2600,U+2615,U+2764,U+2B55,U+E000,U+FE0F,U+1F338,U+1F355,U+1F389,U+1F4D6,U+1F602,U+1F62D,U+1F6A8}
@font-face{font-family:"JetBrains Mono";font-weight:600;font-display:swap;src:url(/api/assets/JetBrainsMono-SemiBold.woff2) format("woff2")}
:root{color-scheme:light dark;--bg:#0b0b0b;--fg:#f1efe8;--muted:#9a978e;--soft:#c8c5bc;--card:#1a1a19;--line:#2c2c2a;--teal:#1d9e75;--teal-fg:#3fbf93;--teal-bg:#0f3b2e;--amber:#ef9f27;--err:#e24b4a;--err-bg:#3a1515}
@media (prefers-color-scheme:light){:root{--bg:#f6f5f2;--fg:#1f1f1d;--muted:#6b6962;--soft:#4a4843;--card:#fff;--line:#e2e0d8;--teal-fg:#13795a;--teal-bg:#e1f5ee;--err-bg:#fcebeb;--idea-fg:#5f3fb0;--idea-bg:#ede6fb}}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,sans-serif;background:var(--bg);color:var(--fg);line-height:1.45}
main{max-width:440px;margin:0 auto;padding:20px 16px 40px}
header{display:flex;align-items:center;gap:12px;margin-bottom:6px}
header svg{flex:none}
h1{font-size:22px;margin:0}
h2{font-size:16px;margin:0 0 10px}
.sub{color:var(--muted);margin:0;font-size:14px}
.sub b{color:var(--fg)}
#tabs{display:flex;border-bottom:1px solid var(--line);margin:12px -16px 20px;padding:0 16px}
#tabs button{flex:1;background:transparent;border:0;border-bottom:2px solid transparent;border-radius:0;color:var(--muted);padding:12px 6px 10px;font-size:15px;font-weight:600;cursor:pointer}
#tabs button[aria-selected="true"]{color:var(--fg);border-bottom-color:var(--fg)}
#tabs button[data-tab="send"][aria-selected="true"]{color:var(--teal-fg);border-bottom-color:var(--teal)}
textarea{width:100%;height:110px;padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:16px/1.4 "CircleCast Emoji",ui-monospace,monospace;resize:none}
.row{display:flex;justify-content:space-between;align-items:center;margin:8px 0 16px;color:var(--muted);font-size:14px}
.badge{font-size:12px;padding:1px 8px;border-radius:99px;background:var(--teal-bg);color:var(--teal-fg);font-weight:600}
.over{color:var(--err);font-weight:600}
.primary{width:100%;padding:14px;border:0;border-radius:10px;background:var(--teal);color:#fff;font-size:17px;font-weight:600;cursor:pointer}
.primary:disabled{opacity:.45;cursor:default}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:16px;font-size:15px}
.card.mine{background:var(--teal-bg);border-color:var(--teal)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--teal);flex:none;display:inline-block}
.dot.off{background:transparent;border:2px solid var(--muted)}
#infoState{display:flex;align-items:center;gap:8px}
.line{display:flex;align-items:center;gap:8px}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px}
.head b{color:var(--teal-fg)}
.place{font-size:13px;font-weight:600;padding:4px 10px;min-height:32px;border-radius:99px;white-space:nowrap;cursor:pointer;background:transparent;color:var(--muted);border:1px solid var(--line)}
.place[aria-pressed="true"]{background:var(--teal);color:#fff;border-color:var(--teal)}
.quote{color:var(--soft);font-family:"CircleCast Emoji",system-ui,sans-serif}
.msg{padding:10px 12px;border-radius:10px;margin-top:16px;font-size:14px}
.ok{background:var(--teal-bg);color:var(--teal-fg)}.bad{background:var(--err-bg);color:var(--err)}
.hidden{display:none!important}
.preview{text-align:center;margin:0 0 16px}
.preview canvas{width:200px;height:200px}
.preview span{display:block;color:var(--muted);font-size:13px}
.panel{display:flex;flex-direction:column;gap:14px}
.panel .card{margin-top:0}
.fold{width:100%;display:flex;align-items:center;gap:12px;padding:0;background:transparent;border:0;color:var(--fg);text-align:left;cursor:pointer;font:inherit}
.fold svg{flex:none;transition:transform .15s}
.fold[aria-expanded="true"] svg{transform:rotate(90deg)}
.fold small{display:block;color:var(--muted);font-size:13px}
.fold strong{font-size:16px}
.slider{display:flex;align-items:center;gap:12px;margin-top:10px}
.slider input{flex:1;height:44px;margin:0;accent-color:var(--teal)}
.slider output{width:52px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
.hint{margin:4px 0 0;color:var(--muted);font-size:13px}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:8px 16px;font-size:14px}
dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}
.mono{font-family:ui-monospace,monospace;font-size:13px;color:var(--soft)}
.sr{position:absolute;left:-9999px}
.choice{display:flex;gap:6px;margin-top:8px}
.choice label{flex:1;position:relative;text-align:center;padding:10px 4px;border:1px solid var(--line);border-radius:10px;font-size:14px;cursor:pointer;color:var(--soft)}
.choice input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
.choice label:has(input:checked){border-color:var(--teal);color:var(--teal-fg);font-weight:600;background:var(--teal-bg)}
.choice label.imp:has(input:checked){border-color:var(--amber);color:var(--amber);background:#3b2a0c}
.choice label:has(input:disabled){opacity:.45;cursor:default}
.choice.mono label{font-family:ui-monospace,monospace}
.choice.small label{font-size:13px;padding:10px 2px;white-space:nowrap}
.chan{margin-top:12px}
.chan+.chan{border-top:1px solid var(--line);padding-top:12px}
.chan-head{display:flex;align-items:center;gap:8px;font-size:15px}
.chan-tag{font-family:"JetBrains Mono",ui-monospace,monospace;font-weight:600;font-size:12px;padding:2px 7px;border-radius:6px;border:1px solid currentColor}
.chan-type{color:var(--muted);font-size:13px;margin-left:auto}
.label{margin:14px 0 0;color:var(--muted);font-size:13px}
.card.corner{position:relative}
.card.corner .fold{padding-right:44px}
.peek{position:absolute;top:10px;right:10px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;font:600 13px ui-monospace,monospace;font-variant-numeric:tabular-nums}
.peek[aria-pressed="true"]{border-color:var(--teal);color:var(--teal-fg);background:var(--teal-bg);cursor:default}
.peek:disabled:not([aria-pressed="true"]){opacity:.4;cursor:default}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:99px;border:1px solid var(--c,var(--line));color:var(--c,var(--fg));background:transparent;font:600 13px "JetBrains Mono",ui-monospace,monospace;cursor:pointer}
.chip span{font:600 15px system-ui,sans-serif;color:var(--muted);padding:0 4px}
.chip.add{padding:4px 10px;color:var(--muted);border-style:dashed}
.kind{margin:0 0 14px}
#imagePart{margin:0 0 12px}
.menu{margin:0 0 12px;padding:0;overflow:hidden}
.menu .top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 14px}
.menu .top b{flex:1}
.menu .foot{padding:12px 14px;border-top:1px solid var(--line)}
.menu button.target{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:6px 14px;border:0;border-top:1px solid var(--line);border-radius:0;background:transparent;color:var(--fg);font:inherit;text-align:left;cursor:pointer}
.menu button.target[aria-pressed="true"]{background:var(--teal-bg)}
.menu .swatch{width:12px;height:12px;border-radius:50%;flex:none;background:var(--c,var(--muted))}
.menu .name{flex:1;min-width:0;display:flex;flex-direction:column;font-weight:600}
.menu .name small{font-size:13px;font-weight:400;color:var(--muted)}
.menu .check{width:20px;height:20px;flex:none;fill:none;stroke:var(--teal-fg);stroke-width:3;stroke-linecap:round;stroke-linejoin:round;visibility:hidden}
.menu [aria-pressed="true"] .check{visibility:visible}
.menu button.opt{padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--soft);font:600 14px system-ui,sans-serif;cursor:pointer}
.menu button.opt[aria-pressed="true"]{border-color:var(--teal);background:var(--teal-bg);color:var(--teal-fg)}
.menu .done{width:100%;padding:10px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--fg);font:600 14px system-ui,sans-serif;cursor:pointer}
.copy-tags{color:var(--muted);font-size:13px;margin-top:6px}
.pager{display:block;margin:8px auto 4px;width:min(78vw,300px);height:min(78vw,300px);border-radius:50%;box-shadow:0 0 0 10px #161615,0 0 0 11px var(--line);cursor:pointer}
.pagerhint{color:var(--muted);font-size:13px;text-align:center;margin:12px 0 0;min-height:19px}
.ghostbtn{margin-top:10px;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--soft);font:600 14px system-ui,sans-serif;cursor:pointer}
</style></head><body><main>
<header>
  <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="13" fill="none" stroke="#1d9e75" stroke-width="2.4"/>
    <circle cx="11.5" cy="6.7" r="4.2" fill="#ef9f27"/><circle cx="24.5" cy="6.7" r="2.6" fill="#1d9e75"/>
    <circle cx="31" cy="18" r="2.6" fill="#1d9e75"/><circle cx="24.5" cy="29.3" r="2.6" fill="#1d9e75"/>
    <circle cx="11.5" cy="29.3" r="2.6" fill="#1d9e75"/><circle cx="5" cy="18" r="2.6" fill="#1d9e75"/>
  </svg>
  <div><h1>CircleCast</h1><p class="sub" id="who">Verbinde …</p></div>
</header>

<div id="app" class="hidden">
  <nav role="tablist" id="tabs" class="old-ui">
    <button role="tab" data-tab="pager" aria-selected="false">Pager</button>
    <button role="tab" data-tab="send" aria-selected="true">Senden</button>
    <button role="tab" data-tab="settings" aria-selected="false">Einstellungen</button>
  </nav>

  <section id="panel-pager" class="hidden">
    <canvas class="pager" id="pagerView" width="480" height="480" aria-label="Was dein Pager gerade zeigt" role="img"></canvas>
    <p class="pagerhint" id="pagerHint"></p>
  </section>

  <section id="panel-send">
    <div id="kind" class="choice small kind hidden" role="radiogroup" aria-label="Was möchtest du senden?">
      <label><input type="radio" name="kind" value="text" checked>Text</label>
      <label><input type="radio" name="kind" value="image">Bild</label>
    </div>
    <div id="targetChips" class="chips hidden"></div>
    <div id="targetMenu" class="card menu hidden"></div>
    <div id="textPart"><label for="text" class="sr">Nachricht</label><textarea id="text" placeholder="Nachricht an die Runde" autocomplete="off"></textarea></div>
    <div id="imagePart" class="hidden"></div>
    <div class="row"><span class="badge" id="limit"></span><span id="count">0/75</span></div>
    <div class="preview" id="previewBox"><canvas id="preview" width="400" height="400"></canvas><span id="previewNote">So sehen es die anderen</span></div>
    <button class="primary" id="send">Senden</button>
    <div id="feedback" class="msg hidden"></div>
    <div id="queue"></div>
  </section>

  <section id="panel-settings" class="panel hidden">
    <div class="card" data-part="bright">
      <button class="fold" id="brightFold" aria-expanded="false" aria-controls="brightBody">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span><strong>Helligkeit einstellen</strong></span>
      </button>
      <div id="brightBody" class="hidden">
        <div class="slider">
          <label for="bright" class="sr">Helligkeit</label>
          <input id="bright" type="range" min="5" max="100" step="5" value="60">
          <output id="brightValue" for="bright">60 %</output>
        </div>
        <p class="hint">Wirkt sofort auf diesem Pager und bleibt nach einem Neustart erhalten.</p>
        <p class="hint" id="brightMsg" aria-live="polite"></p>
      </div>
    </div>

    <div class="card" data-part="rotation">
      <button class="fold" id="rotFold" aria-expanded="false" aria-controls="rotBody">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span><strong>Display drehen</strong></span>
      </button>
      <div id="rotBody" class="hidden">
        <div class="choice small" role="radiogroup" aria-label="Drehung im Uhrzeigersinn">
          <label><input type="radio" name="rotation" value="0">0°</label>
          <label><input type="radio" name="rotation" value="90">90°</label>
          <label><input type="radio" name="rotation" value="180">180°</label>
          <label><input type="radio" name="rotation" value="270">270°</label>
        </div>
        <p class="hint">Im Uhrzeigersinn, falls das Display schief oder auf dem Kopf eingebaut ist. Wirkt sofort und bleibt nach einem Neustart erhalten (ab Firmware v0.8.1).</p>
        <p class="hint" id="rotMsg" aria-live="polite"></p>
      </div>
    </div>

    <div class="card corner" data-part="standby">
      <button class="peek" id="standbyPeek" aria-pressed="false" aria-label="Vorschau hier und am Pager, 15 Sekunden" title="Vorschau hier und am Pager (15 s)"><svg id="peekIcon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M1.5 9s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.3" fill="currentColor"/></svg><span id="peekLeft" class="hidden"></span></button>
      <button class="fold" id="standbyFold" aria-expanded="false" aria-controls="standbyBody">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span><strong>Anzeige in der Nachtruhe</strong><small id="standbyHours"></small></span>
      </button>
      <div id="standbyBody" class="hidden">
        <p class="label">Pager Hintergrund</p>
        <div class="choice" role="group" aria-label="Pager Hintergrund">
          <label><input type="checkbox" name="standbyPart" value="logo">Logo</label>
          <label><input type="checkbox" name="standbyPart" value="clock">Uhrzeit</label>
          <label><input type="checkbox" name="standbyPart" value="date">Datum</label>
          <label><input type="checkbox" name="standbyPart" value="countdown" id="cdPart">Countdown</label>
        </div>
        <p class="hint hidden" id="cdInfo"></p>
        <div id="clockChoice">
          <p class="label">Uhrzeit Format</p>
          <div class="choice mono" role="radiogroup" aria-label="Uhrzeit Format">
            <label><input type="radio" name="standbyClock" value="24h">14:05</label>
            <label><input type="radio" name="standbyClock" value="24h-seconds">14:05:30</label>
            <label><input type="radio" name="standbyClock" value="12h">2:05 PM</label>
          </div>
        </div>
        <div id="dateChoice">
          <p class="label">Datum Format</p>
          <div class="choice small" role="radiogroup" aria-label="Datum Format">
            <label><input type="radio" name="standbyDate" value="short">24.12.</label>
            <label><input type="radio" name="standbyDate" value="weekday">Do, 24. Dez.</label>
            <label><input type="radio" name="standbyDate" value="full">24.12.2026</label>
          </div>
        </div>
        <p class="hint hidden" id="standbyDark">Nichts gewählt: Das Display bleibt in der Nachtruhe dunkel.</p>
        <p class="label">Helligkeit in der Nachtruhe</p>
        <div class="slider">
          <label for="standbyBright" class="sr">Helligkeit in der Nachtruhe</label>
          <input id="standbyBright" type="range" min="5" max="100" step="5" value="20">
          <output id="standbyBrightValue" for="standbyBright">20 %</output>
        </div>
        <p class="hint">Neue Nachrichten warten in der Nachtruhe und erscheinen danach.</p>
        <p class="hint" id="standbyMsg" aria-live="polite"></p>
      </div>
    </div>

    <div class="card hidden" id="chanCard" data-part="channels">
      <h2>Kanäle</h2>
      <div id="chanList"></div>
      <p class="hint">Wichtig: bleibt wie eine Circle-Nachricht 30 Minuten am Pager.</p>
      <p class="hint" id="chanMsg" aria-live="polite"></p>
    </div>

    <div class="card hidden" id="pushCard" data-part="push">
      <h2>Mitteilungen</h2>
      <p class="hint" id="pushState" style="margin-top:0"></p>
      <button class="ghostbtn hidden" id="pushToggle"></button>
    </div>

    <div class="card hidden" id="opCard" data-part="operator">
      <h2>Betreiber-Pager</h2>
      <p class="hint">Diese Seite darf mit „@“ am Anfang in mehrere Circles senden. Der Schlüssel liegt nur in diesem Browser.</p>
      <button class="ghostbtn" id="opForget">Betreiber-Schlüssel entfernen</button>
    </div>

    <div class="card hidden" id="circlesCard" data-part="circles"><h2>Deine Circles</h2></div>
    <div class="card hidden" id="joinCard" data-part="join"><h2>Circle beitreten</h2></div>
    <div class="card" data-part="info">
      <h2>Geräteinfo</h2>
      <dl>
        <dt>Status</dt><dd id="infoState"></dd>
        <dt>Circle</dt><dd id="infoCircle"></dd>
        <dt>Geräte-ID</dt><dd id="infoId" class="mono"></dd>
        <dt>WLAN</dt><dd id="infoWifi"></dd>
        <dt>Firmware</dt><dd id="infoFirmware"></dd>
        <dt>Im Circle seit</dt><dd id="infoPaired"></dd>
      </dl>
    </div>
    <div class="card hidden" id="faqCard" data-part="faq"><h2>Fragen und Antworten</h2></div>
    <div class="card hidden" id="askCard" data-part="requests"><h2>Deine Anfragen</h2></div>
    <button class="ghostbtn hidden" id="tipsAgain" data-part="" style="margin-top:0;min-height:44px">Tipps nochmal ansehen</button>
  </section>
</div>
</main>
<script>
// "#<device>.<token>", an operator pager's link adds "&k=<key>" (Patch 88/89)
const [device, token] = decodeURIComponent(location.hash.slice(1).split('&')[0]).split('.');
const $ = (id) => document.getElementById(id);
// The operator key: from the link (it stays there, see above), else from this browser
const OP_KEY = 'circlecast-operator-key-' + device;
const linkKey = new URLSearchParams(location.hash.slice(1).split('&').slice(1).join('&')).get('k');
let opKey = linkKey || null;
try {
  if (linkKey) localStorage.setItem(OP_KEY, linkKey);
  opKey = localStorage.getItem(OP_KEY) || opKey;
} catch { /* private mode: the key lives as long as the page */ }
// The "@" choice (Patch 89; web/shared/target-picker.js since 92): chips before the text, the list
const picker = TargetPicker.create({
  chips: $('targetChips'), menu: $('targetMenu'),
  onChange: () => render(), onDone: () => { if (!asImage() && !shell.on) $('text').focus(); },
});
// "Text" or "Bild" (Patch 93): pictures in the home circle or in another one it may write into
let kind = 'text';
const imagesOn = () => !!state && (state.images || (targets() || []).some((t) => t.images));
const asImage = () => kind === 'image' && imagesOn();
const targets = () => (state && state.targets && state.targets.length > 1 ? state.targets : null);
function forgetKey(note) {
  try { localStorage.removeItem(OP_KEY); } catch {}
  // Out of the address too (replaceState fires no "hashchange", so no reload)
  if (linkKey) history.replaceState(null, '', location.pathname + '#' + location.hash.slice(1).split('&')[0]);
  opKey = null; picker.reset();
  if (state) { delete state.targets; delete state.copies; load(); }   // it may still write into some circles without the key
  if (note) feedback(note, false);
}
const OPEN_KEY = 'circlecast-brightness-open';
const STANDBY_OPEN_KEY = 'circlecast-standby-open';
let savingStandby = false;  // don't jump back to the old choice while saving or dragging
let state = null;
let placeShown = false;     // queue position: hidden after every page load, shown on request
let dragging = false;       // don't move the slider under the finger when the status refreshes

const chars = (s) => CircleLayout.length(CircleLayout.normalize(s));
if (document.fonts) document.fonts.ready.then(() => render());   // redraw the preview in the real font
CircleLayout.loadEmojis(() => render());                           // and once the emoji pictures are there
CircleLayout.emojiPicker($('text'), () => render());

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function feedback(text, ok) {
  const f = $('feedback');
  f.textContent = text;
  f.className = 'msg ' + (ok ? 'ok' : 'bad');
  if (shell.on) (tab === 'pager' ? document.querySelector('.orb-list') : document.querySelector('.cmp-bar')).before(f);
}
const date = (iso) => new Date(iso).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
// Waiting copies of a send into several circles (Patch 89): one card per send (target-picker.js)
// which: { id, circleId? } for one message, or the sendId of a send into several circles
async function withdraw(which) {
  const { res, data } = await api('withdraw', typeof which === 'string' ? { sendId: which } : which);
  if (data.status) applyStatus(data.status);
  if (!shell.on || !res.ok) feedback(res.ok ? 'Zurückgezogen.' : data.error || 'Zurückziehen fehlgeschlagen.', res.ok);
  render();
  drawPagerTab();
}
function renderQueue() {
  const q = $('queue');
  q.replaceChildren();
  if (shell.on) return;   // the new look has them on the tab "Pager", around the display (Patch 105)
  if (targets()) TargetPicker.renderCopies(q, state.copies, withdraw);
  // Every waiting message with its own place (Patch 85); older backends only send "waiting".
  // Copies of a send into several circles are shown above instead.
  const list = (state.waitingList || (state.waiting ? [state.waiting] : [])).filter((w) => !(targets() && w.sendId));
  if (!list.length && targets() && (state.copies || []).length) return;
  if (list.length) {
    for (const w of list) {
      const card = el('div', 'card mine');
      const head = el('div', 'head');
      const title = el('b', 'line');
      title.append(el('span', 'dot'), w.image ? 'Dein Bild wartet' : 'Deine Nachricht wartet');
      head.append(title);
      if (w.position) {   // none when the circle draws by chance
        const place = el('button', 'place', placeShown ? 'Auf Platz ' + w.position : 'Platz anzeigen');
        place.setAttribute('aria-pressed', String(placeShown));
        place.addEventListener('click', () => { placeShown = !placeShown; renderQueue(); });
        head.append(place);
      }
      card.append(head);
      if (!w.image) card.append(el('span', 'quote', '„' + w.text + '“'));
      q.append(card);
    }
    return;
  }
  const n = state.queueLength;
  const card = el('div', 'card line');
  card.append(el('span', 'dot'), n === 0 ? 'Warteschlange leer' : n === 1 ? '1 Nachricht in der Warteschlange' : n + ' Nachrichten in der Warteschlange');
  q.append(card);
}

function renderStandby() {
  const st = state.settings;
  $('standbyHours').textContent = st.quietFrom === st.quietUntil
    ? 'Nachtruhe ist ausgeschaltet'
    : 'Nachtruhe ' + st.quietFrom + '–' + st.quietUntil + ' Uhr';
  if (!savingStandby) {
    for (const c of document.querySelectorAll('input[name="standbyPart"]')) c.checked = st.standby.parts.includes(c.value);
    for (const r of document.querySelectorAll('input[name="standbyClock"]')) r.checked = r.value === st.standby.clock;
    for (const r of document.querySelectorAll('input[name="standbyDate"]')) r.checked = r.value === st.standby.date;
    $('standbyBright').min = st.brightnessMin;
    $('standbyBright').value = st.standby.brightness;
    $('standbyBrightValue').textContent = st.standby.brightness + ' %';
  }
  // The circle's channels to subscribe to (Patch 78): only once the circle has some
  renderChannels();
  // Countdown of the circle (set by the moderator, Patch 74): only choosable while one runs
  const cd = state.countdown;
  $('cdPart').disabled = !cd && !$('cdPart').checked;
  $('cdInfo').textContent = cd ? cd.label + ' · ' + CircleLayout.countdownText(cd.days) : '';
  $('cdInfo').classList.toggle('hidden', !cd);
  showFormatRows();
  renderPeek();
}

function standbyParts() {
  return [...document.querySelectorAll('input[name="standbyPart"]:checked')].map((c) => c.value);
}
// Each format row only while its part is chosen
function showFormatRows() {
  const parts = standbyParts();
  $('clockChoice').classList.toggle('hidden', !parts.includes('clock'));
  $('dateChoice').classList.toggle('hidden', !parts.includes('date'));
  $('standbyDark').classList.toggle('hidden', parts.length > 0);
}

// ---------- Standby preview on the pager: small button in the corner of the card ----------
let peekUntil = 0;     // end of a running preview (ms), 0 = none
let peekTimer = null;
let previewing = false;   // still on the tab the eye led to
function renderPeek() {
  const b = $('standbyPeek');
  const left = Math.ceil((peekUntil - Date.now()) / 1000);
  const running = left > 0;
  const offline = state && state.device.connected === false;   // then only here on the phone
  b.setAttribute('aria-pressed', String(running));
  b.disabled = running;
  b.title = running ? 'Vorschau läuft am Pager' : offline ? 'Vorschau nur hier, der Pager ist offline (15 s)' : 'Vorschau hier und am Pager (15 s)';
  $('peekLeft').textContent = running ? String(left) : '';
  $('peekLeft').classList.toggle('hidden', !running);
  $('peekIcon').classList.toggle('hidden', running);
}

function standbyValue(name) {
  const r = document.querySelector('input[name="' + name + '"]:checked');
  return r ? r.value : null;
}

function renderSettings() {
  if (!dragging) {
    $('bright').min = state.settings.brightnessMin;
    $('bright').value = state.settings.brightness;
    $('brightValue').textContent = state.settings.brightness + ' %';
  }
  renderStandby();
  // Rotation (Patch 89c); not while it is being saved
  if (!savingRotation) for (const r of document.querySelectorAll('input[name="rotation"]')) r.checked = Number(r.value) === (state.settings.rotation || 0);
  const d = state.device;
  // Like the admin page: only a dot, no "since" time
  const dot = el('span', 'dot' + (d.connected ? '' : ' off'));
  $('infoState').replaceChildren(...(d.connected === null ? ['unbekannt'] : [dot, d.connected ? 'online' : 'offline']));
  $('infoWifi').textContent = d.wifi || 'noch unbekannt';
  $('infoFirmware').textContent = d.firmware || 'noch unbekannt';
  $('infoPaired').textContent = d.pairedAt ? date(d.pairedAt) : 'unbekannt';
  $('infoId').textContent = d.deviceId;
  $('infoCircle').textContent = d.circle || 'unbekannt';
  $('opCard').classList.toggle('hidden', !opKey);
  if (tab === 'settings') renderPush();
  tipSheet.any(state.tips).then((any) => $('tipsAgain').classList.toggle('hidden', !any)).then(shell.refresh);
}
$('opForget').addEventListener('click', () => {
  if (!confirm('Betreiber-Schlüssel aus diesem Browser entfernen? Für alle Circles brauchst du dann wieder den Link von der Betreiber-Seite.')) return;
  forgetKey();
  render();
});

const guest = () => state && state.device.type === 'guest';
const untilText = (iso) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function render() {
  if (!state) return;
  picker.render(targets(), { image: asImage(), always: shell.on });
  const chosen = picker.chosen;
  const r = chosen.length ? { ...state.rules, maxLength: SendChoice.maxLength(chosen, targets()) } : state.rules;
  $('who').textContent = guest()
    ? 'Nachricht als Gast' + (state.device.expiresAt ? ' · Link gilt bis ' + untilText(state.device.expiresAt) + ' Uhr' : '')
    : shell.on ? (state.device.circle || '') : 'Nachricht an deinen Circle';
  $('tabs').classList.toggle('hidden', guest());
  $('kind').classList.toggle('hidden', !imagesOn());
  $('textPart').classList.toggle('hidden', asImage());
  $('previewBox').classList.toggle('hidden', asImage());
  $('imagePart').classList.toggle('hidden', !asImage());
  $('text').placeholder = shell.on ? 'Nachricht' : targets() ? 'Nachricht an deinen Circle, @ für andere' : 'Nachricht an die Runde';
  $('app').classList.remove('hidden');
  $('limit').textContent = state.remainingToday === 1 ? 'Heute noch 1 Nachricht' : 'Heute noch ' + state.remainingToday + ' Nachrichten';
  const n = chars($('text').value);
  const preview = CircleLayout.render($('preview'), { text: $('text').value });
  $('previewNote').textContent = preview.fits ? 'So sehen es die anderen'
    : preview.unsupported ? 'Kann der Pager nicht zeigen: ' + preview.unsupported.join(' ') + '. Emojis gehen nur über das Smiley im Textfeld.'
    : 'Passt so nicht aufs Display, bitte kürzer fassen';
  $('previewNote').className = preview.fits ? '' : 'over';
  $('count').textContent = n + '/' + r.maxLength;
  $('count').className = asImage() ? 'hidden' : n > r.maxLength ? 'over' : '';
  let block = '';
  if (chosen.length) {
    // Into several circles: each chosen circle's own limits (Patch 89)
    block = SendChoice.blocked(chosen, targets(), { image: asImage() });
    $('limit').textContent = block || (chosen.length > 1 ? 'An ' + chosen.length + ' Circles' : shell.on ? SendChoice.left(targets().find((t) => t.id === chosen[0])) : 'An 1 Circle');
    $('send').textContent = SendChoice.buttonText(chosen, targets());
    $('send').disabled = (asImage() ? !editor.jpeg() : !n || n > r.maxLength || !preview.fits) || !!block;
  } else {
    const waitingFull = state.waitingCount >= r.maxWaiting;
    // Pictures only in another circle: that one has to be chosen first
    const notHere = asImage() && !state.images;
    if (notHere) $('limit').textContent = 'In deinem Circle sind Bilder aus, bitte einen anderen wählen';
    $('send').textContent = waitingFull ? 'Gesendet' : asImage() ? 'Bild senden' : 'Senden';
    $('send').disabled = (asImage() ? !editor.jpeg() : !n || n > r.maxLength || !preview.fits) || notHere || waitingFull || state.remainingToday <= 0;
    block = notHere ? $('limit').textContent : waitingFull ? 'Deine letzte Nachricht wartet noch' : state.remainingToday <= 0 ? 'Für heute hast du alles gesendet' : '';
  }
  composer.update({
    targets: targets(), images: imagesOn(), image: asImage(), busy: editor.busy, error: editor.error, n, max: r.maxLength,
    unfit: preview.fits ? '' : $('previewNote').textContent, block, left: $('limit').textContent,
  });
  renderQueue();
  shell.dot(!!state.helpNews);
  if (!guest()) { renderSettings(); renderCircles(); shell.refresh(); }
}

async function api(path, extra) {
  const headers = { 'Content-Type': 'application/json', ...(opKey ? { 'x-operator-key': opKey } : {}) };
  const res = await fetch('/api/' + path, { method: 'POST', headers, body: JSON.stringify({ device, token, ...extra }) });
  const data = await res.json().catch(() => ({}));
  if (data.operatorKeyRejected) forgetKey('Der Betreiber-Schlüssel gilt nicht mehr.');
  return { res, data };
}

// Settings and device info only come with the first load (details: true); they read the pager's
// twin, which the IoT Hub counts. The refresh every minute only brings queue, limits and the
// online state, and keeps the rest. Changes made here update the state themselves.
function applyStatus(s) {
  const device = { ...(state && state.device), ...s.device };
  state = { ...(state || {}), ...s, device };
  // Targets and copies come with every status while the key works; gone means gone
  state.targets = s.targets;
  state.copies = s.copies;
}
async function load({ tips = false } = {}) {
  if (!device || !token) { $('who').textContent = 'Kein Sende-Link. Bitte den QR-Code am Pager scannen.'; return; }
  const first = !state;
  let answer;
  try { answer = await api('status', first ? { details: true } : undefined); } catch {
    shell.offline(true);
    if (first) $('who').textContent = 'Keine Verbindung.';
    return;
  }
  shell.offline(false);
  const { res, data } = answer;
  if (!res.ok) { if (first) $('who').textContent = data.error || 'Fehler beim Laden.'; return; }
  applyStatus(data);
  applyLook(first);
  if (first && !guest() && STANDALONE) selectTab('pager');
  render();
  if (!guest()) loadLatest();
  if (first || tips) offerTips();
}

// ---------- Tabs (not in the URL: the hash holds the send link) ----------
let tab = 'send';
let circleParts = {};   // which of the cards "Deine Circles" and "Circle beitreten" there are
let part = 'more';   // new look: the list "Mehr" or one card of the settings
const LOOK = 'circlecast-look-' + device;
const STANDBY_NAMES = { logo: 'Logo', clock: 'Uhrzeit', date: 'Datum', countdown: 'Countdown' };
const shell = Shell.create({
  settings: $('panel-settings'),
  onGo(place) {
    previewing = false;
    if (place === 'pager' || place === 'send') selectTab(place);
    else selectTab('settings', place);
  },
  groups() {
    const st = (state && state.settings) || {};
    const parts = (st.standby && st.standby.parts) || [];
    const action = $('pushToggle').dataset.action;
    return [
      { title: 'Handy', rows: [
        action ? { part: 'push', label: 'Mitteilungen', toggle: { on: action === 'off', set: togglePush } }
          : { part: 'push', label: 'Mitteilungen', value: 'nicht möglich' },
      ] },
      { title: 'Dein Pager', rows: [
        { part: 'bright', label: 'Helligkeit', value: st.brightness ? st.brightness + ' %' : '' },
        { part: 'rotation', label: 'Display drehen', value: (st.rotation || 0) + '°' },
        { part: 'standby', label: 'Nachtruhe', value: parts.length > 2 ? parts.length + ' Anzeigen' : parts.map((p) => STANDBY_NAMES[p]).join(', ') || 'dunkel' },
        state && (state.channels || []).length ? { part: 'channels', label: 'Kanäle' } : null,
        opKey ? { part: 'operator', label: 'Betreiber-Pager' } : null,
      ] },
      { title: 'Circles', rows: [
        circleParts.list ? { part: 'circles', label: 'Deine Circles', value: String(state.circles.length) } : null,
        circleParts.join ? { part: 'join', label: 'Circle beitreten' } : null,
      ] },
      { title: 'Hilfe', rows: [
        state && state.addons && state.addons.help ? { part: 'faq', label: 'Fragen und Antworten' } : null,
      state && state.addons && state.addons.help ? { part: 'requests', label: 'Deine Anfragen', note: state.helpNews ? 'Neue Antwort' : '' } : null,
      $('tipsAgain').classList.contains('hidden') ? null : { label: 'Tipps nochmal ansehen', onClick: () => $('tipsAgain').click() }] },
      { title: 'Gerät', rows: [
        { part: 'info', label: 'Geräteinfo', value: state && state.device.connected === true ? 'online' : state && state.device.connected === false ? 'offline' : '' },
      ] },
    ];
  },
});
// On or off as the circle has it; remembered here, so the page doesn't open in the old look first
function applyLook(first) {
  const on = !!(state.addons && state.addons.ui);
  try { if (on) localStorage.setItem(LOOK, '1'); else localStorage.removeItem(LOOK); } catch {}
  if (!on) kind = 'text';
  composer.enable(on);
  if (shell.enable(on) || first) selectTab(tab);
}
try { if (localStorage.getItem(LOOK) === '1') shell.enable(true); } catch {}
shell.sync(null);

function selectTab(name, which = 'more') {
  tab = name;
  part = which;
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  $('panel-pager').classList.toggle('hidden', name !== 'pager');
  $('panel-send').classList.toggle('hidden', name !== 'send');
  $('panel-settings').classList.toggle('hidden', name !== 'settings');
  if (name === 'pager') { drawPagerTab(); loadLatest(); }
  if (name === 'settings') renderPush();
  shell.sync(name === 'settings' ? part : name);
  if (name === 'settings') renderHelp();
}
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => { previewing = false; selectTab(b.dataset.tab); });

// ---------- Brightness: folded away until someone has used it once ----------
function setFold(open) {
  $('brightFold').setAttribute('aria-expanded', String(open));
  $('brightBody').classList.toggle('hidden', !open);
}
try { setFold(localStorage.getItem(OPEN_KEY) === '1'); } catch {}
$('brightFold').addEventListener('click', () => setFold($('brightFold').getAttribute('aria-expanded') !== 'true'));
$('bright').addEventListener('input', () => {
  dragging = true;
  $('brightValue').textContent = $('bright').value + ' %';
});
$('bright').addEventListener('change', async () => {   // on release, not on every step
  const percent = Number($('bright').value);
  try { localStorage.setItem(OPEN_KEY, '1'); } catch {}
  $('brightMsg').textContent = 'Wird gespeichert …';
  const { res, data } = await api('brightness', { percent });
  dragging = false;
  if (res.ok) {
    if (state) state.settings.brightness = data.brightness;
    $('brightMsg').textContent = 'Gespeichert';
  } else {
    $('brightMsg').textContent = data.error || 'Speichern fehlgeschlagen.';
  }
});

// ---------- Rotation of the display in 90° steps (Patch 89c), folded away like the brightness ----------
const ROT_OPEN_KEY = 'circlecast-rotation-open';
let savingRotation = false;
function setRotFold(open) {
  $('rotFold').setAttribute('aria-expanded', String(open));
  $('rotBody').classList.toggle('hidden', !open);
}
try { setRotFold(localStorage.getItem(ROT_OPEN_KEY) === '1'); } catch {}
$('rotFold').addEventListener('click', () => setRotFold($('rotFold').getAttribute('aria-expanded') !== 'true'));
for (const r of document.querySelectorAll('input[name="rotation"]')) {
  r.addEventListener('change', async () => {
    const degrees = Number(r.value);
    try { localStorage.setItem(ROT_OPEN_KEY, '1'); } catch {}
    savingRotation = true;
    $('rotMsg').textContent = 'Wird gespeichert …';
    const { res, data } = await api('rotation', { degrees });
    savingRotation = false;
    if (res.ok) {
      if (state) state.settings.rotation = data.rotation;
      $('rotMsg').textContent = 'Gespeichert';
    } else {
      $('rotMsg').textContent = data.error || 'Speichern fehlgeschlagen.';
      render();   // back to the stored choice
    }
  });
}

// ---------- Standby during the quiet hours: saved on every change ----------
function setStandbyFold(open) {
  $('standbyFold').setAttribute('aria-expanded', String(open));
  $('standbyBody').classList.toggle('hidden', !open);
}
try { setStandbyFold(localStorage.getItem(STANDBY_OPEN_KEY) === '1'); } catch {}
$('standbyFold').addEventListener('click', () => setStandbyFold($('standbyFold').getAttribute('aria-expanded') !== 'true'));
$('standbyBright').addEventListener('input', () => {
  savingStandby = true;
  $('standbyBrightValue').textContent = $('standbyBright').value + ' %';
});
async function saveStandby() {
  const parts = standbyParts();
  const clock = standbyValue('standbyClock');
  const date = standbyValue('standbyDate');
  const brightness = Number($('standbyBright').value);
  showFormatRows();
  try { localStorage.setItem(STANDBY_OPEN_KEY, '1'); } catch {}
  savingStandby = true;
  $('standbyMsg').textContent = 'Wird gespeichert …';
  const { res, data } = await api('standby', { parts, clock, date, brightness });
  savingStandby = false;
  if (res.ok) {
    if (state) state.settings.standby = data.standby;
    $('standbyMsg').textContent = 'Gespeichert';
  } else {
    $('standbyMsg').textContent = data.error || 'Speichern fehlgeschlagen.';
  }
}
// Logo, Uhrzeit and Datum switch on and off one by one; the formats are one choice each
for (const r of document.querySelectorAll('input[name="standbyPart"], input[name="standbyClock"], input[name="standbyDate"], #standbyBright')) {
  r.addEventListener('change', saveStandby);   // slider: on release, not on every step
}

$('standbyPeek').addEventListener('click', async () => {
  const b = $('standbyPeek');
  b.disabled = true;
  let res = { ok: true };
  let data = { seconds: 15 };
  if (state.device.connected !== false) {
    try { ({ res, data } = await api('standby/preview')); } catch { res = { ok: false }; data = { error: 'Keine Verbindung.' }; }
  }
  if (!res.ok && res.status !== 409) {   // 409: offline by now, the phone shows it anyway
    setStandbyFold(true);   // the message sits in the folded part
    $('standbyMsg').textContent = data.error || 'Vorschau fehlgeschlagen.';
    renderPeek();
    return;
  }
  $('standbyMsg').textContent = '';
  const seconds = data.seconds || 15;
  peekUntil = Date.now() + seconds * 1000;
  // At the same time on the round display here (Patch 98), then back to the card
  selectTab('pager');
  window.scrollTo(0, 0);
  previewing = true;
  display.preview(seconds, () => {
    if (previewing && tab === 'pager') { selectTab('settings', 'standby'); if (!shell.on) $('standbyPeek').scrollIntoView({ block: 'center' }); }
    previewing = false;
  });
  clearInterval(peekTimer);
  peekTimer = setInterval(() => {
    renderPeek();
    if (Date.now() >= peekUntil) { clearInterval(peekTimer); peekUntil = 0; renderPeek(); }
  }, 250);
  renderPeek();
});

// ---------- Channels (Patch 78) ----------
// One row per channel the circle turned on: subscribed, and if so important
let savingChannel = false;
function renderChannels() {
  const list = (state && state.channels) || [];
  $('chanCard').classList.toggle('hidden', !list.length);
  if (savingChannel) return;
  const box = $('chanList');
  box.replaceChildren();
  for (const c of list) {
    const row = document.createElement('div');
    row.className = 'chan';
    const head = document.createElement('div');
    head.className = 'chan-head';
    if (c.tag) {
      const tag = document.createElement('span');
      tag.className = 'chan-tag';
      tag.textContent = c.tag;
      if (c.color) tag.style.color = c.color;
      head.append(tag);
    }
    const name = document.createElement('span');
    name.textContent = c.name;
    const type = document.createElement('span');
    type.className = 'chan-type';
    type.textContent = c.type === 'rss' ? 'Feed' : 'Text';
    head.append(name, type);
    const choice = document.createElement('div');
    choice.className = 'choice';
    choice.setAttribute('role', 'group');
    choice.setAttribute('aria-label', c.name);
    // Not subscribed: "Abonnieren"; subscribed: green "Abonniert". Important: amber.
    const box1 = toggle('Abonniert', 'Abonnieren', c.subscribed);
    const box2 = toggle('Wichtig', 'Wichtig', c.important, 'imp');
    box2.input.disabled = !c.subscribed;
    const save = () => saveChannel(c, box1.input.checked, box1.input.checked && box2.input.checked);
    box1.input.addEventListener('change', () => { box2.input.disabled = !box1.input.checked; if (!box1.input.checked) box2.input.checked = false; save(); });
    box2.input.addEventListener('change', save);
    choice.append(box1.label, box2.label);
    row.append(head, choice);
    box.append(row);
  }
}
// A switch as a button: its text says what it is (on) or what a tap does (off)
function toggle(onText, offText, checked, cls) {
  const label = document.createElement('label');
  if (cls) label.className = cls;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  const text = document.createTextNode(checked ? onText : offText);
  input.addEventListener('change', () => { text.textContent = input.checked ? onText : offText; });
  label.append(input, text);
  return { label, input };
}
// The button shows the new state at once; only a failure gets a line
async function saveChannel(c, subscribed, important) {
  savingChannel = true;
  $('chanMsg').textContent = '';
  const { res, data } = await api('settings', { channels: { [c.id]: { subscribed, important } } });
  savingChannel = false;
  if (res.ok && state) state.channels = data.channels;
  if (!res.ok) $('chanMsg').textContent = data.error || 'Speichern fehlgeschlagen.';
  renderChannels();
}

// ---------- "Pager" tab (Patch 92): what the pager shows, from GET /api/device/latest ----------
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const AUTH = 'Bearer ' + device + ':' + token;   // the send token in the header (lib/auth.js)
let latest = null;
let latestTag = null;
// The waiting messages around the display in the new look (Patch 105)
const orbits = Orbits.create({
  canvas: $('pagerView'), hint: $('pagerHint'),
  onPick(c) { if (c.id !== 'home') picker.pick(c.id, targets()); selectTab('send'); render(); },
  onWithdraw: (which) => withdraw(which),
});
const display = PagerDisplay.create($('pagerView'), { authHeader: () => AUTH, onChange: () => drawPagerTab() });
function drawPagerTab() {
  if (tab !== 'pager' || !state || guest()) return;
  if (shell.on) orbits.render(state);
  const st = state.settings || {};
  const sb = st.standby || {};
  $('pagerHint').textContent = display.draw({
    latest,
    settings: st,
    standby: { parts: sb.parts || ['logo', 'clock'], clock: sb.clock, date: sb.date, countdown: state.countdown },
  });
}
async function loadLatest() {
  if (!state || guest()) return;
  try {
    const res = await fetch('/api/device/latest', { cache: 'no-store', headers: { Authorization: AUTH, ...(latestTag ? { 'If-None-Match': latestTag } : {}) } });
    if (res.status === 200) { latest = await res.json(); latestTag = res.headers.get('ETag'); }
  } catch { /* offline: keep what is shown */ }
  drawPagerTab();
}
// The clock in the quiet hours: every second with seconds, else twice a minute
setInterval(() => {
  if (tab !== 'pager' || document.hidden || !state || !PagerDisplay.isQuiet(state.settings)) return;
  const secs = ((state.settings.standby || {}).clock) === '24h-seconds';
  if (secs || new Date().getSeconds() % 30 === 0) drawPagerTab();
}, 1000);

// ---------- Notifications (Patch 92): off until switched on here ----------
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pushReg = canPush && device && token && !device.startsWith('guest-')
  ? navigator.serviceWorker.register('/api/assets/pager-sw.js', { scope: '/api/' }).catch(() => null) : Promise.resolve(null);
if (canPush) navigator.serviceWorker.addEventListener('message', (ev) => {
  if (ev.data === 'refresh') loadLatest();
  if (ev.data === 'show-pager') selectTab('pager');
});
// The page's own address for a tap on a notification (the service worker opens it)
const rememberLink = () => caches.open('circlecast-pager').then((c) => c.put('/api/assets/pager-link', new Response(location.href))).catch(() => {});
async function pushCall(method, body) {
  const res = await fetch('/api/device/push', { method, cache: 'no-store', headers: { Authorization: AUTH, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { res, data: await res.json().catch(() => ({})) };
}
function urlKey(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function currentSub() {
  const reg = await pushReg;
  return reg && Notification.permission === 'granted' ? reg.pushManager.getSubscription().catch(() => null) : null;
}
let pushBusy = false;
async function renderPush() {
  $('pushCard').classList.toggle('hidden', !state || guest());
  if (!state || guest() || pushBusy) return;
  const b = $('pushToggle');
  let text = 'Dieses Handy kann keine Mitteilungen bekommen. Neue Nachrichten siehst du im Tab „Pager“.';
  let action = null;
  if (canPush) {
    const sub = await currentSub();
    if (sub) { text = 'An: Dein Handy meldet sich, wenn dein Pager eine neue Nachricht zeigt.'; action = 'off'; rememberLink(); }
    else if (Notification.permission === 'denied') text = 'Blockiert. In den Einstellungen des Handys für diese Seite erlauben.';
    else { text = 'Aus. Dein Pager zeigt neue Nachrichten ja schon an, das Handy kann sich zusätzlich melden.'; action = 'on'; }
  } else if (isIOS && !STANDALONE) {
    text = 'Auf dem iPhone nur, wenn diese Seite vom Home-Bildschirm geöffnet wird (Teilen → „Zum Home-Bildschirm“).';
  }
  $('pushState').textContent = text;
  b.textContent = action === 'off' ? 'Mitteilungen ausschalten' : 'Mitteilungen einschalten';
  b.classList.toggle('hidden', !action);
  b.dataset.action = action || '';
  shell.refresh();
}
$('pushToggle').addEventListener('click', togglePush);
async function togglePush() {
  const b = $('pushToggle');
  const on = b.dataset.action === 'on';
  b.disabled = true; pushBusy = true;
  try {
    if (on) {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Mitteilungen sind blockiert. Du kannst sie in den Einstellungen des Handys erlauben.');
      const { data } = await pushCall('GET');
      if (!data.publicKey) throw new Error('Mitteilungen sind am Server noch nicht eingerichtet.');
      const reg = await pushReg;
      if (!reg) throw new Error('Mitteilungen konnten nicht eingerichtet werden.');
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(data.publicKey) });
      const { res, data: saved } = await pushCall('POST', { subscription: sub.toJSON() });
      if (!res.ok) throw new Error(saved.error || 'Mitteilungen konnten nicht eingerichtet werden.');
      await rememberLink();
    } else {
      await pushCall('DELETE');
      const sub = await currentSub();
      if (sub) await sub.unsubscribe();
    }
    pushBusy = false;
    await renderPush();
  } catch (err) {
    pushBusy = false;
    await renderPush();
    if (shell.on) selectTab('settings', 'push');   // the reason is on the card
    setTimeout(() => { $('pushState').textContent = err.message || 'Das hat nicht geklappt.'; }, 50);
  } finally {
    b.disabled = false;
  }
}

const editor = ImageEditor.create($('imagePart'), { onChange: () => render(), onPhoto: () => { kind = 'image'; } });
// The new look's layout (Patch 104): takes text field, preview, photo and button into one bar
const composer = Composer.create({
  section: $('panel-send'), editor, picker,
  onKind(next) { kind = next; $('feedback').className = 'msg hidden'; }, onChange: () => render(),
});
if (shell.on) composer.enable(true);
for (const r of document.querySelectorAll('input[name="kind"]')) {
  r.addEventListener('change', () => { kind = r.value; picker.close(); $('feedback').className = 'msg hidden'; render(); });
}
$('text').addEventListener('input', () => {
  // "@" as the very first character opens the circle list (only with targets); the @ goes away
  if (targets() && SendChoice.opensList($('text').value)) {
    $('text').value = SendChoice.withoutAt($('text').value);
    picker.openList();
  }
  render();
});
$('send').addEventListener('click', async () => {
  $('send').disabled = true;
  const circles = picker.chosen.length ? picker.chosen : null;
  const image = asImage() ? editor.jpeg() : null;
  const content = image ? { image: ImageEditor.base64(image.bytes) } : { text: $('text').value };
  const sent = () => { if (image) { editor.clear(); if (shell.on) kind = 'text'; } else $('text').value = ''; };
  const { res, data } = await api('send', { ...content, ...(circles ? { circles } : {}) });
  if (data.status) applyStatus(data.status);
  if (res.ok && circles) {
    sent();
    picker.reset();
    const line = SendChoice.statusLine(state.copies || [], data.sendId);
    feedback('Gesendet. ' + (line || (image ? 'Dein Bild' : 'Deine Nachricht') + ' steht in den Warteschlangen.'), true);
  } else if (res.ok) { sent(); feedback('Gesendet. ' + (image ? 'Dein Bild' : 'Deine Nachricht') + ' steht in der Warteschlange.', true); }
  else if (!data.operatorKeyRejected) feedback(data.error || 'Senden fehlgeschlagen.', false);
  if (res.ok && shell.on) { $('feedback').className = 'msg hidden'; orbits.expect(); selectTab('pager'); }   // it flies onto its orbit
  render();
});

// ---------- Several circles (Patch 116, web/shared/circles.js) ----------
const circles = Circles.create({
  list: $('circlesCard'), join: $('joinCard'),
  call: async (path, body) => { const { res, data } = await api(path, body); return { ok: res.ok, data }; },
  openJoin() { selectTab('settings', 'join'); },
  onChange(list, joined) {
    state.circles = list;
    render();
    if (joined && shell.on) selectTab('settings', 'circles');
    load();   // where it may write, and the circle's newest message
  },
});
function renderCircles() { circleParts = circles.render(state.circles, !!(state.addons && state.addons.join)); }

// ---------- Help (Patch 96, web/shared/help.js), only while the add-on is on in the circle ----------
const help = Help.create({
  faq: $('faqCard'), own: $('askCard'),
  call: async (body) => { const { res, data } = await api('help', body); return { ok: res.ok, data }; },
  openOwn() { if (shell.on) selectTab('settings', 'requests'); else $('askCard').scrollIntoView({ behavior: 'smooth' }); },
});
async function renderHelp() {
  const on = !!(state && !guest() && state.addons && state.addons.help);
  for (const id of ['faqCard', 'askCard']) $(id).classList.toggle('hidden', !on);
  if (!on || (shell.on && !['faq', 'requests'].includes(part))) return;
  await help.load();
  // The answer is on screen now: the dot goes away
  if (state.helpNews && (!shell.on || part === 'requests') && await help.seen()) { state.helpNews = false; shell.dot(false); }
}

// ---------- Tips "Neu in CircleCast" (Patch 94, web/shared/tips.js) ----------
// Only when the page opens or comes back, never over a text or a picture someone has started
const tipSheet = TipSheet.create({
  storageKey: 'circlecast-tips-' + device,
  here: () => ({ tab, part }),
  back(place) {
    previewing = false;   // a running preview of the quiet hours doesn't lead away again
    picker.close();
    if (kind === 'image' && !editor.jpeg()) {   // looked at "Bild" without choosing one
      kind = 'text';
      document.querySelector('input[name="kind"][value="text"]').checked = true;
    }
    selectTab(place.tab, place.part);
    render();
  },
  context: async () => ({
    images: imagesOn(), targets: (targets() || []).length, ui: shell.on, help: !!(state.addons && state.addons.help), join: !!(state.addons && state.addons.join),
    push: !canPush || Notification.permission === 'denied' ? 'none' : (await currentSub()) ? 'on' : 'off',
  }),
  save: async (tipsSeen) => (await api('settings', { tipsSeen })).res.ok,
  // "Ausprobieren": goes there and returns what to mark
  actions: {
    nightPreview() { selectTab('settings', 'standby'); return $('standbyPeek'); },
    helpDesk() { selectTab('settings', 'faq'); return $('faqCard'); },
    ideas() { selectTab('settings', 'requests'); help.choose('idea'); return $('askCard'); },
    joinCircle() { selectTab('settings', 'join'); return $('joinCard'); },
    newLook() { selectTab('pager'); return [...document.querySelectorAll('.cc-gear, .cc-bar button')]; },
    pagerView() { selectTab('pager'); return shell.on ? $('pagerView') : document.querySelector('#tabs button[data-tab="pager"]'); },
    pagerPush() { selectTab('settings', 'push'); return $('pushCard'); },
    orbits() { selectTab('pager'); return orbits.element; },
    composer() { selectTab('send'); render(); return $('text').closest('.cmp-bar'); },
    pictures() {
      if (shell.on) { selectTab('send'); render(); return composer.photoButton; }
      kind = 'image';
      document.querySelector('input[name="kind"][value="image"]').checked = true;
      selectTab('send'); render();
      return $('kind');
    },
    severalCircles() {
      kind = 'text';
      document.querySelector('input[name="kind"][value="text"]').checked = true;
      picker.openList();
      selectTab('send'); render();
      return $('targetMenu');
    },
  },
});
function offerTips() {
  if (!state || guest() || document.hidden || tab === 'settings' || $('text').value || picker.open || asImage()) return;
  tipSheet.offer(state.tips);
}
$('tipsAgain').addEventListener('click', () => tipSheet.replay(state && state.tips));

load();
// Opening another send link while this page is open only changes the part after "#" (e.g. the
// operator link with "&k=" on iOS): load the page again, so it reads the new link
window.addEventListener('online', () => load());
window.addEventListener('offline', () => shell.offline(true));
window.addEventListener('hashchange', () => location.reload());
setInterval(() => { if (!document.hidden) load(); }, 60000);   // paused in a background tab (also loads "latest")
document.addEventListener('visibilitychange', () => { if (!document.hidden && state) load({ tips: true }); });
</script></body></html>`;

const PAGE_HEADERS = htmlHeaders(PAGE, { blobImages: true });

app.http('page', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'compose',
  handler: async () => ({ headers: PAGE_HEADERS, body: PAGE }),
});

// Short alias for the send QR of firmware v0.6.0 (/api/s#<deviceId>.<token>): fewer characters
// make a coarser QR code that is easier to scan from the small display
app.http('page-short', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 's',
  handler: async () => ({ headers: PAGE_HEADERS, body: PAGE }),
});
