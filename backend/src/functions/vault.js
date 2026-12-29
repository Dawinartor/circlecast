// The vault: secret messages (Patch 133, lib/vault.js), for app and send page
//   POST /api/vault          { device, token }   -> { missing, items }: the last 24 hours, newest first
//   POST /api/vault/plug     { ..., circleId, id, socket }   -> { outcome: right | wrong | burnt, item }
//                            the cable goes into this socket (from 1) and the power is on
//   POST /api/vault/riddles  { ..., theme, variation }   -> { riddles: [{ q, a }] }: what a sender
//                            chooses from, one per socket
// Signed in like POST /api/send: a pager by its send token, an app by its own. A pager only receives,
// its owner plays on the send page. Sending one: POST /api/send with "secret".
const { app } = require('@azure/functions');
const { authenticateDevice } = require('../lib/auth');
const { CAN_WRITE } = require('../lib/memberships');
const { listFor, play } = require('../lib/vault-play');
const { riddlesOf } = require('../lib/riddles');

const NOT_IN_CIRCLE = { status: 401, jsonBody: { error: 'Dieses Gerät ist nicht mehr im Circle.' } };

// The calling pager or app with the request's body, or { answer }
async function caller(request, context) {
  const body = await request.json().catch(() => ({}));
  const auth = await authenticateDevice(request, body, context);
  if (!auth) return { answer: NOT_IN_CIRCLE };
  if (!CAN_WRITE.includes(auth.sender.type || 'pager')) return { answer: { status: 403, jsonBody: { error: 'Das geht nur mit Pager und App.' } } };
  return { body, sender: { ...auth.sender, rowKey: auth.deviceId } };
}

const post = (name, route, handler) => app.http(name, {
  methods: ['POST'],
  authLevel: 'anonymous',
  route,
  handler: async (request, context) => {
    const { answer, body, sender } = await caller(request, context);
    return answer ?? handler(sender, body, context);
  },
});

post('vault', 'vault', async (sender) => {
  const { missing, items } = await listFor(sender);
  return { jsonBody: { missing, items } };
});

post('vault-plug', 'vault/plug', async (sender, body, context) => {
  const { status, error, item, outcome } = await play(sender, { circleId: String(body.circleId ?? ''), id: String(body.id ?? ''), socket: body.socket }, context);
  if (error) return { status, jsonBody: { error, ...(item ? { item } : {}) } };
  context.log(`${sender.rowKey} plugged a cable into vault ${item.id}: ${outcome}`);
  return { jsonBody: { ok: true, outcome, item } };
});

post('vault-riddles', 'vault/riddles', async (sender, body) => {
  const riddles = riddlesOf(body.theme, body.variation);
  if (!riddles) return { status: 400, jsonBody: { error: 'Dieses Rätsel gibt es nicht.' } };
  return { jsonBody: { riddles } };
});
