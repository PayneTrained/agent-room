// Sends alerts to phones that asked for them, using the standard web push rules (RFC 8291 and 8292).
// The words are locked for that one phone, so the delivery service can't read them.
'use strict';
const crypto = require('node:crypto');
const b64 = (b) => Buffer.from(b).toString('base64url');
const hmac = (key, ...parts) => { const h = crypto.createHmac('sha256', key); for (const p of parts) h.update(p); return h.digest(); };
// Only the services browsers really use, so a made-up address can't send the app somewhere else.
const SERVICES = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const allowed = (url) => SERVICES.test(url) || (!!process.env.ROOM_PUSH_TEST && url.startsWith(process.env.ROOM_PUSH_TEST));

function newKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { jwk, open: b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])) };
}
function lock(words, { p256dh, auth }, salt = crypto.randomBytes(16), mine = null) {
  const pair = crypto.createECDH('prime256v1');
  if (mine) pair.setPrivateKey(mine); else pair.generateKeys();
  const theirs = Buffer.from(p256dh, 'base64url'), own = pair.getPublicKey(), one = Buffer.from([1]);
  const first = hmac(hmac(Buffer.from(auth, 'base64url'), pair.computeSecret(theirs)), 'WebPush: info\0', theirs, own, one);
  const key = hmac(salt, first), cek = hmac(key, 'Content-Encoding: aes128gcm\0', one).subarray(0, 16), nonce = hmac(key, 'Content-Encoding: nonce\0', one).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce), size = Buffer.alloc(5);
  size.writeUInt32BE(4096); size[4] = own.length;
  return Buffer.concat([salt, size, own, c.update(words), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}
const passes = new Map(); // the delivery services ask for one pass to be reused for a while
function pass(keys, to) {
  const old = passes.get(to);
  if (old && old.open === keys.open && old.until > Date.now()) return old.text;
  const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: to, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://example.com' }))}`;
  const sign = crypto.sign('sha256', Buffer.from(body), { key: crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  const text = `vapid t=${body}.${b64(sign)}, k=${keys.open}`;
  passes.set(to, { text, open: keys.open, until: Date.now() + 6 * 3600e3 });
  return text;
}
// Checks what a phone hands over before it's kept.
function clean(s) {
  const endpoint = String(s?.endpoint || ''), p256dh = String(s?.keys?.p256dh || ''), auth = String(s?.keys?.auth || '');
  if (endpoint.length > 1000 || !allowed(endpoint) || Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) return null;
  return { endpoint, keys: { p256dh, auth } };
}
// Resolves to 'sent', 'gone' (the phone turned alerts off) or 'failed'.
async function send(keys, to, words) {
  if (!allowed(to.endpoint)) return 'gone';
  const r = await fetch(to.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { ttl: '43200', urgency: 'high', 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', authorization: pass(keys, new URL(to.endpoint).origin) }, body: lock(JSON.stringify(words), to.keys) });
  await r.body?.cancel();
  return r.ok ? 'sent' : [404, 410].includes(r.status) ? 'gone' : 'failed';
}
module.exports = { newKeys, lock, clean, send };
