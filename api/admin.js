// Admin panel API. Only Discord IDs listed in ADMIN_IDS get in.
const L = require('./_lib');
const { redis, scan, clip } = L;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!L.storeOn()) return res.status(503).json({ error: 'Storage is not connected yet.' });
  try {
    if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
    if (req.method === 'POST' && !L.sameSite(req)) return res.status(403).json({ error: 'Blocked.' });
    const admin = await L.needAdmin(req, res); if (!admin) return;

    if (req.method === 'GET') {
      const view = clip((req.query || {}).view, 20);
      if (view === 'overview') {
        const [uk, bk, vk, banned] = await Promise.all([scan('u:*'), scan('b:*'), scan('tv:*'), redis([['SMEMBERS', 'banned']])]);
        const bl = bk.length ? await redis(bk.map(k => ['LLEN', k])) : [];
        const vl = vk.length ? await redis(vk.map(k => ['HLEN', k])) : [];
        const modes = {};
        vk.forEach((k, i) => { const m = k.split(':')[1]; modes[m] = (modes[m] || 0) + (vl[i] || 0); });
        return res.status(200).json({ users: uk.length, banned: (banned[0] || []).length, builds: bl.reduce((a, b) => a + (b || 0), 0), votes: modes });
      }
      if (view === 'builds') {
        const keys = await scan('b:*', 400);
        const lists = keys.length ? await redis(keys.map(k => ['LRANGE', k, 0, -1])) : [];
        const all = [];
        lists.forEach((rows, i) => (rows || []).forEach(s => { try { const o = JSON.parse(s); o.mon = keys[i].slice(2); delete o.owner; all.push(o); } catch (e) {} }));
        all.sort((a, b) => (b.at || 0) - (a.at || 0));
        return res.status(200).json({ builds: all.slice(0, 300) });
      }
      if (view === 'users') {
        const keys = await scan('u:*', 1000);
        const rows = keys.length ? await redis(keys.map(k => ['HGETALL', k])) : [];
        const [banned] = await redis([['SMEMBERS', 'banned']]);
        const bs = new Set(banned || []);
        const users = keys.map((k, i) => {
          const a = rows[i] || [], o = {};
          for (let j = 0; j < a.length; j += 2) o[a[j]] = a[j + 1];
          const id = k.slice(2);
          return { id, name: o.n || '', first: +o.f || 0, last: +o.l || 0, banned: bs.has(id), admin: L.ADMIN_IDS.includes(id) };
        });
        for (const id of bs) if (!users.some(u => u.id === id)) users.push({ id, name: '', first: 0, last: 0, banned: true, admin: false });
        users.sort((a, b) => b.last - a.last);
        return res.status(200).json({ users: users.slice(0, 300) });
      }
      return res.status(400).json({ error: 'Bad view.' });
    }

    const b = L.body(req);
    const action = clip(b.action, 20);
    if (action === 'delete-build') {
      const mon = clip(b.mon, 60).toLowerCase(), id = clip(b.id, 20);
      if (!/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });
      const [rows] = await redis([['LRANGE', 'b:' + mon, 0, -1]]);
      const hit = (rows || []).find(s => { try { return JSON.parse(s).id === id; } catch (e) { return false; } });
      if (!hit) return res.status(404).json({ error: 'Not found.' });
      await redis([['LREM', 'b:' + mon, 1, hit]]);
      return res.status(200).json({ ok: true });
    }
    if (action === 'ban' || action === 'unban') {
      const id = clip(b.id, 25);
      if (!/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Bad Discord ID.' });
      if (action === 'ban') {
        if (L.ADMIN_IDS.includes(id)) return res.status(400).json({ error: 'Admins can’t be blocked.' });
        await redis([['SADD', 'banned', id]]);
        let removed = 0;
        if (b.deleteBuilds) {
          const keys = await scan('b:*', 400);
          const lists = keys.length ? await redis(keys.map(k => ['LRANGE', k, 0, -1])) : [];
          const cmds = [];
          lists.forEach((rows, i) => (rows || []).forEach(s => { try { if (JSON.parse(s).uid === id) cmds.push(['LREM', keys[i], 1, s]); } catch (e) {} }));
          if (cmds.length) await redis(cmds);
          removed = cmds.length;
        }
        return res.status(200).json({ ok: true, removed });
      }
      await redis([['SREM', 'banned', id]]);
      return res.status(200).json({ ok: true });
    }
    if (action === 'wipe-votes') {
      const mode = clip(b.mode, 20).toLowerCase();
      if (!/^[a-z0-9-]{1,20}$/.test(mode)) return res.status(400).json({ error: 'Bad mode.' });
      const mon = clip(b.mon, 60).toLowerCase();
      if (mon && !/^[a-z0-9-]{1,60}$/.test(mon)) return res.status(400).json({ error: 'Bad Pokémon name.' });
      const keys = mon ? ['tv:' + mode + ':' + mon] : await scan('tv:' + mode + ':*', 400);
      if (keys.length) await redis(keys.map(k => ['DEL', k]));
      return res.status(200).json({ ok: true, cleared: keys.length });
    }
    if (action === 'purge-anon') { // votes cast before sign-in existed
      const keys = await scan('tv:*', 800);
      const fields = keys.length ? await redis(keys.map(k => ['HKEYS', k])) : [];
      const cmds = [];
      keys.forEach((k, i) => (fields[i] || []).forEach(f => { if (!f.startsWith('u')) cmds.push(['HDEL', k, f]); }));
      for (let i = 0; i < cmds.length; i += 500) await redis(cmds.slice(i, i + 500));
      return res.status(200).json({ ok: true, removed: cmds.length });
    }
    return res.status(400).json({ error: 'Unknown action.' });
  } catch (e) {
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
