// Shared helpers: storage, Discord sign-in sessions, admin check. Files starting with "_" are not public routes.
const crypto = require('crypto');

const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || '';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const SECRET = process.env.SESSION_SECRET || '';
const GUILD_ID = (process.env.DISCORD_GUILD_ID || '').trim();
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(/[\s,]+/).filter(x => /^\d{5,25}$/.test(x));
const SESSION_DAYS = 30;

const storeOn = () => !!(URL_ && TOKEN);
const authOn = () => !!(CLIENT_ID && CLIENT_SECRET && SECRET.length >= 16);

async function redis(cmds) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('store ' + r.status);
  return (await r.json()).map(x => x.result);
}
async function scan(match, max = 2000) {
  let cur = '0', keys = [];
  for (let i = 0; i < 40; i++) {
    const [r] = await redis([['SCAN', cur, 'MATCH', match, 'COUNT', 500]]);
    cur = String(r[0]); keys = keys.concat(r[1] || []);
    if (cur === '0' || keys.length >= max) break;
  }
  return keys.slice(0, max);
}
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, n).trim();
const b64u = b => Buffer.from(b).toString('base64url');
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

function parseCookies(req) {
  const o = {};
  String(req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('='); if (i < 0) return;
    o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return o;
}
function setCookie(res, name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=' + (opts.path || '/'), 'HttpOnly', 'Secure', 'SameSite=Lax'];
  if (opts.maxAge !== undefined) parts.push('Max-Age=' + opts.maxAge);
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? [].concat(prev) : [];
  list.push(parts.join('; '));
  res.setHeader('Set-Cookie', list);
}
function makeSession(user) {
  const p = b64u(JSON.stringify({ id: user.id, n: user.name, a: user.avatar || '', x: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 }));
  return p + '.' + sign(p);
}
function readSession(req) {
  if (!authOn()) return null;
  const c = parseCookies(req).wb_s;
  if (!c) return null;
  const [p, s] = c.split('.');
  if (!p || !s || !same(sign(p), s)) return null;
  try {
    const o = JSON.parse(Buffer.from(p, 'base64url').toString());
    if (!o || !/^\d{5,25}$/.test(String(o.id)) || o.x < Date.now() / 1000) return null;
    return { id: String(o.id), name: String(o.n || ''), avatar: String(o.a || ''), admin: ADMIN_IDS.includes(String(o.id)) };
  } catch (e) { return null; }
}
async function isBanned(id) {
  const [b] = await redis([['SISMEMBER', 'banned', String(id)]]);
  return b === 1 || b === true;
}
// Same-site check for requests that change something.
function sameSite(req) {
  const host = req.headers.host;
  const o = req.headers.origin;
  if (o) { try { return new URL(o).host === host; } catch (e) { return false; } }
  const f = req.headers['sec-fetch-site'];
  return f === 'same-origin' || f === 'none';
}
function body(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  return b || {};
}
// Returns the signed-in, not-banned user or sends the error and returns null.
async function needUser(req, res) {
  if (!authOn()) { res.status(503).json({ error: 'Sign-in is not switched on yet.' }); return null; }
  const u = readSession(req);
  if (!u) { res.status(401).json({ error: 'Sign in with Discord first.' }); return null; }
  if (await isBanned(u.id)) { res.status(403).json({ error: 'This account is blocked.' }); return null; }
  return u;
}
async function needAdmin(req, res) {
  if (!authOn()) { res.status(503).json({ error: 'Sign-in is not switched on yet.' }); return null; }
  const u = readSession(req);
  if (!u) { res.status(401).json({ error: 'Sign in with Discord first.' }); return null; }
  if (!u.admin) { res.status(403).json({ error: 'Admins only.' }); return null; }
  return u;
}
const siteUrl = req => (process.env.SITE_URL || ('https://' + req.headers.host)).replace(/\/$/, '');

module.exports = { redis, scan, hash, clip, sign, same, b64u, parseCookies, setCookie, makeSession, readSession, isBanned, sameSite, body, needUser, needAdmin, storeOn, authOn, siteUrl, CLIENT_ID, CLIENT_SECRET, GUILD_ID, ADMIN_IDS, SESSION_DAYS };
