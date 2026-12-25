// ============================================================
//  MIRAJ Recouvrement — db.js
//  Initialisation SQLite + helpers
// ============================================================

const JsonDatabase = require('./json-db');
const bcrypt   = require('bcryptjs');
const path     = require('path');
const fs       = require('fs');

const isServerless = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.NOW_BUILDER);
const dataDir = isServerless ? '/tmp' : path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

let db;

function getDB() {
  if (db) return db;
  try {
    const Sqlite = require('better-sqlite3');
    db = new Sqlite(path.join(dataDir, 'miraj.db'));
  } catch {
    console.warn('⚠️  better-sqlite3 indisponible — stockage JSON (server/data/miraj.json)');
    db = new JsonDatabase(path.join(dataDir, 'miraj.json'));
  }
  return db;
}

// ── Initialisation des tables ─────────────────────────────────
function initDB() {
  const db = getDB();

  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      nom         TEXT    NOT NULL,
      entreprise  TEXT,
      email       TEXT    NOT NULL,
      telephone   TEXT,
      service     TEXT,
      message     TEXT    NOT NULL,
      is_read     INTEGER NOT NULL DEFAULT 0,
      status      TEXT    NOT NULL DEFAULT 'nouveau',
      notes       TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS downloads (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      guide       TEXT    NOT NULL,
      nom         TEXT    NOT NULL,
      telephone   TEXT    NOT NULL,
      fonction    TEXT    NOT NULL,
      entreprise  TEXT    NOT NULL,
      email       TEXT    NOT NULL,
      is_read     INTEGER NOT NULL DEFAULT 0,
      status      TEXT    NOT NULL DEFAULT 'nouveau',
      notes       TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS admins (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    UNIQUE NOT NULL,
      password_hash TEXT    NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS site_content (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Migration idempotente pour les bases SQLite existantes (no-op sur JsonDatabase)
  ensureColumn(db, 'contacts', 'status', "TEXT NOT NULL DEFAULT 'nouveau'");
  ensureColumn(db, 'contacts', 'notes', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'downloads', 'status', "TEXT NOT NULL DEFAULT 'nouveau'");
  ensureColumn(db, 'downloads', 'notes', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'admins', 'token_version', 'INTEGER NOT NULL DEFAULT 1');

  // Seed default content (idempotent : ajoute aussi les nouvelles clés aux bases existantes)
  {
    const defaultContent = {
      hero_badge: "— CABINET DE RECOUVREMENT — ASSISTANCE JURIDIQUE",
      hero_title: "Vos impayés, recouvrés. Votre trésorerie, protégée.",
      hero_subtitle: "Nous gérons l'intégralité de vos créances — de la relance amiable à l'exécution judiciaire. Honoraires uniquement au résultat.",
      stat_1_val: "75%",
      stat_1_lbl: "Taux de recouvrement moyen",
      stat_2_val: "48h",
      stat_2_lbl: "Prise en charge des dossiers",
      stat_3_val: "+15",
      stat_3_lbl: "Années d'expérience",
      contact_phone: "+216 20 309 212",
      contact_email: "info@miraj-recouv.com",
      contact_whatsapp: "+216 20 309 212",
      contact_address: "62, Avenue de France, 3ème étage – Bureau n°9, 2013 Ben Arous, Tunisie",
      about_text: "Cabinet de recouvrement & contentieux en Tunisie et à l'international. Honoraires 100% au résultat.",
      seo_title: "Recouvrement de créances en Tunisie | MIRAJ Recouvrement",
      seo_desc: "Recouvrement de créances en Tunisie et à l'international : amiable, judiciaire, relance commerciale et études de solvabilité. Honoraires au résultat.",
      seo_canonical: "https://mirajrecovery.com/",
      seo_geo: "Ben Arous, Tunisie (TN-13) — Lat: 36.7617263, Long: 10.2248333",
      admin_path: "admin"
    };
    const stmt = db.prepare('INSERT OR IGNORE INTO site_content (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaultContent)) {
      stmt.run(k, v);
    }
  }

  console.log('📦  Base de données SQLite initialisée');
}

function ensureColumn(db, table, col, def) {
  try {
    if (typeof db.pragma !== 'function') return;
    const cols = db.pragma(`table_info(${table})`);
    if (Array.isArray(cols) && !cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  } catch { /* ignore on fallback store */ }
}

// ── Créer l'admin par défaut si inexistant ─────────────────────
function createDefaultAdmin() {
  const db = getDB();
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'miraj2025';

  if (!process.env.ADMIN_PASSWORD) {
    console.warn('⚠️  AVERTISSEMENT : ADMIN_PASSWORD non défini. Utilisation du mot de passe par défaut. À définir impérativement en production !');
  }

  const countRow = db.prepare('SELECT COUNT(*) as n FROM admins').get();
  if (!countRow || countRow.n === 0) {
    const hash = bcrypt.hashSync(password, 12);
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(username, hash);
    console.log(`👤  Compte admin créé  →  ${username}`);
  }
}

module.exports = { getDB, initDB, createDefaultAdmin };
