// Tab "Add-Ons" of the operator page (Patch 102): one tile per add-on with its icon, name, switch
// and the circles it is on in. A click on the tile opens a window with a picture of what the
// add-on does and one switch per circle. The switch on the tile turns the add-on on or off for
// the whole platform; off only rests it, the circles' choice stays (lib/addons.js).
// The window of "Tutorial" also releases the tips of web/shared/tips.js (Patch 94, here since 107).
(function (root) {
  'use strict';

  const CSS = `
.tiles{display:grid;grid-auto-rows:1fr;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.tile{position:relative;min-width:0;min-height:196px;padding:20px;border-radius:16px;border-color:var(--line2);display:flex;flex-direction:column;gap:14px}
.tile .open{position:absolute;inset:0;min-height:0;padding:0;border-radius:16px;background:transparent}
.tile:hover{border-color:var(--muted)}
.tile .open:focus-visible{outline:2px solid var(--amber);outline-offset:2px}
.tile .tile-top{display:flex;align-items:flex-start;justify-content:space-between}
.tile .tap{z-index:1;margin:-10px}
.tile b{font-size:18px;line-height:1.25}
.tile .where{margin-top:auto;display:flex;flex-wrap:wrap;gap:6px;font-size:13px;color:var(--soft)}
.tile.off{background:#0e1613;border-color:var(--line)}
.tile.off b{color:var(--soft)}
.tile.off .where{color:var(--muted)}
.tap{position:relative;flex:none;display:grid;place-items:center;width:62px;height:44px;cursor:pointer}
.addon-icon{flex:none;width:48px;height:48px;border-radius:13px;display:grid;place-items:center;background:var(--amber-bg);color:var(--amber)}
.off .addon-icon{background:#1b2622;color:var(--muted)}
.addon-icon svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
dialog.addon-win{width:min(92vw,860px);border-radius:18px;max-height:92vh;max-height:92dvh;overflow:auto}
.addon-win .in{padding:22px 24px 26px;display:flex;flex-direction:column;gap:16px}
.addon-win .top{display:flex;align-items:center;gap:12px}
.addon-win h3{margin:0;font-size:19px;line-height:1.25}
.addon-win .close{flex:none;width:44px;height:44px;padding:0;display:grid;place-items:center}
.addon-win .close svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
.addon-win .cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px}
.addon-win .art{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:8px}
.addon-win .art svg{display:block;width:100%;height:auto;font-family:system-ui,sans-serif}
.addon-win .art .disp{font-family:"JetBrains Mono",ui-monospace,monospace;font-weight:600}
.addon-win .in p{margin:12px 0 0;font-size:15px;line-height:1.5}
.addon-win .in p.meta{font-size:13px}
.addon-win .sub{display:flex;align-items:center;justify-content:space-between;min-height:44px;font-size:15px}
.addon-win .sub .link{min-height:44px;text-decoration:none;font-weight:600}
.addon-win .rows{border:1px solid var(--line2);border-radius:12px}
.addon-win .rows.off{opacity:.55}
.addon-win .rowc{display:flex;align-items:center;gap:10px;min-height:50px;padding:0 2px 0 14px}
.addon-win .rowc + .rowc{border-top:1px solid var(--line)}
.addon-win .rowc .name{flex:none;max-width:60%;display:flex}
.addon-win .rowc .meta{flex:1;min-width:0;text-align:right}
.addon-win .rowc .meta{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.addon-win .steps{flex:none;display:flex;align-items:center}
.addon-win .steps button{width:44px;height:44px;padding:0;background:transparent;color:var(--fg);font:400 24px/1 system-ui,sans-serif}
.addon-win .steps button:disabled{color:var(--line2);opacity:1}
.addon-win .steps b{min-width:74px;text-align:center;font-size:17px;white-space:nowrap}
.addon-win .steps b small{font-size:13px;font-weight:400;color:var(--soft)}
.addon-win .rowc.has-rule{flex-wrap:wrap}
.addon-win .rule{flex:none;width:calc(100% - 12px);margin:0 0 14px;padding:0 0 0 14px;border-left:3px solid var(--c,var(--line2))}
.addon-win .rule>div:first-child{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:15px;font-weight:600}
.addon-win .rule .steps{margin-right:-4px}
.addon-win .rowc .rule .meta{text-align:left;white-space:normal;font-size:14px;line-height:1.45;color:var(--soft)}
.addon-win .rowc .rule .meta.warn{color:var(--amber)}
.addon-win .iot .meta{margin-top:8px;line-height:1.45}
.addon-win .iot{margin-top:12px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg);font-size:14px}
.addon-win .iot>div:first-child{display:flex;justify-content:space-between;gap:10px}
.addon-win .iot progress{display:block;width:100%;height:8px;margin:9px 0 0;accent-color:var(--teal)}
.addon-win .iot.warn progress{accent-color:var(--amber)}
.addon-win .tips{border:1px solid var(--line2);border-radius:12px;padding:0 2px 0 14px}
.addon-win .tips.off{opacity:.55}
.addon-win .tips>*+*{border-top:1px solid var(--line)}
.addon-win .tiplist{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 24px}
.addon-win .tiprow{display:flex;align-items:center;gap:4px;min-height:52px}
.addon-win .tiplist .tiprow{border-top:1px solid var(--line)}
.addon-win .tiplist .tiprow:nth-child(-n+2){border-top:0}
.addon-win .tiprow b{flex:1;min-width:0;font-size:15px;font-weight:600}
.addon-win .tiplook{display:grid;place-items:center;flex:none;width:44px;height:44px;padding:0;border-radius:10px;background:transparent;color:var(--muted);cursor:pointer}
.addon-win .tiplook:hover{background:var(--line);color:var(--fg)}
.addon-win .tiplook svg,.addon-win .tipfold svg{display:block;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.addon-win .tipfold{display:flex;align-items:center;gap:10px;width:calc(100% + 16px);min-height:52px;margin:0 -2px 0 -14px;padding:0 14px;border-radius:11px;outline-offset:-2px;background:transparent;color:var(--fg);text-align:left;font:400 15px/1.3 system-ui,sans-serif;cursor:pointer}
.addon-win .tipfold .done{flex:none;color:var(--teal-fg)}
.addon-win .tipfold .show{display:flex;align-items:center;gap:6px;margin-left:auto;color:var(--muted);font-size:14px}
.addon-win .tipfold:hover .show{color:var(--fg)}
.addon-win .tipfold[aria-expanded=true] .show svg{transform:rotate(180deg)}
.addon-win .tiprow .pill{flex:none}
body:has(dialog.addon-win[open]){overflow:hidden}
@media (max-width:860px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:600px){
.tiles{gap:12px}.tile{min-height:188px;padding:14px}.tile b{font-size:16px}
dialog.addon-win{width:100vw;max-width:none;margin:auto 0 0;border-radius:18px 18px 0 0;border-width:1px 0 0}
.addon-win .in{padding:16px 16px calc(16px + env(safe-area-inset-bottom))}.addon-win .cols,.addon-win .tiplist{grid-template-columns:minmax(0,1fr)}.addon-win .tiplist .tiprow:nth-child(2){border-top:1px solid var(--line)}
}`;

  // ---------- Pictures (360 x 170): constants of this file, never text from the backend ----------
  const PHONE = '<rect x="44" y="12" width="82" height="142" rx="13" fill="#141d1a" stroke="#33433e" stroke-width="2"/>';
  const TO_PAGER = '<path d="M158 82h34M184 74l8 8-8 8" fill="none" stroke="#ef9f27" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="272" cy="82" r="66" fill="#050807" stroke="#33433e" stroke-width="5"/>';
  const ART = {
    channels: TO_PAGER + '<rect x="24" y="34" width="118" height="96" rx="12" fill="#141d1a" stroke="#33433e" stroke-width="2"/><path d="M40 60a8 8 0 0 1 8 8M40 52a16 16 0 0 1 16 16M40.5 67.5h.01" fill="none" stroke="#ef9f27" stroke-width="3" stroke-linecap="round"/><text x="66" y="65" font-size="13" font-weight="700" fill="#e8efec">Feed</text><path d="M40 84h84M40 98h70M40 112h54" stroke="#53645e" stroke-width="5" stroke-linecap="round"/>'
      + '<path d="M266 40a7 7 0 0 1 7 7M266 33a14 14 0 0 1 14 14M266.5 46.5h.01" fill="none" stroke="#ef9f27" stroke-width="3" stroke-linecap="round"/><text class="disp" font-size="14" text-anchor="middle" fill="#e8efec"><tspan x="272" y="76">Neuer</tspan><tspan x="272" y="94">Radweg ist</tspan><tspan x="272" y="112">eröffnet</tspan></text>',
    guests: TO_PAGER + PHONE + '<rect x="53" y="26" width="64" height="18" rx="9" fill="#3a2a0c"/><text x="85" y="38.5" font-size="10" font-weight="700" text-anchor="middle" fill="#ef9f27">Gast</text><rect x="52" y="54" width="66" height="50" rx="7" fill="#0b1210" stroke="#33433e"/><text x="85" y="76" font-size="10" text-anchor="middle" fill="#e8efec">Alles Gute</text><text x="85" y="90" font-size="10" text-anchor="middle" fill="#e8efec">euch!</text><rect x="52" y="112" width="66" height="17" rx="6" fill="#1d9e75"/><text x="85" y="124" font-size="9" font-weight="700" text-anchor="middle" fill="#0b1210">Senden</text><text x="85" y="145" font-size="9" text-anchor="middle" fill="#a9b7b2">noch 2 Tage</text>'
      + '<text class="disp" font-size="16" text-anchor="middle" fill="#e8efec"><tspan x="272" y="78">Alles Gute</tspan><tspan x="272" y="99">euch!</tspan></text>',
    images: TO_PAGER + PHONE + '<rect x="52" y="24" width="66" height="16" rx="8" fill="#24302c"/><rect x="85" y="24" width="33" height="16" rx="8" fill="#1d9e75"/><text x="68" y="35.5" font-size="9" text-anchor="middle" fill="#c2cec9">Text</text><text x="101" y="35.5" font-size="9" font-weight="700" text-anchor="middle" fill="#0b1210">Bild</text><rect x="52" y="48" width="66" height="72" fill="#2c6f8f"/><circle cx="99" cy="68" r="8" fill="#f6c75b"/><path d="M52 104l20-25 16 18 12-13 18 21v15H52z" fill="#1c4a3c"/><circle cx="85" cy="84" r="31" fill="none" stroke="#e8efec" stroke-width="2" stroke-dasharray="4 4"/><rect x="52" y="128" width="66" height="17" rx="6" fill="#1d9e75"/><text x="85" y="140" font-size="9" font-weight="700" text-anchor="middle" fill="#0b1210">Senden</text>'
      + '<path d="M211 82a61 61 0 0 1 122 0z" fill="#2c6f8f"/><circle cx="300" cy="50" r="14" fill="#f6c75b"/><path d="M211 82a61 61 0 0 0 122 0q0-1-1-6l-20-18-22 23-28-34-49 28q-2 4-2 7z" fill="#1c4a3c"/>',
    help: '<path d="M36 22h206a12 12 0 0 1 12 12v24a12 12 0 0 1-12 12H60l-14 12V70H36a12 12 0 0 1-12-12V34a12 12 0 0 1 12-12z" fill="#24302c"/><text x="40" y="43" font-size="12" fill="#e8efec">Kann ich den Pager auch im</text><text x="40" y="60" font-size="12" fill="#e8efec">Büro-WLAN nutzen?</text>'
      + '<path d="M118 92h206a12 12 0 0 1 12 12v24a12 12 0 0 1-12 12h-10v12l-14-12H118a12 12 0 0 1-12-12v-24a12 12 0 0 1 12-12z" fill="#ef9f27"/><text x="122" y="113" font-size="12" font-weight="600" fill="#0b1210">Ja, wenn es keine Anmelde-</text><text x="122" y="130" font-size="12" font-weight="600" fill="#0b1210">seite hat.</text>',
    join: '<circle cx="128" cy="85" r="62" fill="#141d1a" stroke="#5aa9e6" stroke-width="4"/><circle cx="232" cy="85" r="62" fill="none" stroke="#1d9e75" stroke-width="4"/><path d="M180 51.500a62 62 0 0 1 0 67a62 62 0 0 1 0-67z" fill="#24302c"/>'
      + '<circle cx="96" cy="62" r="11" fill="#5aa9e6"/><circle cx="104" cy="110" r="11" fill="#5aa9e6"/><circle cx="258" cy="58" r="11" fill="#1d9e75"/><circle cx="264" cy="106" r="11" fill="#1d9e75"/><circle cx="180" cy="85" r="15" fill="#ef9f27"/>',
    vault: [['#ef9f27', 60, 180], ['', 120, 0], ['#ff699c', 180, 60], ['', 240, 0], ['#94b200', 300, 300]].map(([c, x, to]) => '<circle cx="' + x + '" cy="30" r="13" fill="#0b1210" stroke="' + (c || '#53645e') + '" stroke-width="3"/><circle cx="' + x + '" cy="30" r="5" fill="' + (c || '#53645e') + '"/>'
      + (c ? '<path d="M' + x + ' 30C' + x + ' 88 ' + to + ' 52 ' + to + ' 112" fill="none" stroke="' + c + '" stroke-width="7" stroke-linecap="round"/>' : '')).join('')
      + '<text class="disp" x="180" y="154" font-size="22" text-anchor="middle" fill="#74857f"><tspan fill="#ef9f27">B</tspan>7<tspan fill="#ff699c">s</tspan>K <tspan fill="#94b200">m</tspan>4<tspan fill="#ef9f27">r</tspan>Q<tspan fill="#ff699c">e</tspan>N</text>',
    rings: [[5, 22], [7, 33], [9, 44], [6, 55], [8, 66]].map(([n, r], i) => '<circle cx="180" cy="85" r="' + r + '" fill="none" stroke="' + (i === 2 ? '#ef9f27' : '#1d9e75') + '" stroke-opacity=".3"/>'
      + Array.from({ length: n }, (_, k) => { const a = (k + 0.3 * Math.sin(k * 7 + i * 3)) / n * Math.PI * 2 - Math.PI / 2; const at = (d) => (180 + d * Math.cos(a)).toFixed(1) + ' ' + (85 + d * Math.sin(a)).toFixed(1); return '<path d="M' + at(r - 3.5) + 'L' + at(r + 3.5) + '" stroke="' + (i === 2 ? '#ef9f27' : i < 2 ? '#1d9e75' : '#5fd3a8') + '" stroke-width="6" stroke-linecap="round"/>'; }).join('')).join(''),
    tips: '<rect x="62" y="12" width="236" height="146" rx="16" fill="#141d1a" stroke="#1d9e75" stroke-width="2"/><text x="82" y="38" font-size="11" font-weight="700" fill="#5fd3a8">NEU IN CIRCLECAST</text><text x="82" y="62" font-size="16" font-weight="700" fill="#e8efec">Bilder senden</text><text x="82" y="82" font-size="12" fill="#c2cec9">Kamera antippen, Foto wählen.</text><rect x="82" y="100" width="112" height="30" rx="8" fill="#1d9e75"/><text x="138" y="119.5" font-size="12" font-weight="700" text-anchor="middle" fill="#0b1210">Ausprobieren</text><text x="232" y="119.5" font-size="12" text-anchor="middle" fill="#c2cec9">Weiter</text><circle cx="168" cy="145" r="3.5" fill="#5fd3a8"/><circle cx="180" cy="145" r="3.5" fill="#33433e"/><circle cx="192" cy="145" r="3.5" fill="#33433e"/>',
  };

  // granted / field: the circle's own switch in GET operator and in circle-update.
  // text, hint: in the window; off: instead of the hint while it is off; confirm: before turning it off.
  // fact(circle, data, oldPagers): what stands at a circle that has it, warn: in amber.
  const ADDONS = [
    {
      key: 'channels', name: 'Kanäle', granted: 'channelsGranted', field: 'channelsAllowed',
      icon: 'M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14M5.5 18.5h.01',
      picture: 'Ein Feed schickt eine Schlagzeile auf den Pager',
      text: 'Nachrichten aus Feeds und Text-Kanälen erscheinen auf dem Pager.',
      hint: 'Der Moderator legt sie für seinen Circle an, jedes Gerät abonniert selbst.',
      off: 'Aus: Nichts wird abgerufen oder gesendet, Kanäle und Abos verschwinden von allen Seiten. Alles bleibt gespeichert.',
      confirm: 'Kanäle für alle Circles ausschalten?\n\nFeeds werden nicht mehr abgerufen, Kanäle und Abos verschwinden von Moderator-Seite, Sende-Seite, App und Home Assistant. Alles bleibt gespeichert und ist beim Einschalten wieder da.',
      fact: (c) => ({ text: c.channels && c.channels.total ? c.channels.active + ' von ' + c.channels.total + ' aktiv' : 'noch keine Kanäle' }),
    },
    {
      key: 'guests', name: 'Gäste-Links', granted: 'guestsGranted', field: 'guestsAllowed',
      icon: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6',
      picture: 'Ein Gast schreibt am Handy, der Pager zeigt den Text',
      text: 'Leute ohne Gerät schreiben über einen Link auf die Pager.',
      hint: 'Ein Link gilt 1 bis 3 Tage. Du erstellst ihn, der Moderator kann ihn widerrufen.',
      off: 'Aus: Neue Gäste-Links lassen sich nicht erstellen, vorhandene senden nicht mehr. Sie laufen weiter ab und gelten beim Einschalten wieder.',
      confirm: 'Gäste-Links für alle Circles ausschalten?\n\nVorhandene Links senden nicht mehr, bis du sie wieder einschaltest. Was schon wartet, wird noch zugestellt.',
      fact: (c) => ({ text: c.guests ? c.guests + (c.guests === 1 ? ' Link gültig' : ' Links gültig') : 'keine Links' }),
    },
    {
      key: 'images', name: 'Bilder', granted: 'imagesGranted', field: 'imagesAllowed',
      icon: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9h.01',
      picture: 'Ein Foto wird am Handy rund zugeschnitten und erscheint auf dem Pager',
      text: 'Fotos statt Text senden, passend zum runden Display zugeschnitten.',
      hint: 'Zählt wie eine Nachricht. Pager brauchen Firmware v0.9.0.',
      off: 'Aus: Niemand kann Bilder senden. Was schon wartet, wird noch zugestellt.',
      confirm: 'Bilder für alle Circles ausschalten?\n\nDer Knopf mit der Kamera verschwindet. Was schon wartet, wird noch zugestellt.',
      fact: (c, data, oldPagers) => {
        const old = oldPagers(c);
        return old ? { text: old + (old === 1 ? ' Pager braucht' : ' Pager brauchen') + ' Update', warn: true } : { text: 'alle Pager bereit' };
      },
    },
    {
      key: 'help', name: 'Hilfe', granted: 'helpGranted', field: 'helpAllowed',
      icon: 'M12 21a9 9 0 1 0-8-4.9L3 21l4.9-1a9 9 0 0 0 4.1 1zM9.6 9.4a2.5 2.5 0 1 1 3.4 2.6c-.7.3-1 .8-1 1.5M12 16.6h.01',
      picture: 'Eine Frage und deine Antwort darauf',
      text: 'Fragen und Antworten in der App und auf der Sende-Seite, dazu Anfragen direkt an dich.',
      hint: 'Beides pflegst du im Tab Hilfe.',
      off: 'Aus: Niemand sieht die Hilfe oder kann etwas fragen. Fragen, Antworten und Anfragen bleiben gespeichert.',
      confirm: 'Hilfe für alle Circles ausschalten?\n\nWer auf eine Antwort wartet, sieht sie erst, wenn die Hilfe wieder an ist.',
      fact: () => ({ text: '' }),
    },
    {
      key: 'join', name: 'Mehrere Circles', granted: 'joinGranted', field: 'joinAllowed',
      icon: 'M9 6a6 6 0 1 0 .01 0zM15 6a6 6 0 1 0 .01 0z',
      picture: 'Zwei Kreise überschneiden sich, ein Gerät gehört zu beiden',
      text: 'Ein Gerät kann zusätzlich anderen Circles beitreten. Der Moderator lädt mit einer PIN ein.',
      hint: 'Höchstens 6 Circles pro Gerät. Der Schalter gilt für den Circle, dem jemand beitritt.',
      off: 'Aus: Niemand kann neu dazukommen. Wer schon dabei ist, bleibt es.',
      confirm: 'Mehrere Circles für alle ausschalten?\n\nNiemand kann neu dazukommen. Wer schon dabei ist, bleibt es und kann weiter entfernt werden.',
      fact: (c) => { const n = (c.writers || 0) + (c.listeners || 0); return { text: n ? n + (n === 1 ? ' Gerät' : ' Geräte') + ' aus anderen Circles' : '' }; },
    },
    {
      key: 'vault', name: 'Tresor', granted: 'vaultGranted', field: 'vaultAllowed',
      icon: 'M4 4h16v15H4zM12 8.500a3 3 0 1 0 .01 0zM12 8.500V7M12 16v-1.500M9 11.500H7.500M16.500 11.500H15M7 19v2M17 19v2',
      picture: 'Bunte Kabel stecken in Buchsen, die Nachricht darunter ist erst halb lesbar',
      text: 'Geheime Nachrichten, die der Circle gemeinsam mit Kabeln und Rätseln öffnet.',
      hint: 'Für Circles mit 2 bis 8 Geräten, die schreiben dürfen.',
      off: 'Aus: Niemand kann geheime Nachrichten senden oder Kabel stecken. Deine Auswahl bleibt gespeichert.',
      confirm: 'Tresor für alle Circles ausschalten?\n\nLaufende Spiele ruhen, ihre 24 Stunden laufen aber weiter.',
      fact: () => ({ text: '' }),
      // The number stands under its circle, with what it means there (Patch 141)
      steps: {
        field: 'vaultPerDay', min: 1, max: 10, title: 'Limit pro Gerät', unit: 'am Tag', label: 'geheime Nachrichten pro Gerät und Tag',
        explain: (c) => {
          const n = c.players || 0, per = c.vaultPerDay;
          if (n < 2) return { text: 'Hier ' + (n ? 'darf nur 1 Gerät' : 'darf noch kein Gerät') + ' schreiben. Der Tresor braucht mindestens 2.', warn: true };
          if (n > 8) return { text: 'Hier dürfen ' + n + ' Geräte schreiben. Der Tresor geht nur bis 8.', warn: true };
          return { text: 'Jedes der ' + n + ' Geräte darf am Tag ' + (per === 1 ? '1 geheime Nachricht' : per + ' geheime Nachrichten') + ' senden, zusammen höchstens ' + n * per + '.' };
        },
      },
    },
    {
      key: 'rings', name: 'Jahresringe', granted: 'ringsGranted', field: 'ringsAllowed',
      icon: 'M12 10a2 2 0 1 0 .01 0zM12 6a6 6 0 1 0 .01 0zM12 2.500a9.500 9.500 0 1 0 .01 0z',
      picture: 'Fünf Ringe aus kurzen Strichen, einer davon in Amber',
      text: 'Jede Nachricht wird ein Strich: Woche, Monat, Jahr und alles seit Beginn als Ringe.',
      hint: 'Jedes Gerät sieht alle Circles zusammen, in denen es ist. Der Schalter gilt für seinen Heimat-Circle. Gezählt wird immer und nur der Zeitpunkt, kein Text und kein Name.',
      off: 'Aus: Niemand sieht die Ringe. Gezählt wird weiter, beim Einschalten fehlt nichts.',
      confirm: 'Jahresringe für alle Circles ausschalten?\n\nDie Ringe verschwinden von allen Seiten. Gezählt wird weiter.',
      fact: () => ({ text: '' }),
    },
    {
      key: 'tips', name: 'Tutorial', granted: 'tipsGranted', field: 'tipsAllowed',
      icon: 'M9.5 21h5M9 18h6M8.5 14.5a6 6 0 1 1 7 0c-.4.4-.5 1-.5 1.5H9c0-.5-.1-1.1-.5-1.5z',
      picture: 'Eine Tipp-Karte mit dem Knopf Ausprobieren',
      text: 'Kurze Tipps zeigen neue Funktionen, jeden einmal pro Gerät.',
      hint: 'Jeder Patch bringt seinen Tipp als Entwurf mit. Nach der Abnahme gibst du ihn unten frei.',
      off: 'Aus: Niemand sieht Tipps. Wer einen schon kennt, bekommt ihn auch später nicht nochmal.',
      confirm: 'Tutorial für alle Circles ausschalten?\n\nWas schon gesehen wurde, bleibt gemerkt.',
      fact: () => ({ text: '' }),
    },
  ];

  // What a tile says about its circles: { shown: circles by name, rest: text after them }.
  // Always every circle by its name (Patch 106), a count says nothing.
  function where(addon, on, circles) {
    if (!on) return { shown: [], rest: 'Aus' };
    const mine = circles.filter((c) => c[addon.granted]);
    return { shown: mine, rest: mine.length ? '' : 'Noch kein Circle' };
  }

  // box: gets the tiles; summary: element for "5 von 6 an"; api, toast, reload: the page's own;
  // oldPagers(circle): pagers that can't show pictures yet. Returns { render(data) }.
  function create({ box, summary, api, toast, reload, oldPagers }) {
    const doc = root.document;
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const svg = (cls, view, inner) => { const s = el('span', cls); s.innerHTML = '<svg viewBox="' + view + '" aria-hidden="true">' + inner + '</svg>'; return s; };
    doc.head.append(el('style', null, CSS));
    box.classList.add('tiles');
    const win = el('dialog', 'addon-win');
    win.setAttribute('aria-labelledby', 'addonWinName');
    win.addEventListener('click', (e) => { if (e.target === win) win.close(); });   // the backdrop
    // Escape over a tip card closes only the card
    let card = false;
    win.addEventListener('keydown', (e) => { card = e.key === 'Escape' && root.TipSheet.isOpen; }, true);
    win.addEventListener('cancel', (e) => { if (card) { card = false; e.preventDefault(); } });
    const content = el('div');   // a tip card opens beside it and survives the minute's refresh
    win.append(content);
    win.addEventListener('close', () => { const k = open; open = null; focus(box, 'open-' + k); });
    doc.body.append(win);
    let data = null;
    let open = null;    // key of the add-on in the window
    let tipsShown = new Set();   // groups whose released tips are unfolded
    let busy = false;   // a change is on its way: the window waits for its result
    let error = '';

    const isOn = (a) => !!(data.addons && data.addons[a.key]);
    const focus = (where_, k) => { const e = where_.querySelector('[data-k="' + k + '"]') || (k.startsWith('tip-') && where_.querySelector('[data-k=tipfold-' + root.Tips.groupOf(root.Tips.byId(k.slice(4))).key + ']')); if (e) e.focus({ preventScroll: true }); };
    // Fills a box again without losing the keyboard's place
    function fill(target, nodes) {
      const at = target.contains(doc.activeElement) ? doc.activeElement.dataset.k : null;
      target.replaceChildren(...nodes);
      if (at) focus(target, at);
    }
    function toggle(k, label, checked, onChange) {
      const tap = el('label', 'tap');
      const s = el('input', 'switch'); s.type = 'checkbox'; s.checked = checked; s.disabled = busy; s.dataset.k = k;
      s.setAttribute('role', 'switch'); s.setAttribute('aria-label', label);
      s.addEventListener('change', () => onChange(s));
      tap.append(s);
      return tap;
    }
    // The toast is behind an open window, so an error also stands in it
    async function change(calls, done, k) {
      busy = true; error = '';
      let failed = '';
      for (const [action, body] of calls) {
        let r;
        try { r = await api(action, body); } catch (err) {
          if (err.message === 'unauthorized') { busy = false; return; }   // the page is back at the login
          failed = 'Keine Verbindung zum Backend.';
          break;
        }
        if (!r.res.ok) { failed = (r.body && r.body.error) || 'Fehlgeschlagen'; break; }
      }
      busy = false; error = failed;
      toast(failed || done);
      await reload();
      if (data) render(data);   // also after a failed reload: the switches show what is stored
      // The switch was locked meanwhile and lost the focus
      if (doc.activeElement === doc.body || doc.activeElement === win) focus(open ? win : box, k);
    }
    const globalSwitch = (a, k) => toggle(k, a.name + ' für alle Circles', isOn(a), (s) => {
      if (!s.checked && !root.confirm(a.confirm)) { s.checked = true; return; }
      s.disabled = true;
      change([['addon-set', { addon: a.key, on: s.checked }]], a.name + (s.checked ? ' eingeschaltet' : ' ausgeschaltet'), k);
    });

    function renderTiles() {
      if (summary) summary.textContent = ADDONS.filter(isOn).length + ' von ' + ADDONS.length + ' an';
      fill(box, ADDONS.map((a) => {
        const on = isOn(a);
        const tile = el('article', 'card tile' + (on ? '' : ' off'));
        const btn = el('button', 'open'); btn.type = 'button'; btn.dataset.k = 'open-' + a.key;
        btn.setAttribute('aria-label', a.name + ' öffnen'); btn.setAttribute('aria-haspopup', 'dialog');
        btn.addEventListener('click', () => { open = a.key; tipsShown = new Set(); error = ''; renderWindow(); win.showModal(); win.scrollTop = 0; });
        const head = el('div', 'tile-top');
        head.append(svg('addon-icon', '0 0 24 24', '<path d="' + a.icon + '"/>'), globalSwitch(a, 'on-' + a.key));
        const line = el('div', 'where');
        const w = where(a, on, data.circles);
        line.append(...w.shown.map(root.CircleTag.create));
        if (w.rest) line.append(el('span', null, w.rest));
        tile.append(btn, head, el('b', null, a.name), line);
        return tile;
      }));
    }

    // The tips for the users. Drafts wait in the open, the released ones are behind one line that says so.
    // The eye shows the card as the users see it, the switch releases it.
    function tipRow(tip, released) {
      const row = el('div', 'tiprow');
      const look = el('button', 'tiplook'); look.type = 'button'; look.dataset.k = 'look-' + tip.id;
      look.title = 'Vorschau'; look.setAttribute('aria-label', 'Vorschau: ' + tip.title);
      look.append(svg('', '0 0 24 24', '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'));
      look.addEventListener('click', () => root.TipSheet.open([tip], { into: win }));   // only the preview: nothing is stored
      row.append(el('b', null, tip.title));
      if (!released) row.append(el('span', 'pill amber', 'Entwurf'));
      row.append(look, toggle('tip-' + tip.id, tip.title + ' freigeben', released, (s) => {
        s.disabled = true;
        change([['tip-release', { id: tip.id, on: s.checked }]], s.checked ? 'Tipp freigegeben' : 'Tipp zurückgenommen', 'tip-' + tip.id);
      }));
      return row;
    }

    // Two lists: what everyone who sends gets, and what the moderator gets (Patch 113)
    const tipSection = (on) => root.Tips.GROUPS.map((g) => tipGroup(g, on));
    function tipGroup(group, on) {
      const tips = root.Tips.TIPS.filter((t) => root.Tips.groupOf(t) === group);
      const shown = tipsShown.has(group.key);
      const isOut = (t) => !!(data.tips && data.tips[t.id]);
      const drafts = tips.filter((t) => !isOut(t));
      const released = tips.filter(isOut);
      const sub = el('div', 'sub');
      sub.append(el('b', null, group.name), el('span', 'meta', group.where));
      const list = el('div', 'tips' + (on ? '' : ' off'));
      for (const tip of drafts) list.append(tipRow(tip, false));
      if (released.length) {
        const fold = el('button', 'tipfold'); fold.type = 'button'; fold.dataset.k = 'tipfold-' + group.key;
        fold.setAttribute('aria-expanded', String(shown));
        const show = el('span', 'show', shown ? 'Ausblenden' : 'Anzeigen');
        show.append(svg('', '0 0 24 24', '<path d="M6 9l6 6 6-6"/>'));
        const all = !drafts.length;
        fold.append(svg('done', '0 0 24 24', '<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
          el('span', null, (all && released.length > 1 ? 'Alle ' : '') + released.length + (released.length === 1 ? ' Tipp' : ' Tipps') + ' freigegeben'), show);
        fold.addEventListener('click', () => { if (!tipsShown.delete(group.key)) tipsShown.add(group.key); renderWindow(); focus(win, 'tipfold-' + group.key); });
        list.append(fold);
        if (shown) {
          const rows = el('div', 'tiplist');
          for (const tip of released) rows.append(tipRow(tip, true));
          list.append(rows);
        }
      }
      const box = el('div');
      box.append(sub, list);
      return box;
    }

    // The setting of a circle, right under its name and with its colour at the side: what is counted,
    // the number, and a sentence that says what it means for this circle (Patch 141)
    function rule(a, c) {
      const { title, explain } = a.steps;
      const says = explain(c);
      const box = el('div', 'rule');
      if (c.color) box.style.setProperty('--c', c.color);
      if (!says.warn) {
        const line = el('div'); line.append(el('span', null, title), stepper(a, c));
        box.append(line);
      }
      box.append(el('div', 'meta' + (says.warn ? ' warn' : ''), says.text));
      return box;
    }
    // A number per circle with - and + (Patch 133)
    function stepper(a, c) {
      const { field, min, max, label, unit } = a.steps;
      const value = c[field];
      const box = el('span', 'steps');
      const btn = (sign, by, word) => {
        const b = el('button', null, sign); b.type = 'button'; b.dataset.k = 'step' + by + '-' + c.id;
        b.setAttribute('aria-label', word + ' ' + label + ' für ' + c.name);
        b.disabled = busy || value + by < min || value + by > max;
        b.addEventListener('click', () => {
          for (const x of box.querySelectorAll('button')) x.disabled = true;
          change([['circle-update', { circleId: c.id, [field]: value + by }]], '„' + c.name + '“: ' + (value + by) + ' am Tag', b.dataset.k);
        });
        return b;
      };
      const now = el('b', null, String(value)); now.append(' ', el('small', null, unit));
      box.append(btn('−', -1, 'Weniger'), now, btn('+', 1, 'Mehr'));
      return box;
    }
    // What everything together costs at worst (lib/iot-budget.js); over the limit the backend refuses
    function iotBox(est) {
      const n = (v) => Number(v).toLocaleString('de-DE');
      const box = el('div', 'iot' + (est.daily > est.warn ? ' warn' : ''));
      const line = el('div'); line.append(el('span', null, 'IoT Hub, alle Circles'), el('b', null, n(est.daily) + ' von ' + n(est.limit)));
      const bar = el('progress'); bar.max = est.limit; bar.value = Math.min(est.daily, est.limit); bar.setAttribute('aria-hidden', 'true');
      box.append(line, bar, el('div', 'meta', 'So viele Nachrichten am Tag wären es, wenn jeder sein Limit ausschöpft, normale mitgezählt. Mehr als ' + n(est.limit) + ' gehen nicht.'));
      return box;
    }

    function renderWindow() {
      const a = ADDONS.find((x) => x.key === open);
      if (!a) return;
      const on = isOn(a);
      const mine = data.circles.filter((c) => c[a.granted]);
      const every = data.circles.length > 0 && mine.length === data.circles.length;
      const inner = el('div', 'in' + (on ? '' : ' off'));

      const top = el('div', 'top');
      const title = el('div', 'grow');
      const h = el('h3', null, a.name); h.id = 'addonWinName';
      title.append(h, el('div', 'meta', on ? 'An · ' + mine.length + ' von ' + data.circles.length + ' Circles' : 'Aus · deine Auswahl bleibt gespeichert'));
      const close = svg('', '0 0 24 24', '<path d="M6 6l12 12M18 6L6 18"/>').firstChild;
      const x = el('button', 'ghost close'); x.type = 'button'; x.dataset.k = 'close'; x.setAttribute('aria-label', 'Schließen'); x.append(close);
      x.addEventListener('click', () => win.close());
      top.append(svg('addon-icon', '0 0 24 24', '<path d="' + a.icon + '"/>'), title, globalSwitch(a, 'global'), x);

      const left = el('div');
      const art = svg('art', '0 0 360 170', ART[a.key]); art.style.display = 'block';
      art.setAttribute('role', 'img'); art.setAttribute('aria-label', a.picture);
      left.append(art, el('p', null, a.text), el('p', 'meta', on ? a.hint : a.off));

      const right = el('div');
      const sub = el('div', 'sub');
      const all = el('button', 'link', every ? 'Alle aus' : 'Alle an'); all.type = 'button'; all.dataset.k = 'all';
      all.disabled = busy || !data.circles.length;
      all.addEventListener('click', () => {
        const todo = data.circles.filter((c) => !!c[a.granted] === every);
        change(todo.map((c) => ['circle-update', { circleId: c.id, [a.field]: !every }]), a.name + (every ? ' für alle gesperrt' : ' für alle freigegeben'), 'all');
        renderWindow();   // locked until it is done
      });
      sub.append(el('b', null, 'Circles'), all);
      const rows = el('div', 'rows' + (on ? '' : ' off'));
      for (const c of data.circles) {
        const has = !!c[a.granted];
        const row = el('div', 'rowc');
        const fact = has ? a.fact(c, data, oldPagers) : { text: '' };
        const name = el('span', 'name'); name.append(root.CircleTag.create(c));
        row.append(name, el('span', 'meta' + (fact.warn ? ' warn' : ''), fact.text));
        row.append(
          toggle('c-' + c.id, a.name + ' für ' + c.name, has, (s) => {
            s.disabled = true;
            change([['circle-update', { circleId: c.id, [a.field]: s.checked }]], a.name + ' für „' + c.name + '“ ' + (s.checked ? 'freigegeben' : 'gesperrt'), 'c-' + c.id);
          }));
        if (has && a.steps) { row.classList.add('has-rule'); row.append(rule(a, c)); }
        rows.append(row);
      }
      right.append(sub, rows);
      if (on && a.steps && data.iotEstimate) right.append(iotBox(data.iotEstimate));
      if (error) { const m = el('div', 'msg bad', error); m.setAttribute('role', 'alert'); right.append(m); }
      const cols = el('div', 'cols'); cols.append(left, right);
      inner.append(top, cols);
      if (a.key === 'tips') inner.append(...tipSection(on));
      const y = win.scrollTop;
      fill(content, [inner]);
      win.scrollTop = y;
    }

    function render(d) {
      data = d;
      if (busy) return;   // the minute's refresh must not turn a switch back that is on its way
      renderTiles();
      if (open) renderWindow();
    }
    return { render };
  }

  const api = { ADDONS, ART, where, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.AddonTiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
