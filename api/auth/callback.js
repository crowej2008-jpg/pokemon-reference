// Step 2: Discord sends the person back here with a one-time code. We trade it for their name and ID, then start a session.
// The Discord access token is used once and thrown away. Nothing about their email or servers is stored.
const L = require('../_lib');

const fail = (res, why, ret) => { res.status(302).setHeader('Location', '/?login=' + why + (ret || '#home')); res.end(); };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  let ret = '#home';
  try {
    if (!L.authOn() || !L.storeOn()) return fail(res, 'off');
    const raw = L.parseCookies(req).wb_o || '';
    const i = raw.lastIndexOf('.');
    const v = raw.slice(0, i), s = raw.slice(i + 1);
    L.setCookie(res, 'wb_o', '', { path: '/api/auth', maxAge: 0 });
    if (!v || !L.same(L.sign(v), s)) return fail(res, 'state');
    const [state, r] = v.split('|');
    if (/^#[A-Za-z0-9_\-\/]{0,80}$/.test(r || '')) ret = r;
    if (q.error) return fail(res, 'denied', ret);
    if (!q.state || !L.same(q.state, state) || !q.code) return fail(res, 'state', ret);

    const tr = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: L.CLIENT_ID, client_secret: L.CLIENT_SECRET, grant_type: 'authorization_code',
        code: String(q.code), redirect_uri: L.siteUrl(req) + '/api/auth/callback',
      }),
    });
    if (!tr.ok) return fail(res, 'failed', ret);
    const tok = (await tr.json()).access_token;
    if (!tok) return fail(res, 'failed', ret);
    const auth = { Authorization: 'Bearer ' + tok };
    const ur = await fetch('https://discord.com/api/users/@me', { headers: auth });
    if (!ur.ok) return fail(res, 'failed', ret);
    const u = await ur.json();
    if (!u || !/^\d{5,25}$/.test(String(u.id))) return fail(res, 'failed', ret);
    if (L.GUILD_ID) {
      const gr = await fetch('https://discord.com/api/users/@me/guilds', { headers: auth });
      if (!gr.ok) return fail(res, 'failed', ret);
      const gs = await gr.json();
      if (!Array.isArray(gs) || !gs.some(g => String(g.id) === L.GUILD_ID)) return fail(res, 'notmember', ret);
    }
    const id = String(u.id);
    if (await L.isBanned(id)) return fail(res, 'banned', ret);
    const user = { id, name: L.clip(u.global_name || u.username || 'Player', 40), avatar: /^[a-f0-9_]{1,40}$/i.test(u.avatar || '') ? u.avatar : '' };
    const now = Date.now();
    await L.redis([['HSET', 'u:' + id, 'n', user.name, 'a', user.avatar, 'l', now], ['HSETNX', 'u:' + id, 'f', now]]);
    L.setCookie(res, 'wb_s', L.makeSession(user), { maxAge: L.SESSION_DAYS * 86400 });
    res.status(302).setHeader('Location', '/?login=ok' + ret);
    res.end();
  } catch (e) { fail(res, 'failed', ret); }
};
