// The "@" choice of the send page (Patch 89; since 91 for every device that may write into several
// circles): which circles a message goes to.
// Pure functions, shared by the send page and the backend tests (node --test).
// targets: from POST /api/status, [{ id, name, tag, color, home, waiting, sentToday, maxPerDay,
// maxWaiting, maxLength }], the home circle first. A choice is an array of circle IDs in the
// order of targets; empty means "as before: the home circle only".
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SendChoice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const label = (t) => (t ? t.tag || t.name : '');

  // "@" only as the very first character opens the list; anywhere else it is a normal character
  const opensList = (text) => typeof text === 'string' && text.startsWith('@');
  const withoutAt = (text) => (opensList(text) ? text.slice(1) : text);

  // In the order of targets, without unknown IDs
  const ordered = (ids, targets) => targets.map((t) => t.id).filter((id) => ids.includes(id));

  // pick: a circle ID (toggles it), "others" (every circle but home) or "all" (with home)
  function choose(chosen, pick, targets) {
    if (pick === 'all') return targets.map((t) => t.id);
    if (pick === 'others') return targets.filter((t) => !t.home).map((t) => t.id);
    const set = new Set(chosen);
    if (!set.delete(pick)) set.add(pick);
    return ordered([...set], targets);
  }

  // The list (Patch 104) shows the home circle as chosen while nothing else is: taps then start
  // from it, and only the home circle is again the empty choice. The last one stays.
  function chooseHome(chosen, pick, targets) {
    const home = targets.filter((t) => t.home).map((t) => t.id);
    const next = choose(chosen.length ? chosen : home, pick, targets);
    if (!next.length) return chosen;
    return next.length === 1 && next[0] === home[0] ? [] : next;
  }

  // Shortcuts that match the choice exactly (for the pressed state of their buttons)
  function shortcut(chosen, targets) {
    const others = targets.filter((t) => !t.home).map((t) => t.id);
    if (chosen.length === targets.length) return 'all';
    if (chosen.length === others.length && others.every((id) => chosen.includes(id)) && others.length) return 'others';
    return null;
  }

  function buttonText(chosen, targets) {
    if (!chosen.length) return T('Senden');
    if (chosen.length === 1) return T('An {0} senden', label(targets.find((t) => t.id === chosen[0])));
    return T('An {0} Circles senden', chosen.length);
  }

  // The tightest length limit of the chosen circles
  const maxLength = (chosen, targets) => Math.min(...targets.filter((t) => chosen.includes(t.id)).map((t) => t.maxLength));

  // "Heute noch 2 Nachrichten" in one circle
  function left(t) {
    const n = Math.max(0, t.maxPerDay - t.sentToday);
    return n === 1 ? T('Heute noch 1 Nachricht') : T('Heute noch {0} Nachrichten', n);
  }

  // Line under a circle in the list: "Dein Circle · heute noch 4"
  function note(t) {
    const left = Math.max(0, t.maxPerDay - t.sentToday);
    const state = !left ? T('heute keine mehr') : t.waiting >= t.maxWaiting ? T('deine letzte wartet noch') : T('heute noch {0}', left);
    return t.home ? T('Dein Circle · {0}', state) : state;
  }

  // Why it can't go now, or null: the first chosen circle at its daily or waiting limit, or, for a
  // picture, without the add-on (Patch 93). secret: that has its own daily limit (Patch 134)
  function blocked(chosen, targets, { image = false, secret = false } = {}) {
    for (const t of targets) {
      if (!chosen.includes(t.id)) continue;
      if (image && !t.images) return T('In {0} sind Bilder nicht eingeschaltet.', label(t));
      if (!secret && t.sentToday >= t.maxPerDay) return T('In {0} hast du heute schon {1} von {2}.', label(t), t.sentToday, t.maxPerDay);
      if (t.waiting >= t.maxWaiting) return T('In {0} wartet deine letzte Nachricht noch.', label(t));
    }
    return null;
  }

  return { label, opensList, withoutAt, choose, chooseHome, shortcut, buttonText, maxLength, left, note, blocked };
});
