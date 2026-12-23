// Who is signed in right now, and whether sign-in is switched on.
const L = require('../_lib');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const configured = L.authOn() && L.storeOn();
  let user = configured ? L.readSession(req) : null;
  if (user) {
    try { if (await L.isBanned(user.id)) user = { ...user, blocked: true, admin: false }; } catch (e) { /* storage hiccup: keep session */ }
  }
  res.status(200).json({
    configured,
    user: user ? { id: user.id, name: user.name, avatar: user.avatar, admin: !!user.admin, blocked: !!user.blocked } : null,
  });
};
