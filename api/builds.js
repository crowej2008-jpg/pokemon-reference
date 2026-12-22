// Community builds. Storage: Upstash Redis REST (set by Vercel's Upstash integration).
const crypto = require('crypto');
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const ADMIN = process.env.ADMIN_KEY || '';
const MAX_PER_MON = 60, POSTS_PER_HOUR = 12;

async function redis(cmds) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('store ' + r.status);
  return (await r.json()).map(x => x.result);
}
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n).trim();
function clean(b) {
  const out = {
    title: clip(b.title, 80),
    author: clip(b.author, 40),
    notes: clip(b.notes, 1200),
    orbs: clip(b.orbs, 60),
    heart: clip(b.heart, 60),
    held: clip(b.held, 200),
    relic: clip(b.relic, 60),
    trinket: clip(b.trinket, 20),
    team: clip(b.team, 200),
  };
  return out;
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Storage is not connected yet.' });
  try {
    const q = req.query || {};
    if (req.method === 'GET' && !q.mon) {
      // Community page: newest builds across every Pokémon.
      let cur = '0', keys = [];
      for (let i = 0; i < 20; i++) {
        const [r] = await redis([['SCAN', cur, 'MATCH', 'b:*', 'COUNT', 500]]);
        cur = String(r[0]); keys = keys.concat(r[1] || []);
        if (cur === '0') break;
      }
      keys = keys.slice(0, 400);
      const lists = keys.length ? await redis(keys.map(k => ['LRANGE', k, 0, -1])) : [];
      const all = [];
      lists.forEach((rows, i) => (rows || []).forEach(s => { try { const o = JSON.parse(s); delete o.owner; o.mon = keys[i].slice(2); all.push(o); } catch (e) {} }));
      all.sort((a, b) => (b.at || 0) - (a.at || 0));
      return res.status(200).json({ builds: all.slice(0, 100), total: all.length });
    }
    const mon = clip(q.mon, 60).toLowerCase();
    if (!/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });
    const key = 'b:' + mon;
    if (req.method === 'GET') {
      const [rows] = await redis([['LRANGE', key, 0, -1]]);
      const list = (rows || []).map(s => { try { const o = JSON.parse(s); delete o.owner; return o; } catch (e) { return null; } }).filter(Boolean).reverse();
      return res.status(200).json({ builds: list });
    }
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    if (req.method === 'POST') {
      if (body.website) return res.status(200).json({ ok: true }); // honeypot
      const b = clean(body);
      if (!b.title && !b.notes) return res.status(400).json({ error: 'Add a title or some notes.' });
      const owner = clip(body.owner, 80);
      if (owner.length < 16) return res.status(400).json({ error: 'Missing browser id.' });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
      const rk = 'rl:' + hash(ip);
      const [n] = await redis([['INCR', rk], ['EXPIRE', rk, 3600]]);
      if (n > POSTS_PER_HOUR) return res.status(429).json({ error: 'Too many posts. Try again later.' });
      const [len] = await redis([['LLEN', key]]);
      if (len >= MAX_PER_MON) return res.status(409).json({ error: 'This Pokémon already has the maximum number of builds.' });
      b.id = crypto.randomBytes(6).toString('hex');
      b.at = Date.now();
      b.owner = hash(owner);
      await redis([['RPUSH', key, JSON.stringify(b)]]);
      delete b.owner;
      return res.status(200).json({ ok: true, build: b });
    }
    if (req.method === 'DELETE') {
      const id = clip(body.id, 20);
      const [rows] = await redis([['LRANGE', key, 0, -1]]);
      const hit = (rows || []).find(s => { try { return JSON.parse(s).id === id; } catch (e) { return false; } });
      if (!hit) return res.status(404).json({ error: 'Not found.' });
      const o = JSON.parse(hit);
      const isAdmin = ADMIN && clip(body.admin, 100) === ADMIN;
      if (!isAdmin && o.owner !== hash(clip(body.owner, 80))) return res.status(403).json({ error: 'Only the person who posted it can delete it.' });
      await redis([['LREM', key, 1, hit]]);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
