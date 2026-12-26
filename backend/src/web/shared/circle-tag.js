// The tag of a circle: its name in a pill tinted with its colour, the same shape as the firmware versions
// (Patch 109). Used all over the operator page, so a circle looks the same everywhere.
(function (root) {
  'use strict';

  const CSS = `
.ctag{--c:var(--muted);display:inline-block;max-width:100%;box-sizing:border-box;padding:2px 9px;border-radius:99px;font:600 12px/1.5 system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;background:color-mix(in srgb,var(--c) 20%,var(--card));color:color-mix(in srgb,var(--c) 70%,#fff)}`;

  let styled = false;

  // circle: { name, color }; without a colour the tag is grey
  function create(circle) {
    const doc = root.document;
    if (!styled) {
      styled = true;
      const style = doc.createElement('style'); style.textContent = CSS; doc.head.append(style);
    }
    const tag = doc.createElement('span');
    tag.className = 'ctag';
    tag.textContent = circle.name;
    tag.title = circle.name;   // a long name is cut off
    if (circle.color) tag.style.setProperty('--c', circle.color);
    return tag;
  }

  root.CircleTag = { create };
})(typeof window !== 'undefined' ? window : globalThis);
