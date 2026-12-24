// ============================================================
//  MIRAJ Recouvrement — routes/download.js
//  POST /api/download
// ============================================================

const router = require('express').Router();
const { getDB } = require('../db');
const { notifyNewDownload } = require('../mailer');
const { loadTurnstileConfig, verifyTurnstileToken, getExpectedHostnames } = require('../turnstile');

const GUIDE_LABELS = {
  amiable:     'Guide Recouvrement amiable',
  psychologie: 'Guide Psychologie du recouvrement',
  juridique:   'Guide Recouvrement juridique',
};

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function validate(body) {
  const errors = [];
  if (!Object.prototype.hasOwnProperty.call(GUIDE_LABELS, str(body.guide))) errors.push('guide invalide');
  if (str(body.nom).length < 2)        errors.push('nom requis');
  if (str(body.telephone).length < 6)  errors.push('téléphone requis');
  if (str(body.fonction).length < 2)   errors.push('fonction requise');
  if (str(body.entreprise).length < 2) errors.push('entreprise requise');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(body.email))) errors.push('email invalide');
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
      expectedAction: 'download',
      expectedHostnames: getExpectedHostnames(),
    });
    if (!ver.ok) return res.status(403).json({ error: ver.error || 'Vérification anti-bot échouée.' });
  }

  const guide      = str(body.guide);
  const nom        = str(body.nom);
  const telephone  = str(body.telephone);
  const fonction   = str(body.fonction);
  const entreprise = str(body.entreprise);
  const email      = str(body.email).toLowerCase();

  try {
    const stmt = db.prepare(`
      INSERT INTO downloads (guide, nom, telephone, fonction, entreprise, email)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(guide, nom, telephone, fonction, entreprise, email);

    console.log(`📥  Téléchargement [#${info.lastInsertRowid}] — ${GUIDE_LABELS[guide]}`);
    notifyNewDownload(db, { guide, guideLabel: GUIDE_LABELS[guide], nom, telephone, fonction, entreprise, email })
      .catch((mailErr) => console.error('⚠️  Notification SMTP guide échouée:', mailErr.message));
    res.json({
      success: true,
      id: info.lastInsertRowid,
      guide: GUIDE_LABELS[guide],
    });
  } catch (err) {
    console.error('Erreur download:', err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
