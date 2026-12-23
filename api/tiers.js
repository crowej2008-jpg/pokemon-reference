// Community tier list. Voting needs a Discord sign-in, one vote per person per Pokémon per list. The list shows the average.
const L = require('./_lib');
const { redis, scan, hash, clip } = L;
const MODE_OK = /^(pvp|pve|boss|class-(atk|def|skill)|type-(grass|fire|water|light|dark)|job-(single|aoe|tank|control|heal|buff|debuff|rage))$/;
const TIERS = ['S', 'A', 'B', 'C', 'D'];
const VOTES_PER_HOUR = 150;
const field = id => 'u' + hash(id).slice(0, 23);
const tally = vals => { const c = { S: 0, A: 0, B: 0, C: 0, D: 0 }; for (const v of vals || []) if (c[v] !== undefined) c[v]++; return c; };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!L.storeOn()) return res.status(503).json({ error: 'Storage is not connected yet.' });
  try {
    const q = req.query || {};
    const mode = clip(q.mode, 20).toLowerCase();
    if (!MODE_OK.test(mode)) return res.status(400).json({ error: 'Bad mode.' });
    const key = m => 'tv:' + mode + ':' + m;

    if (req.method === 'GET') {
      const keys = await scan('tv:' + mode + ':*', 400);
      const rows = keys.length ? await redis(keys.map(k => ['HVALS', k])) : [];
      const votes = {};
      keys.forEach((k, i) => { votes[k.split(':').slice(2).join(':')] = tally(rows[i]); });
      const me = L.readSession(req);
      let mine = null;
      if (me && keys.length) {
        const f = field(me.id);
        const mv = await redis(keys.map(k => ['HGET', k, f]));
        mine = {};
        keys.forEach((k, i) => { if (TIERS.includes(mv[i])) mine[k.split(':').slice(2).join(':')] = mv[i]; });
      } else if (me) mine = {};
      return res.status(200).json({ votes, mine });
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
    if (!L.sameSite(req)) return res.status(403).json({ error: 'Blocked.' });
    const user = await L.needUser(req, res); if (!user) return;
    const body = L.body(req);
    const mon = clip(body.mon, 60).toLowerCase();
    if (!/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });
    const tier = clip(body.tier, 2).toUpperCase();
    if (tier && !TIERS.includes(tier)) return res.status(400).json({ error: 'Bad tier.' });
    const rk = 'rlv:u:' + user.id;
    const [n] = await redis([['INCR', rk], ['EXPIRE', rk, 3600]]);
    if (n > VOTES_PER_HOUR) return res.status(429).json({ error: 'Too many votes. Try again later.' });
    if (tier) await redis([['HSET', key(mon), field(user.id), tier]]);
    else await redis([['HDEL', key(mon), field(user.id)]]);
    const [vals] = await redis([['HVALS', key(mon)]]);
    return res.status(200).json({ ok: true, counts: tally(vals) });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
