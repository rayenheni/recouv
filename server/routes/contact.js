// ============================================================
//  MIRAJ Recouvrement — routes/contact.js
//  POST /api/contact
// ============================================================

const router = require('express').Router();
const { getDB } = require('../db');
const { notifyNewContact } = require('../mailer');
const { loadTurnstileConfig, verifyTurnstileToken, getExpectedHostnames } = require('../turnstile');

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Validation stricte des types
function validate(body) {
  const errors = [];
  if (str(body.nom).length < 2) errors.push('nom requis');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(body.email))) errors.push('email invalide');
  if (str(body.message).length < 5) errors.push('message requis (min. 5 caractères)');
  return errors;
}

router.post('/', async (req, res) => {
  const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
  const errors = validate(body);
  if (errors.length) return res.status(400).json({ error: errors.join(', ') });

  const db = getDB();
  const tsCfg = loadTurnstileConfig(db);
  if (tsCfg.enabled) {
    const tsToken = body['cf-turnstile-response'] || body.cf_turnstile_response || '';
    const ver = await verifyTurnstileToken({
      secret: tsCfg.secret,
      token: tsToken,
      remoteip: req.ip,
      expectedAction: 'contact',
      expectedHostnames: getExpectedHostnames(),
    });
    if (!ver.ok) return res.status(403).json({ error: ver.error || 'Vérification anti-bot échouée.' });
  }

  const nom        = str(body.nom);
  const entreprise = str(body.entreprise);
  const email      = str(body.email).toLowerCase();
  const telephone  = str(body.telephone);
  const service    = str(body.service);
  const message    = str(body.message);

  try {
    const stmt = db.prepare(`
      INSERT INTO contacts (nom, entreprise, email, telephone, service, message)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(nom, entreprise, email, telephone, service, message);

    console.log(`📩  Nouveau contact [#${info.lastInsertRowid}] — service: ${service || 'non précisé'}`);
    notifyNewContact(db, { nom, entreprise, email, telephone, service, message })
      .catch((mailErr) => console.error('⚠️  Notification SMTP contact échouée:', mailErr.message));
    res.json({ success: true, id: info.lastInsertRowid });
  } catch (err) {
    console.error('Erreur contact:', err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
