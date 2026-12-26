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

  // The new look (Patch 104) shows the home circle as chosen while nothing else is: taps then start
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
    if (!chosen.length) return 'Senden';
    if (chosen.length === 1) return 'An ' + label(targets.find((t) => t.id === chosen[0])) + ' senden';
    return 'An ' + chosen.length + ' Circles senden';
  }

  // The tightest length limit of the chosen circles
  const maxLength = (chosen, targets) => Math.min(...targets.filter((t) => chosen.includes(t.id)).map((t) => t.maxLength));

  // "Heute noch 2 Nachrichten" in one circle
  function left(t) {
    const n = Math.max(0, t.maxPerDay - t.sentToday);
    return n === 1 ? 'Heute noch 1 Nachricht' : 'Heute noch ' + n + ' Nachrichten';
  }

  // Line under a circle in the list: "Dein Circle · heute noch 4"
  function note(t) {
    const left = Math.max(0, t.maxPerDay - t.sentToday);
    const state = !left ? 'heute keine mehr' : t.waiting >= t.maxWaiting ? 'deine letzte wartet noch' : 'heute noch ' + left;
    return (t.home ? 'Dein Circle · ' : '') + state;
  }

  // Why it can't go now, or null: the first chosen circle at its daily or waiting limit, or, for a
  // picture, without the add-on (Patch 93)
  function blocked(chosen, targets, { image = false } = {}) {
    for (const t of targets) {
      if (!chosen.includes(t.id)) continue;
      if (image && !t.images) return 'In ' + label(t) + ' sind Bilder nicht eingeschaltet.';
      if (t.sentToday >= t.maxPerDay) return 'In ' + label(t) + ' hast du heute schon ' + t.sentToday + ' von ' + t.maxPerDay + '.';
      if (t.waiting >= t.maxWaiting) return 'In ' + label(t) + ' wartet deine letzte Nachricht noch.';
    }
    return null;
  }

  // "TIC: Platz 2 · OOC: wartet" for one send, from the waiting copies of the status
  function statusLine(copies, sendId) {
    return copies.filter((c) => c.sendId === sendId)
      .map((c) => (c.tag || c.name) + ': ' + (c.position ? 'Platz ' + c.position : 'wartet')).join(' · ');
  }

  // The waiting copies grouped by send, oldest first: [{ sendId, text, copies: [...] }]
  function groups(copies) {
    const map = new Map();
    for (const c of copies) {
      if (!map.has(c.sendId)) map.set(c.sendId, { sendId: c.sendId, text: c.text, copies: [] });
      map.get(c.sendId).copies.push(c);
    }
    return [...map.values()];
  }

  return { label, opensList, withoutAt, choose, chooseHome, shortcut, buttonText, maxLength, left, note, blocked, statusLine, groups };
});
