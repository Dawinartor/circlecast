// Script of the project page (index.html): demo, cases, wiring and the switches around the firmware.
// Flashing in the browser is in flash.js, loaded with the first click on "Pager verbinden".
(function () {
  const $ = (id) => document.getElementById(id);
  const { pager, ANGLES } = window.CirclePager;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  // Marks the pressed button of a group and shows what belongs to it
  function choose(group, button) {
    for (const b of group.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
  }
  function showOnly(section, value) {
    for (const el of section.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== value;
  }
  function onPick(group, action) {
    group.addEventListener('click', (ev) => {
      const button = ev.target.closest('button');
      if (!button) return;
      choose(group, button);
      action(button);
    });
  }

  // ---------- Menu on a phone ----------
  const menu = $('menu');
  const openMenu = (on) => menu.setAttribute('aria-expanded', String(on));
  const menuOpen = () => menu.getAttribute('aria-expanded') === 'true';
  menu.addEventListener('click', () => openMenu(!menuOpen()));
  $('nav').addEventListener('click', (ev) => { if (ev.target.closest('a')) openMenu(false); });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('header')) openMenu(false); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !menuOpen()) return;
    openMenu(false);
    menu.focus();
  });

  // ---------- Pager on top and the demo ----------
  const HERO = ['Kaffee um vier bei mir?', 'Bin gut angekommen ❤️', 'Heute Abend Pizza? 🍕'];
  const hero = pager($('hero'));
  let heroAt = 0;
  let heroNext = performance.now() + 2600;
  hero.show(HERO[0]);

  const circle = ANGLES.map((angle, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 300;
    canvas.style.left = 50 + 36 * Math.cos((angle * Math.PI) / 180) + '%';
    canvas.style.top = 50 + 36 * Math.sin((angle * Math.PI) / 180) + '%';
    if (!i) canvas.className = 'own';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', i ? 'Pager im Circle' : 'Dein Pager');
    $('ring').append(canvas);
    const p = pager(canvas);
    p.redraw();
    return p;
  });

  const STATUS = {
    idle: ['Im Alltag kommt sie irgendwann später an. Wann, bleibt eine Überraschung.', ''],
    waiting: ['Deine Nachricht wartet in der Schlange. Hier geht es schneller als in echt.', 'wait'],
    arriving: ['Jetzt ist sie dran.', 'wait'],
    shown: ['Angekommen. Sie bleibt stehen, bis die nächste kommt.', 'ok'],
    long: ['Passt so nicht aufs Display, bitte kürzer fassen.', 'error'],
    letters: ['Der Pager kennt nur einfache lateinische Buchstaben und seine zehn Emojis.', 'error'],
  };
  let phase;
  function setPhase(next) {
    phase = next;
    const status = $('demoStatus');
    [status.textContent, status.dataset.tone] = STATUS[phase];
    $('orbit').hidden = phase !== 'waiting';
    $('demoCenter').textContent = phase === 'waiting' ? 'In der Warteschlange' : '';
    $('demoSend').disabled = busy();
  }
  const busy = () => phase === 'waiting' || phase === 'arriving';
  setPhase('idle');

  $('demoText').addEventListener('input', () => { if (!busy()) setPhase('idle'); });
  $('samples').addEventListener('click', (ev) => {
    const button = ev.target.closest('button');
    if (!button) return;
    $('demoText').value = button.textContent;
    if (!busy()) setPhase('idle');
  });
  $('demoForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = $('demoText').value.trim();
    if (!text || busy()) return;
    const fit = window.CircleLayout.layout(text);
    if (!fit.fits) return setPhase(fit.unsupported ? 'letters' : 'long');
    setPhase('waiting');
    await wait(2200);
    circle.forEach((p, i) => (calm.matches ? p.show(text, i === 0) : p.play(text, i === 0, 1800)));
    setPhase('arriving');
    await wait(calm.matches ? 0 : 2550);
    setPhase('shown');
  });

  const redraw = () => [hero, ...circle].forEach((p) => p.redraw());
  window.CircleLayout.loadEmojis(redraw);
  document.fonts.load('600 20px "JetBrains Mono"').then(redraw, () => {});

  // ---------- Cases ----------
  let view = null;
  const shape = { model: 'magnet', color: '#23674d', open: 0 };
  function showCase() {
    if (!view) return;
    Object.assign(view, shape);
    view.draw();
  }
  onPick($('cases'), (b) => {
    shape.model = b.dataset.case;
    showOnly($('case'), shape.model);
    $('view').setAttribute('aria-label', 'Drehbares 3D-Modell: ' + b.querySelector('strong').textContent);
    showCase();
  });
  onPick($('colors'), (b) => { shape.color = b.dataset.color; showCase(); });
  $('open').addEventListener('input', (ev) => { shape.open = ev.target.value / 100; showCase(); });
  $('open').value = 0;   // browsers keep the old position over a reload

  // The models are loaded when someone gets near them
  new IntersectionObserver(async (entries, observer) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    observer.disconnect();
    try {
      const res = await fetch('/api/projekt/models.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      view = window.CaseViewer($('view'), await res.json());
    } catch (err) {
      console.error(err);
    }
    if (view) showCase();
    else $('view').closest('.stage').hidden = true;   // no WebGL or no models: the downloads still work
  }, { rootMargin: '600px' }).observe($('view'));

  function frame(now) {
    requestAnimationFrame(frame);
    if (calm.matches) return;
    if (hero.playing) {
      hero.tick(now);
      heroNext = now + 4200;
    } else if (now > heroNext) {
      heroAt = (heroAt + 1) % HERO.length;
      hero.play(HERO[heroAt]);
    }
    circle.forEach((p) => p.tick(now));
    if (view && !view.touched) {
      view.ry = (view.model === 'proto' ? -0.8 : -0.55) + Math.sin(now / 2600) * 0.3;
      view.draw();
    }
  }
  requestAnimationFrame(frame);

  // ---------- Wiring (firmware/src/pins.h; a test compares the two) ----------
  const WIRES = [
    // display pin, ESP32 pin, colour, its name, what it does
    ['GND', 'G', '#2f9e44', 'grün', 'Masse, der gemeinsame Bezugspunkt für Display und ESP32.'],
    ['VCC', '3.3', '#e5484d', 'rot', 'Strom für das Display: 3,3 Volt vom ESP32.'],
    ['SCL', 'GPIO 4', '#f2b705', 'gelb', 'Takt für die Datenübertragung. Trotz des Namens ist das SPI, kein I2C.'],
    ['SDA', 'GPIO 6', '#f07c2a', 'orange', 'Bilddaten zum Display (SPI). Auch das ist trotz des Namens kein I2C.'],
    ['RES', 'GPIO 3', '#3b74e8', 'blau', 'Reset: Startet das Display neu. Heißt auf manchen Platinen RST.'],
    ['DC', 'GPIO 10', '#111111', 'schwarz', 'Sagt dem Display, ob gerade Daten oder ein Befehl kommen.'],
    ['CS', 'GPIO 7', '#8f6bea', 'lila', 'Chip Select: Wählt das Display für die Übertragung aus.'],
    ['BLK', 'GPIO 5', '#e05cae', 'pink', 'Hintergrundlicht: Damit regelt die Firmware die Helligkeit.'],
  ].map(([name, to, color, colorName, info]) => ({ name, to, color, colorName, info, done: false }));
  const LEFT = ['GPIO 5', 'GPIO 6', 'GPIO 7', 'GPIO 8', 'GPIO 9', 'GPIO 10', 'GPIO 20', 'GPIO 21'];
  const RIGHT = ['5V', 'G', '3.3', 'GPIO 4', 'GPIO 3', 'GPIO 2', 'GPIO 1', 'GPIO 0'];
  const rowY = (i) => 122 + 35 * i;
  const svg = $('wires');
  let picked = WIRES[0];

  function el(name, attributes, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
    if (text) node.textContent = text;
    return node;
  }
  function pin(x, y, r, fill, stroke, label, textX, anchor, size) {
    const text = el('text', { x: textX, y: y + 5, 'font-size': size, 'text-anchor': anchor }, label);
    svg.append(el('circle', { cx: x, cy: y, r, fill, stroke, 'stroke-width': 2.5 }), text);
    return text;
  }
  const cables = el('g', {});
  svg.append(cables);
  WIRES.forEach((w, i) => {
    const left = LEFT.indexOf(w.to), y1 = rowY(i), y2 = rowY(left >= 0 ? left : RIGHT.indexOf(w.to));
    const d = left >= 0 ? `M280 ${y1}C383 ${y1} 383 ${y2} 486 ${y2}`
      : `M280 ${y1}C380 ${y1} 380 ${y2 + 17} 470 ${y2 + 17}L624 ${y2 + 17}Q644 ${y2 + 17} 644 ${y2}`;   // under the label to the far side
    const line = (stroke) => el('path', { d, fill: 'none', stroke, 'stroke-linecap': 'round' });
    w.halo = line('#0b0b0b');
    w.line = line(w.color);
    w.cable = el('g', { class: 'cable' });
    w.cable.append(w.halo, w.line);
    w.cable.addEventListener('click', () => pick(w));
    w.label = pin(280, y1, 8, w.color, '#e9d9a8', w.name, 263, 'end', 18);
    w.button = document.createElement('button');
    w.button.type = 'button';
    w.button.textContent = w.name;
    w.button.addEventListener('click', () => pick(w));
    $('wirePins').append(w.button);
  });
  const boardPins = [LEFT, RIGHT].flatMap((side, right) => side.map((name, i) => {
    const wire = WIRES.find((w) => w.to === name);
    const label = pin(right ? 644 : 486, rowY(i), 7, wire ? wire.color : '#1f2a26', wire ? '#e9d9a8' : '#6b7a74', name, right ? 628 : 502, right ? 'end' : 'start', 15);
    return { wire, label };
  }));

  function pick(wire) { picked = wire; drawWires(); }
  function drawWires() {
    for (const w of WIRES) {
      const on = w === picked;
      w.cable.setAttribute('opacity', on ? 1 : w.done ? 0.85 : 0.5);
      w.halo.setAttribute('stroke', on || w.name === 'DC' ? '#dcd9d0' : '#0b0b0b');   // black on black needs an edge
      w.halo.setAttribute('stroke-width', on ? 11 : 6);
      w.line.setAttribute('stroke-width', on ? 7 : 4);
      w.label.setAttribute('fill', on ? '#ffffff' : '#a9c0d4');
      w.button.setAttribute('aria-pressed', String(on));
      w.button.classList.toggle('done', w.done);
    }
    cables.append(...WIRES.filter((w) => w !== picked).map((w) => w.cable), picked.cable);   // picked one on top
    for (const { wire, label } of boardPins) label.setAttribute('fill', wire === picked ? '#ffffff' : wire ? '#c4d0cb' : '#8b9993');
    const count = WIRES.filter((w) => w.done).length, all = count === WIRES.length;
    $('wireColor').style.background = picked.color;
    $('wireName').textContent = picked.name + ' an ' + (picked.to === 'G' ? 'G (Masse)' : picked.to);
    $('wireInfo').textContent = picked.info + ' Im Bild ' + picked.colorName + '.';
    $('wireNext').textContent = all ? 'Noch einmal von vorn' : 'Sitzt, nächstes Kabel';
    $('wireProgress').textContent = all ? 'Alle Kabel sitzen. Weiter mit der Firmware.' : count + ' von ' + WIRES.length + ' Kabeln verbunden';
  }
  $('wireNext').addEventListener('click', () => {
    if (WIRES.every((w) => w.done)) {
      WIRES.forEach((w) => { w.done = false; });
      return pick(WIRES[0]);
    }
    picked.done = true;
    const i = WIRES.indexOf(picked);
    pick([...WIRES.slice(i + 1), ...WIRES.slice(0, i)].find((w) => !w.done) || picked);
  });
  drawWires();

  // ---------- Firmware ----------
  onPick($('ways'), (b) => showOnly($('firmware'), b.dataset.way));
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('commands').textContent);
      $('copy').textContent = 'Kopiert';
      await wait(2000);
      $('copy').textContent = 'Befehle kopieren';
    } catch {
      getSelection().selectAllChildren($('commands'));   // not allowed: at least mark them
    }
  });

  const note = (text, tone = '') => {
    $('flashNote').hidden = false;
    $('flashNote').textContent = text;
    $('flashNote').dataset.tone = tone;
  };
  if (!navigator.serial) {
    $('flash').disabled = true;
    note('Dieser Browser kann nicht auf USB zugreifen. Öffne die Seite am Computer in Chrome oder Edge oder nimm den Weg „Im Terminal“.');
  }
  $('flash').addEventListener('click', async () => {
    const bar = $('flashBar');
    const { file, sha256 } = $('firmware').dataset;
    $('flash').disabled = true;
    try {
      // First of all the browser's own window with the ports: it needs the click
      const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] });   // Espressif
      const { flash } = await import('/api/projekt/flash.js');
      await flash({
        port, url: '/api/firmware/' + file, sha256,
        onStep: (text) => note(text),
        onProgress: (percent) => { bar.hidden = false; bar.value = percent; },
      });
      note('Fertig. Der Pager startet neu und zeigt das Logo. Weiter geht es mit dem Koppeln.', 'ok');
    } catch (err) {
      if (err.name === 'NotFoundError') note('Kein Anschluss gewählt.');
      else {
        console.error(err);
        note(err.userText || 'Das hat nicht geklappt. Schließ andere Programme, die den Anschluss benutzen, steck den Pager neu ein und versuch es noch einmal.', 'error');
      }
    }
    bar.hidden = true;
    bar.value = 0;
    $('flash').disabled = false;
  });
})();
