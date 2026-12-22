// Community tier list. Everyone's pick counts as a vote; the list shows the average.
const crypto = require('crypto');
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const ADMIN = process.env.ADMIN_KEY || '';
const MODE_OK = /^(pvp|pve|boss|class-(atk|def|skill)|type-(grass|fire|water|light|dark)|job-(single|aoe|tank|control|heal|buff|debuff|rage))$/;
const TIERS = ['S', 'A', 'B', 'C', 'D'];
const VOTES_PER_HOUR = 150;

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
const clip = (v, n) => String(v ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, n).trim();

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Storage is not connected yet.' });
  try {
    const q = req.query || {};
    const mode = clip(q.mode, 20).toLowerCase();
    if (!MODE_OK.test(mode)) return res.status(400).json({ error: 'Bad mode.' });
    const key = m => 'tv:' + mode + ':' + m;

    if (req.method === 'GET') {
      // all Pokémon for this mode: SCAN the mode's keys, then read each hash
      let cur = '0', keys = [];
      for (let i = 0; i < 20; i++) {
        const [r] = await redis([['SCAN', cur, 'MATCH', 'tv:' + mode + ':*', 'COUNT', 500]]);
        cur = String(r[0]); keys = keys.concat(r[1] || []);
        if (cur === '0') break;
      }
      keys = keys.slice(0, 400);
      const rows = keys.length ? await redis(keys.map(k => ['HVALS', k])) : [];
      const out = {};
      keys.forEach((k, i) => {
        const c = { S: 0, A: 0, B: 0, C: 0, D: 0 };
        for (const v of rows[i] || []) if (c[v] !== undefined) c[v]++;
        out[k.split(':').slice(2).join(':')] = c;
      });
      return res.status(200).json({ votes: out });
    }

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};
    const mon = clip(body.mon, 60).toLowerCase();
    if (!/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });

    if (req.method === 'POST') {
      const voter = clip(body.voter, 80);
      if (voter.length < 16) return res.status(400).json({ error: 'Missing browser id.' });
      const tier = clip(body.tier, 2).toUpperCase();
      if (tier && !TIERS.includes(tier)) return res.status(400).json({ error: 'Bad tier.' });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
      const rk = 'rlv:' + hash(ip);
      const [n] = await redis([['INCR', rk], ['EXPIRE', rk, 3600]]);
      if (n > VOTES_PER_HOUR) return res.status(429).json({ error: 'Too many votes. Try again later.' });
      const v = hash(voter).slice(0, 24);
      if (tier) await redis([['HSET', key(mon), v, tier]]);
      else await redis([['HDEL', key(mon), v]]);
      const [vals] = await redis([['HVALS', key(mon)]]);
      const c = { S: 0, A: 0, B: 0, C: 0, D: 0 };
      for (const x of vals || []) if (c[x] !== undefined) c[x]++;
      return res.status(200).json({ ok: true, counts: c });
    }

    if (req.method === 'DELETE') { // admin only: wipe one Pokémon's votes
      if (!ADMIN || clip(body.admin, 100) !== ADMIN) return res.status(403).json({ error: 'Admin key needed.' });
      await redis([['DEL', key(mon)]]);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
