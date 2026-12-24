// ============================================================
//  MIRAJ Recouvrement — routes/admin.js
//  Routes protégées par JWT avec validation stricte
// ============================================================

const router    = require('express').Router();
const bcrypt    = require('bcryptjs');
const { getDB } = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');
const { loginLimiter }           = require('../middleware/security');
const {
  encryptSecret,
  validateSmtpConfig,
  loadSmtpConfig,
  sendSmtpMail,
  buildTestEmail,
} = require('../mailer');
const { loadTurnstileConfig } = require('../turnstile');

const CRM_STATUSES = new Set(['nouveau', 'audit', 'devis', 'signe', 'cloture']);

// ── POST /api/admin/login ─────────────────────────────────────
router.post('/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ error: 'Identifiants requis' });
  }

  const db    = getDB();
  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username.trim());
  if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }

  const token = signToken({ id: admin.id, username: admin.username, tv: Number(admin.token_version || 1) });
  res.json({ token, username: admin.username });
});

// ── Toutes les routes suivantes nécessitent un JWT valide ──────
router.use(requireAuth);

// ── GET /api/admin/stats ──────────────────────────────────────
router.get('/stats', (_req, res) => {
  const db = getDB();
  const today = new Date().toISOString().slice(0, 10);

  const stats = {
    contacts:         db.prepare("SELECT COUNT(*) as n FROM contacts").get().n,
    contacts_unread:  db.prepare("SELECT COUNT(*) as n FROM contacts WHERE is_read=0").get().n,
    contacts_today:   db.prepare("SELECT COUNT(*) as n FROM contacts WHERE created_at LIKE ?").get(`${today}%`).n,
    downloads:        db.prepare("SELECT COUNT(*) as n FROM downloads").get().n,
    downloads_unread: db.prepare("SELECT COUNT(*) as n FROM downloads WHERE is_read=0").get().n,
    downloads_today:  db.prepare("SELECT COUNT(*) as n FROM downloads WHERE created_at LIKE ?").get(`${today}%`).n,
  };
  res.json(stats);
});

// ── GET /api/admin/contacts ───────────────────────────────────
router.get('/contacts', (req, res) => {
  const db = getDB();
  const { q, read, status, limit = 50, offset = 0 } = req.query;

  let limitNum = parseInt(limit, 10);
  if (isNaN(limitNum) || limitNum < 1) limitNum = 50;
  if (limitNum > 200) limitNum = 200;

  let offsetNum = parseInt(offset, 10);
  if (isNaN(offsetNum) || offsetNum < 0) offsetNum = 0;

  let sql = 'SELECT * FROM contacts WHERE 1=1';
  const params = [];

  if (q && typeof q === 'string') {
    sql += ' AND (nom LIKE ? OR email LIKE ? OR entreprise LIKE ? OR message LIKE ?)';
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (read === '0') { sql += ' AND is_read = 0'; }
  if (read === '1') { sql += ' AND is_read = 1'; }
  if (typeof status === 'string' && CRM_STATUSES.has(status)) {
    sql += ' AND status = ?';
    params.push(status);
  }

  sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(limitNum, offsetNum);

  const rows  = db.prepare(sql).all(...params);
  const total = db.prepare('SELECT COUNT(*) as n FROM contacts').get().n;
  res.json({ rows, total });
});

// ── GET /api/admin/downloads ──────────────────────────────────
router.get('/downloads', (req, res) => {
  const db = getDB();
  const { q, read, status, limit = 50, offset = 0 } = req.query;

  let limitNum = parseInt(limit, 10);
  if (isNaN(limitNum) || limitNum < 1) limitNum = 50;
  if (limitNum > 200) limitNum = 200;

  let offsetNum = parseInt(offset, 10);
  if (isNaN(offsetNum) || offsetNum < 0) offsetNum = 0;

  let sql = 'SELECT * FROM downloads WHERE 1=1';
  const params = [];

  if (q && typeof q === 'string') {
    sql += ' AND (nom LIKE ? OR email LIKE ? OR entreprise LIKE ? OR guide LIKE ?)';
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (read === '0') { sql += ' AND is_read = 0'; }
  if (read === '1') { sql += ' AND is_read = 1'; }
  if (typeof status === 'string' && CRM_STATUSES.has(status)) {
    sql += ' AND status = ?';
    params.push(status);
  }

  sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(limitNum, offsetNum);

  const rows  = db.prepare(sql).all(...params);
  const total = db.prepare('SELECT COUNT(*) as n FROM downloads').get().n;
  res.json({ rows, total });
});

// Helper validation ID positif
function parseId(raw) {
  if (!/^\d+$/.test(String(raw || ''))) return null;
  const id = parseInt(raw, 10);
  return id > 0 ? id : null;
}

// ── PATCH /api/admin/contacts/:id/read ───────────────────────
router.patch('/contacts/:id/read', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db  = getDB();
  const val = req.body && req.body.is_read !== undefined ? (req.body.is_read ? 1 : 0) : 1;
  const info = db.prepare('UPDATE contacts SET is_read = ? WHERE id = ?').run(val, id);
  if (!info || info.changes === 0) return res.status(404).json({ error: 'Contact introuvable' });
  res.json({ success: true });
});

// ── PATCH /api/admin/downloads/:id/read ──────────────────────
router.patch('/downloads/:id/read', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db  = getDB();
  const val = req.body && req.body.is_read !== undefined ? (req.body.is_read ? 1 : 0) : 1;
  const info = db.prepare('UPDATE downloads SET is_read = ? WHERE id = ?').run(val, id);
  if (!info || info.changes === 0) return res.status(404).json({ error: 'Téléchargement introuvable' });
  res.json({ success: true });
});

// ── PATCH /api/admin/contacts/:id/crm ────────────────────────
router.patch('/contacts/:id/crm', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db = getDB();
  const existing = db.prepare('SELECT id, status, notes FROM contacts WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Contact introuvable' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const status = typeof body.status === 'string' && body.status ? body.status.trim() : (existing.status || 'nouveau');
  if (!CRM_STATUSES.has(status)) return res.status(400).json({ error: 'Statut CRM invalide' });
  const notes = typeof body.notes === 'string' ? body.notes.slice(0, 2000) : (existing.notes || '');
  db.prepare('UPDATE contacts SET status = ?, notes = ? WHERE id = ?').run(status, notes, id);
  res.json({ success: true, status, notes });
});

// ── PATCH /api/admin/downloads/:id/crm ───────────────────────
router.patch('/downloads/:id/crm', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db = getDB();
  const existing = db.prepare('SELECT id, status, notes FROM downloads WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Téléchargement introuvable' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const status = typeof body.status === 'string' && body.status ? body.status.trim() : (existing.status || 'nouveau');
  if (!CRM_STATUSES.has(status)) return res.status(400).json({ error: 'Statut CRM invalide' });
  const notes = typeof body.notes === 'string' ? body.notes.slice(0, 2000) : (existing.notes || '');
  db.prepare('UPDATE downloads SET status = ?, notes = ? WHERE id = ?').run(status, notes, id);
  res.json({ success: true, status, notes });
});

// ── DELETE /api/admin/contacts/:id ───────────────────────────
router.delete('/contacts/:id', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db = getDB();
  const info = db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
  if (!info || info.changes === 0) return res.status(404).json({ error: 'Contact introuvable' });
  res.json({ success: true });
});

// ── DELETE /api/admin/downloads/:id ──────────────────────────
router.delete('/downloads/:id', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID invalide' });
  const db = getDB();
  const info = db.prepare('DELETE FROM downloads WHERE id = ?').run(id);
  if (!info || info.changes === 0) return res.status(404).json({ error: 'Téléchargement introuvable' });
  res.json({ success: true });
});

// ── GET /api/admin/export/contacts (CSV) ─────────────────────
router.get('/export/contacts', (_req, res) => {
  const db   = getDB();
  const rows = db.prepare('SELECT * FROM contacts ORDER BY created_at DESC').all();

  const header = 'ID,Nom,Entreprise,Email,Téléphone,Service,Message,Lu,Date,Statut CRM,Notes\n';
  const csv    = rows.map(r =>
    [r.id, q(r.nom), q(r.entreprise), q(r.email), q(r.telephone), q(r.service), q(r.message), r.is_read ? 'Oui' : 'Non', r.created_at, q(r.status || 'nouveau'), q(r.notes || '')]
    .join(',')
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="contacts-miraj.csv"');
  res.send('\uFEFF' + header + csv); // BOM pour Excel
});

// ── GET /api/admin/export/downloads (CSV) ────────────────────
router.get('/export/downloads', (_req, res) => {
  const db   = getDB();
  const rows = db.prepare('SELECT * FROM downloads ORDER BY created_at DESC').all();

  const header = 'ID,Guide,Nom,Email,Téléphone,Fonction,Entreprise,Lu,Date,Statut CRM,Notes\n';
  const csv    = rows.map(r =>
    [r.id, q(r.guide), q(r.nom), q(r.email), q(r.telephone), q(r.fonction), q(r.entreprise), r.is_read ? 'Oui' : 'Non', r.created_at, q(r.status || 'nouveau'), q(r.notes || '')]
    .join(',')
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="telechargements-miraj.csv"');
  res.send('\uFEFF' + header + csv);
});

// ── POST /api/admin/change-password ──────────────────────────
router.post('/change-password', (req, res) => {
  const { current, newPassword } = req.body || {};
  if (typeof current !== 'string' || typeof newPassword !== 'string' || !current || !newPassword) {
    return res.status(400).json({ error: 'Mots de passe requis' });
  }

  // Exigence : minimum 10 caractères + 1 majuscule + 1 minuscule + 1 chiffre
  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,}$/;
  if (!passwordRegex.test(newPassword)) {
    return res.status(400).json({
      error: 'Le mot de passe doit comporter au moins 10 caractères et contenir au moins une lettre majuscule, une lettre minuscule et un chiffre.'
    });
  }

  const db    = getDB();
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!admin || !bcrypt.compareSync(current, admin.password_hash)) {
    return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
  }

  const hash = bcrypt.hashSync(newPassword, 12);
  const nextTv = Number(admin.token_version || 1) + 1;
  db.prepare('UPDATE admins SET password_hash = ?, token_version = ? WHERE id = ?').run(hash, nextTv, req.admin.id);
  const token = signToken({ id: admin.id, username: admin.username, tv: nextTv });
  res.json({ success: true, token });
});

// ── POST /api/admin/logout-all ───────────────────────────────
router.post('/logout-all', (req, res) => {
  const db = getDB();
  const admin = db.prepare('SELECT id, token_version FROM admins WHERE id = ?').get(req.admin.id);
  if (!admin) return res.status(404).json({ error: 'Compte introuvable' });
  const nextTv = Number(admin.token_version || 1) + 1;
  db.prepare('UPDATE admins SET token_version = ? WHERE id = ?').run(nextTv, admin.id);
  res.json({ success: true });
});

// ── GET /api/admin/content ────────────────────────────────────
router.get('/content', (_req, res) => {
  const db = getDB();
  const rows = db.prepare('SELECT key, value FROM site_content').all();
  const content = {};
  rows.forEach(r => {
    if (r.key === 'admin_path' || r.key.startsWith('smtp_') || r.key.startsWith('seo_') || r.key.startsWith('turnstile_')) return;
    content[r.key] = r.value;
  });
  res.json(content);
});

// ── POST /api/admin/content ───────────────────────────────────
router.post('/content', (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Format de données invalide' });
  }

  const ALLOWED_KEYS = [
    'hero_badge',
    'hero_title',
    'hero_subtitle',
    'stat_1_val',
    'stat_1_lbl',
    'stat_2_val',
    'stat_2_lbl',
    'stat_3_val',
    'stat_3_lbl',
    'about_text',
    'contact_phone',
    'contact_email',
    'contact_whatsapp',
    'contact_address'
  ];

  const db = getDB();
  const stmt = db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');

  const updateMany = db.transaction((data) => {
    for (const [k, v] of Object.entries(data)) {
      if (ALLOWED_KEYS.includes(k)) {
        const valStr = typeof v === 'string' ? v.slice(0, 2000) : String(v).slice(0, 2000);
        stmt.run(k, valStr);
      }
    }
  });

  updateMany(req.body);
  res.json({ success: true });
});

// ── GET /api/admin/seo ────────────────────────────────────────
const SEO_KEYS = ['seo_title', 'seo_desc', 'seo_canonical', 'seo_geo'];

router.get('/seo', (_req, res) => {
  const db = getDB();
  const rows = db.prepare('SELECT key, value FROM site_content').all();
  const seo = {};
  rows.forEach(r => {
    if (SEO_KEYS.includes(r.key)) seo[r.key] = r.value;
  });
  res.json(seo);
});

// ── POST /api/admin/seo ───────────────────────────────────────
router.post('/seo', (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Format de données invalide' });
  }
  const db = getDB();
  const stmt = db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const updateMany = db.transaction((data) => {
    for (const [k, v] of Object.entries(data)) {
      if (SEO_KEYS.includes(k) && typeof v === 'string') {
        stmt.run(k, v.trim().slice(0, 500));
      }
    }
  });
  updateMany(req.body);
  res.json({ success: true });
});

// ── GET / POST /api/admin/settings (chemin d'accès admin personnalisé) ──
const ADMIN_PATH_RE = /^[a-z0-9][a-z0-9_-]{2,39}$/;
const RESERVED_ADMIN_PATHS = new Set([
  'api', 'assets', 'server', 'functions', 'migrations', 'scripts', 'dist',
  'index', 'robots', 'sitemap', 'llms', 'favicon',
  'etudes-commerciales-financieres', 'recouvrement-de-creances',
  'externalisation-relance-commerciale', 'formation-conseil-juridique',
  'mentions-legales', 'politique-de-confidentialite',
]);

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

router.get('/settings', (req, res) => {
  const db = getDB();
  const row = db.prepare('SELECT value FROM site_content WHERE key = ?').get('admin_path');
  const val = row && typeof row.value === 'string' && ADMIN_PATH_RE.test(row.value) ? row.value : 'admin';
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  res.json({ admin_path: val, username: admin ? admin.username : req.admin.username });
});

router.post('/settings/username', (req, res) => {
  const { newUsername, currentPassword } = req.body || {};
  if (typeof newUsername !== 'string' || typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({ error: 'Nouvel identifiant et mot de passe actuel requis.' });
  }
  const cleanUser = newUsername.trim();
  if (!USERNAME_RE.test(cleanUser)) {
    return res.status(400).json({
      error: 'Identifiant invalide : 3 à 32 caractères (lettres, chiffres, point, tiret - ou _).'
    });
  }

  const db = getDB();
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
    return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
  }

  const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(cleanUser);
  if (existing && String(existing.id) !== String(admin.id)) {
    return res.status(409).json({ error: 'Cet identifiant est déjà utilisé.' });
  }

  db.prepare('UPDATE admins SET username = ? WHERE id = ?').run(cleanUser, admin.id);
  const token = signToken({ id: admin.id, username: cleanUser, tv: Number(admin.token_version || 1) });
  res.json({ success: true, username: cleanUser, token });
});

// ── GET / POST /api/admin/settings/smtp ───────────────────────
router.get('/settings/smtp', (_req, res) => {
  const cfg = loadSmtpConfig(getDB());
  res.json({
    smtp_enabled: cfg.enabled,
    smtp_autoreply: cfg.autoreply,
    smtp_host: cfg.host,
    smtp_port: cfg.port,
    smtp_secure: cfg.secure,
    smtp_user: cfg.user,
    smtp_from: cfg.from,
    smtp_to: cfg.to,
    has_password: cfg.hasPassword,
  });
});

router.post('/settings/smtp', (req, res) => {
  const { config, error } = validateSmtpConfig(req.body);
  if (error) return res.status(400).json({ error });

  const db = getDB();
  const stmt = db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');

  const existing = loadSmtpConfig(db);
  if (config.smtp_enabled === '1' && !config.smtp_pass && !existing.hasPassword) {
    return res.status(400).json({ error: 'Mot de passe SMTP requis pour activer les notifications.' });
  }

  db.transaction(() => {
    stmt.run('smtp_enabled', config.smtp_enabled);
    stmt.run('smtp_autoreply', config.smtp_autoreply);
    stmt.run('smtp_host', config.smtp_host);
    stmt.run('smtp_port', config.smtp_port);
    stmt.run('smtp_secure', config.smtp_secure);
    stmt.run('smtp_user', config.smtp_user);
    stmt.run('smtp_from', config.smtp_from);
    stmt.run('smtp_to', config.smtp_to);
    if (config.smtp_pass) {
      stmt.run('smtp_pass_enc', encryptSecret(config.smtp_pass));
    }
  })();

  res.json({ success: true, has_password: Boolean(config.smtp_pass || existing.hasPassword) });
});

// ── GET / POST /api/admin/settings/turnstile ──────────────────
router.get('/settings/turnstile', (_req, res) => {
  const cfg = loadTurnstileConfig(getDB());
  res.json({
    turnstile_site_key: cfg.siteKey,
    has_secret: cfg.hasSecret,
    enabled: cfg.enabled,
    from_env: cfg.fromEnv,
  });
});

router.post('/settings/turnstile', (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const siteKey = typeof b.turnstile_site_key === 'string' ? b.turnstile_site_key.trim().slice(0, 120) : '';
  const secret = typeof b.turnstile_secret === 'string' ? b.turnstile_secret.trim().slice(0, 200) : '';

  const db = getDB();
  const stmt = db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');

  db.transaction(() => {
    stmt.run('turnstile_site_key', siteKey);
    if (secret) {
      stmt.run('turnstile_secret_enc', encryptSecret(secret));
    } else if (!siteKey) {
      stmt.run('turnstile_secret_enc', '');
    }
  })();

  const updated = loadTurnstileConfig(db);
  res.json({
    success: true,
    turnstile_site_key: updated.siteKey,
    has_secret: updated.hasSecret,
    enabled: updated.enabled,
  });
});

router.post('/settings/smtp/test', async (_req, res) => {
  const cfg = loadSmtpConfig(getDB());
  if (!cfg.host || !cfg.from || !cfg.to) {
    return res.status(400).json({ error: 'Enregistrez d’abord un hôte, un expéditeur (From) et un destinataire (To).' });
  }
  if (!cfg.pass) {
    return res.status(400).json({ error: 'Mot de passe SMTP manquant. Saisissez-le et enregistrez avant de tester.' });
  }
  try {
    await sendSmtpMail(cfg, buildTestEmail());
    res.json({ success: true });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Échec de l’envoi de test SMTP.' });
  }
});

router.post('/settings/admin-path', (req, res) => {
  const raw = req.body && typeof req.body.admin_path === 'string' ? req.body.admin_path : '';
  const slug = raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!ADMIN_PATH_RE.test(slug)) {
    return res.status(400).json({
      error: 'Chemin invalide : utilisez 3 à 40 caractères (lettres minuscules, chiffres, tirets - ou _).'
    });
  }
  if (RESERVED_ADMIN_PATHS.has(slug)) {
    return res.status(400).json({
      error: 'Ce chemin est réservé par le site. Veuillez en choisir un autre.'
    });
  }
  const db = getDB();
  db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('admin_path', slug);
  res.json({ success: true, admin_path: slug });
});

// Helper CSV sécurisé (protection contre l'injection de formules Excel / CWE-1236)
function q(val) {
  if (val === null || val === undefined || val === '') return '';
  let s = String(val);
  if (/^[=+\-@\t\r]/.test(s.trimStart())) {
    s = "'" + s;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

module.exports = router;
