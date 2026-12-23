// Community builds. Posting and deleting need a Discord sign-in. Reading is open to everyone.
const crypto = require('crypto');
const L = require('./_lib');
const { redis, scan, hash, clip } = L;
const MAX_PER_MON = 60, POSTS_PER_HOUR = 12;

function clean(b) {
  return {
    title: clip(b.title, 80), author: clip(b.author, 40), notes: clip(b.notes, 1200), orbs: clip(b.orbs, 60),
    heart: clip(b.heart, 60), held: clip(b.held, 200), relic: clip(b.relic, 60), trinket: clip(b.trinket, 20), team: clip(b.team, 200),
  };
}
// What the public sees: no Discord ID or name. `mine` marks the viewer's own builds.
function pub(o, me) {
  const mine = !!(me && o.uid === me.id);
  const x = { ...o, mine };
  delete x.uid; delete x.uname; delete x.owner;
  return x;
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!L.storeOn()) return res.status(503).json({ error: 'Storage is not connected yet.' });
  try {
    const q = req.query || {};
    const me = L.readSession(req);
    if (req.method === 'GET' && !q.mon) {
      const keys = (await scan('b:*', 400));
      const lists = keys.length ? await redis(keys.map(k => ['LRANGE', k, 0, -1])) : [];
      const all = [];
      lists.forEach((rows, i) => (rows || []).forEach(s => { try { const o = JSON.parse(s); o.mon = keys[i].slice(2); all.push(pub(o, me)); } catch (e) {} }));
      all.sort((a, b) => (b.at || 0) - (a.at || 0));
      return res.status(200).json({ builds: all.slice(0, 100), total: all.length });
    }
    const mon = clip(q.mon, 60).toLowerCase();
    if (!/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });
    const key = 'b:' + mon;
    if (req.method === 'GET') {
      const [rows] = await redis([['LRANGE', key, 0, -1]]);
      const list = (rows || []).map(s => { try { return pub(JSON.parse(s), me); } catch (e) { return null; } }).filter(Boolean).reverse();
      return res.status(200).json({ builds: list });
    }
    if (!['POST', 'DELETE'].includes(req.method)) { res.setHeader('Allow', 'GET, POST, DELETE'); return res.status(405).json({ error: 'Method not allowed.' }); }
    if (!L.sameSite(req)) return res.status(403).json({ error: 'Blocked.' });
    const user = await L.needUser(req, res); if (!user) return;
    const body = L.body(req);

    if (req.method === 'POST') {
      const b = clean(body);
      if (!b.title && !b.notes) return res.status(400).json({ error: 'Add a title or some notes.' });
      const rk = 'rl:u:' + user.id;
      const [n] = await redis([['INCR', rk], ['EXPIRE', rk, 3600]]);
      if (n > POSTS_PER_HOUR) return res.status(429).json({ error: 'Too many posts. Try again later.' });
      const [len] = await redis([['LLEN', key]]);
      if (len >= MAX_PER_MON) return res.status(409).json({ error: 'This Pokémon already has the maximum number of builds.' });
      b.id = crypto.randomBytes(6).toString('hex');
      b.at = Date.now();
      b.uid = user.id; b.uname = clip(user.name, 40);
      await redis([['RPUSH', key, JSON.stringify(b)]]);
      return res.status(200).json({ ok: true, build: pub(b, user) });
    }
    // DELETE: the poster, or an admin
    const id = clip(body.id, 20);
    const [rows] = await redis([['LRANGE', key, 0, -1]]);
    const hit = (rows || []).find(s => { try { return JSON.parse(s).id === id; } catch (e) { return false; } });
    if (!hit) return res.status(404).json({ error: 'Not found.' });
    const o = JSON.parse(hit);
    if (!user.admin && o.uid !== user.id) return res.status(403).json({ error: 'Only the person who posted it can delete it.' });
    await redis([['LREM', key, 1, hit]]);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
