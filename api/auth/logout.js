const L = require('../_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
  if (!L.sameSite(req)) return res.status(403).json({ error: 'Blocked.' });
  L.setCookie(res, 'wb_s', '', { maxAge: 0 });
  res.status(200).json({ ok: true });
};
