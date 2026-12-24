// ============================================================
//  MIRAJ Recouvrement — server.js
//  Express server principal sécurisé
// ============================================================

const express = require('express');
const cors    = require('cors');
const compression = require('compression');
const path    = require('path');
const { initDB, createDefaultAdmin } = require('./db');
const sec     = require('./middleware/security');

// ── Vérification de la configuration de production ───────────
sec.assertProdConfig();

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Configurations Express ────────────────────────────────────
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ── En-têtes de sécurité & CORS ──────────────────────────────
app.use(sec.securityHeaders);
app.use(cors(sec.corsOptions));

// ── Compression gzip/brotli ───────────────────────────────────
app.use(compression());

// ── Parsing JSON limité ──────────────────────────────────────
app.use(express.json({ limit: '50kb' }));

// ── Sécurité globale sur l'API ───────────────────────────────
app.use('/api', sec.apiLimiter);
app.use('/api', sec.sanitizeBody);

// ── Static files ─────────────────────────────────────────────
// Serve frontend (root) — en dev, pas de cache navigateur (preview toujours à jour)
const isDevStatic = process.env.NODE_ENV !== 'production';

// ── Fichiers non publics ──────────────────────────────────────
// Le static racine publie le dépôt : on interdit explicitement l'accès au
// code serveur, aux données (contacts, hash admin) et aux fichiers de travail.
const NON_PUBLIC = [
  /^\/server(\/|$)/i,
  /^\/functions(\/|$)/i,
  /^\/migrations(\/|$)/i,
  /^\/scripts(\/|$)/i,
  /^\/node_modules(\/|$)/i,
  /^\/api\/.*\.js$/i,
  /^\/package(-lock)?\.json$/i,
  /^\/(netlify\.toml|vercel\.json|wrangler\.toml)$/i,
  /^\/_(headers|redirects)$/i,
  /^\/benchmark-report\.html$/i,
  /^\/Rapport_Benchmark_MIRAJ\.pdf$/i,
  /^\/\.env/i,
  /^\/.*\.(md|py|db|sqlite|sqlite3|log|ya?ml|lock)$/i,
];
app.use((req, res, next) => {
  let p;
  try {
    p = decodeURIComponent(req.path).replace(/\\/g, '/');
  } catch {
    return res.status(400).type('text/plain').send('Bad request');
  }
  if (NON_PUBLIC.some(re => re.test(p))) return res.status(404).type('text/plain').send('Not found');
  next();
});

// Espace admin : chemin dynamique configurable depuis Paramètres
const ADMIN_PATH_RE = /^[a-z0-9][a-z0-9_-]{2,39}$/;
function getAdminSlug() {
  try {
    const { getDB } = require('./db');
    const row = getDB().prepare('SELECT value FROM site_content WHERE key = ?').get('admin_path');
    if (row && typeof row.value === 'string' && ADMIN_PATH_RE.test(row.value)) return row.value;
  } catch { /* fallback */ }
  return 'admin';
}

const adminDir = path.join(__dirname, '..', 'admin');
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const slug = getAdminSlug();
  const base = '/' + slug;

  // Redirection vers slash final pour que les chemins relatifs (admin.css/admin.js) fonctionnent
  if (req.path === base) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.redirect(302, base + '/');
  }

  // Servir le panneau admin sur /<slug>/
  if (req.path.startsWith(base + '/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const sub = req.path.slice(base.length);
    if (sub === '/admin.css') return res.sendFile(path.join(adminDir, 'admin.css'));
    if (sub === '/admin.js') return res.sendFile(path.join(adminDir, 'admin.js'));
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(adminDir, 'index.html'));
  }

  // Bloquer l'ancien chemin /admin si le client l'a personnalisé
  if (slug !== 'admin' && (req.path === '/admin' || req.path.startsWith('/admin/'))) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(404).type('text/plain').send('Not found');
  }

  next();
});

// URLs propres : redirections 301 depuis .html vers la version sans extension
const CLEAN_URL_SLUGS = new Set([
  '/etudes-commerciales-financieres.html',
  '/recouvrement-de-creances.html',
  '/externalisation-relance-commerciale.html',
  '/formation-conseil-juridique.html',
  '/mentions-legales.html',
  '/politique-de-confidentialite.html',
]);
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  if (req.path === '/index.html') return res.redirect(301, '/' + q);
  if (CLEAN_URL_SLUGS.has(req.path)) return res.redirect(301, req.path.slice(0, -5) + q);
  next();
});

// Assets (images, favicons…) : cache long en production, no-store en preview
app.use('/assets', express.static(path.join(__dirname, '..', 'assets'), isDevStatic
  ? { setHeaders(res) { res.setHeader('Cache-Control', 'no-store'); } }
  : { maxAge: '1y', immutable: true }));

app.use(express.static(path.join(__dirname, '..'), {
  dotfiles: 'deny',
  extensions: ['html'],
  setHeaders(res) { if (isDevStatic) res.setHeader('Cache-Control', 'no-store'); }
}));

// Favicon legacy (navigateurs/crawlers qui réclament /favicon.ico)
app.get('/favicon.ico', (_req, res) => res.redirect(301, '/assets/img/favicon-48.png'));

// ── Routes API ────────────────────────────────────────────────
app.use('/api/contact',  sec.formLimiter, sec.antiSpam, require('./routes/contact'));
app.use('/api/download', sec.formLimiter, sec.antiSpam, require('./routes/download'));
app.use('/api/admin',    require('./routes/admin'));

// ── Public site content ───────────────────────────────────────
app.get('/api/content', (_req, res) => {
  try {
    const { getDB } = require('./db');
    const { loadTurnstileConfig } = require('./turnstile');
    const db = getDB();
    const rows = db.prepare('SELECT key, value FROM site_content').all();
    const content = {};
    rows.forEach(r => {
      if (r.key === 'admin_path' || r.key.startsWith('seo_') || r.key.startsWith('smtp_') || r.key.startsWith('turnstile_')) return;
      content[r.key] = r.value;
    });
    const tsCfg = loadTurnstileConfig(db);
    if (tsCfg.enabled && tsCfg.siteKey) {
      content.turnstile_site_key = tsCfg.siteKey;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.json(content);
  } catch (_ex) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ── Health check ──────────────────────────────────────────────
app.get('/api/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ── 404 pour l'API ────────────────────────────────────────────
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});

// ── Error handler central ─────────────────────────────────────
app.use((err, req, res, _next) => {
  if (err && err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Accès interdit par CORS' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Charge utile trop volumineuse' });
  }
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    return res.status(400).json({ error: 'Format JSON invalide' });
  }
  res.status(500).json({ error: 'Erreur serveur' });
});

// ── Start ─────────────────────────────────────────────────────
initDB();
createDefaultAdmin();

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n✅  Serveur MIRAJ démarré`);
    console.log(`   Site    → http://localhost:${PORT}`);
    console.log(`   Admin   → http://localhost:${PORT}/admin`);
    console.log(`   API     → http://localhost:${PORT}/api\n`);
  });
}

module.exports = app;
