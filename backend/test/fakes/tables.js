// In-memory stand-in for @azure/data-tables TableClient: the part CircleCast uses.
// getEntity/createEntity/updateEntity/upsertEntity/deleteEntity/listEntities with ETags and the
// status codes of the real service (404, 409, 412), and OData filters with
// eq ne gt ge lt le, and, or, not, parentheses, 'strings' (with '' inside), numbers, true/false.
// A property an entity doesn't have never matches (like Table Storage).

class TableError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

// ---------- Filter ----------
function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(' || ch === ')') { tokens.push({ t: ch }); i++; continue; }
    if (ch === "'") {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new Error(`Unterminated string in filter: ${src}`);
        if (src[i] === "'") {
          if (src[i + 1] === "'") { s += "'"; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      tokens.push({ t: 'value', v: s });
      continue;
    }
    const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*|^-?\d+(\.\d+)?/);
    if (!m) throw new Error(`Unexpected "${ch}" in filter: ${src}`);
    const word = m[0];
    i += word.length;
    if (/^-?\d/.test(word)) tokens.push({ t: 'value', v: Number(word) });
    else if (word === 'true' || word === 'false') tokens.push({ t: 'value', v: word === 'true' });
    else if (['and', 'or', 'not', 'eq', 'ne', 'gt', 'ge', 'lt', 'le'].includes(word)) tokens.push({ t: word });
    else tokens.push({ t: 'name', v: word });
  }
  return tokens;
}

function parseFilter(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const take = (t) => {
    const tok = tokens[pos];
    if (!tok || (t && tok.t !== t)) throw new Error(`Expected ${t} at ${pos} in filter: ${src}`);
    pos++;
    return tok;
  };
  function or() {
    let left = and();
    while (peek()?.t === 'or') { take(); const right = and(); const l = left; left = (e) => l(e) || right(e); }
    return left;
  }
  function and() {
    let left = unary();
    while (peek()?.t === 'and') { take(); const right = unary(); const l = left; left = (e) => l(e) && right(e); }
    return left;
  }
  function unary() {
    if (peek()?.t === 'not') { take(); const inner = unary(); return (e) => !inner(e); }
    if (peek()?.t === '(') { take('('); const inner = or(); take(')'); return inner; }
    return comparison();
  }
  function comparison() {
    const name = take('name').v;
    const op = take().t;
    const value = take('value').v;
    const read = (e) => (name === 'PartitionKey' ? e.partitionKey : name === 'RowKey' ? e.rowKey : e[name]);
    return (e) => {
      const a = read(e);
      if (a === undefined || a === null) return false;
      switch (op) {
        case 'eq': return a === value;
        case 'ne': return a !== value;
        case 'gt': return a > value;
        case 'ge': return a >= value;
        case 'lt': return a < value;
        case 'le': return a <= value;
        default: throw new Error(`Unknown operator ${op}`);
      }
    };
  }
  const fn = or();
  if (pos !== tokens.length) throw new Error(`Unexpected tokens at the end of filter: ${src}`);
  return fn;
}

// ---------- Table ----------
let etagCounter = 0;
const nextEtag = () => `W/"${++etagCounter}"`;
const key = (pk, rk) => `${pk}\u0000${rk}`;
function copy(e) {
  if (!e) return e;
  const out = JSON.parse(JSON.stringify(e));
  for (const [k, v] of Object.entries(e)) if (v instanceof Uint8Array) out[k] = new Uint8Array(v);   // binary fields
  return out;
}

class FakeTableClient {
  constructor(name) {
    this.tableName = name;
    this.rows = new Map();   // key -> entity (with etag)
    this.filters = [];       // every filter that was used, for tests
  }

  async createTable() {}

  async getEntity(partitionKey, rowKey) {
    const e = this.rows.get(key(partitionKey, rowKey));
    if (!e) throw new TableError(404, 'ResourceNotFound');
    return copy(e);
  }

  async createEntity(entity) {
    const k = key(entity.partitionKey, entity.rowKey);
    if (this.rows.has(k)) throw new TableError(409, 'EntityAlreadyExists');
    const stored = { ...copy(entity), etag: nextEtag() };
    this.rows.set(k, stored);
    return { etag: stored.etag };
  }

  async updateEntity(entity, mode = 'Merge', options = {}) {
    const k = key(entity.partitionKey, entity.rowKey);
    const existing = this.rows.get(k);
    if (!existing) throw new TableError(404, 'ResourceNotFound');
    if (options.etag && options.etag !== '*' && options.etag !== existing.etag) throw new TableError(412, 'UpdateConditionNotSatisfied');
    const { etag, ...rest } = copy(entity);
    const stored = mode === 'Replace' ? { ...rest } : { ...existing, ...rest };
    stored.etag = nextEtag();
    this.rows.set(k, stored);
    return { etag: stored.etag };
  }

  async upsertEntity(entity, mode = 'Merge') {
    const k = key(entity.partitionKey, entity.rowKey);
    const existing = this.rows.get(k);
    const { etag, ...rest } = copy(entity);
    const stored = existing && mode !== 'Replace' ? { ...existing, ...rest } : { ...rest };
    stored.etag = nextEtag();
    this.rows.set(k, stored);
    return { etag: stored.etag };
  }

  async deleteEntity(partitionKey, rowKey, options = {}) {
    const existing = this.rows.get(key(partitionKey, rowKey));
    if (!existing) throw new TableError(404, 'ResourceNotFound');
    if (options.etag && options.etag !== '*' && options.etag !== existing.etag) throw new TableError(412, 'UpdateConditionNotSatisfied');
    this.rows.delete(key(partitionKey, rowKey));
  }

  listEntities(options = {}) {
    const filter = options.queryOptions?.filter;
    if (filter) this.filters.push(filter);
    const match = filter ? parseFilter(filter) : () => true;
    const rows = [...this.rows.values()]
      .filter(match)
      .sort((a, b) => (a.partitionKey + '\u0000' + a.rowKey).localeCompare(b.partitionKey + '\u0000' + b.rowKey))
      .map(copy);
    return (async function* list() { yield* rows; })();
  }

  // Test helpers
  all() { return [...this.rows.values()].map(copy); }
  get(partitionKey, rowKey) { return copy(this.rows.get(key(partitionKey, rowKey))); }
  put(entity) { const stored = { ...copy(entity), etag: nextEtag() }; this.rows.set(key(entity.partitionKey, entity.rowKey), stored); return copy(stored); }
}

class FakeTables {
  constructor() { this.tables = new Map(); }
  table(name) {
    if (!this.tables.has(name)) this.tables.set(name, new FakeTableClient(name));
    return this.tables.get(name);
  }
}

module.exports = { FakeTableClient, FakeTables, TableError, parseFilter };
