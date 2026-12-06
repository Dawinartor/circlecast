// RSS 2.0, RSS 1.0 (RDF) and Atom into entries { id, title, link, date }, newest first where the
// feed has dates, else in the feed's order. fast-xml-parser without entity expansion (no DTD
// tricks); entities in titles are decoded later by condense.js. Throws on anything not a feed.
const { XMLParser, XMLValidator } = require('fast-xml-parser');

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: false,
  parseTagValue: false,
  trimValues: true,
});

const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
// Text of a node: a string, or { "#text": ... } when it has attributes
const text = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();

function atomLink(link) {
  const links = list(link);
  const alt = links.find((l) => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate')) ?? links[0];
  return typeof alt === 'object' ? String(alt['@_href'] ?? '') : text(alt);
}

function parseFeed(xml) {
  const source = String(xml ?? '');
  if (!source.trim() || XMLValidator.validate(source) !== true) throw new Error('not valid XML');
  const doc = parser.parse(source);
  let entries;
  if (doc.rss?.channel) {
    entries = list(doc.rss.channel.item).map((i) => ({
      id: text(i.guid) || text(i.link) || text(i.title), title: text(i.title), link: text(i.link), date: text(i.pubDate) || text(i['dc:date']),
    }));
  } else if (doc.feed) {
    entries = list(doc.feed.entry).map((e) => ({
      id: text(e.id) || atomLink(e.link) || text(e.title), title: text(e.title), link: atomLink(e.link), date: text(e.updated) || text(e.published),
    }));
  } else if (doc['rdf:RDF']) {
    entries = list(doc['rdf:RDF'].item).map((i) => ({
      id: text(i.link) || i['@_rdf:about'] || text(i.title), title: text(i.title), link: text(i.link), date: text(i['dc:date']),
    }));
  } else {
    throw new Error('neither RSS nor Atom');
  }
  // Without an ID or title an entry is useless; the same ID twice counts once
  const seen = new Set();
  entries = entries.filter((e) => e.id && e.title && !seen.has(e.id) && seen.add(e.id));
  const dated = entries.every((e) => Number.isFinite(Date.parse(e.date)));
  return dated ? entries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)) : entries;
}

module.exports = { parseFeed };
