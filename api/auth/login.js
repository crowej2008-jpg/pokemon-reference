// Step 1: send the person to Discord to approve sign-in.
const crypto = require('crypto');
const L = require('../_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!L.authOn()) { res.status(302).setHeader('Location', '/?login=off#home'); return res.end(); }
  const state = crypto.randomBytes(16).toString('hex');
  const ret = /^#[A-Za-z0-9_\-\/]{0,80}$/.test(String(req.query?.return || '')) ? String(req.query.return) : '#home';
  const v = state + '|' + ret;
  L.setCookie(res, 'wb_o', v + '.' + L.sign(v), { path: '/api/auth', maxAge: 600 });
  const p = new URLSearchParams({
    client_id: L.CLIENT_ID, response_type: 'code', redirect_uri: L.siteUrl(req) + '/api/auth/callback',
    scope: L.GUILD_ID ? 'identify guilds' : 'identify', state, prompt: 'none',
  });
  res.status(302).setHeader('Location', 'https://discord.com/oauth2/authorize?' + p);
  res.end();
};
