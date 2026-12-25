-- ============================================================
--  MIRAJ Recouvrement — Cloudflare D1 Initial Schema
--  Exécution : npx wrangler d1 execute miraj-db --remote --file=migrations/0001_init.sql
-- ============================================================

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
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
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
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    UNIQUE NOT NULL,
  password_hash TEXT    NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_content (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       TEXT    PRIMARY KEY,
  hits         INTEGER NOT NULL DEFAULT 0,
  reset_at_ms  INTEGER NOT NULL
);

-- Seed idempotent du contenu et des paramètres SEO par défaut
INSERT OR IGNORE INTO site_content (key, value) VALUES
  ('hero_badge', '— CABINET DE RECOUVREMENT — ASSISTANCE JURIDIQUE'),
  ('hero_title', 'Vos impayés, recouvrés. Votre trésorerie, protégée.'),
  ('hero_subtitle', 'Nous gérons l''intégralité de vos créances — de la relance amiable à l''exécution judiciaire. Honoraires uniquement au résultat.'),
  ('stat_1_val', '75%'),
  ('stat_1_lbl', 'Taux de recouvrement moyen'),
  ('stat_2_val', '48h'),
  ('stat_2_lbl', 'Prise en charge des dossiers'),
  ('stat_3_val', '+15'),
  ('stat_3_lbl', 'Années d''expérience'),
  ('contact_phone', '+216 20 309 212'),
  ('contact_email', 'info@miraj-recouv.com'),
  ('contact_whatsapp', '+216 20 309 212'),
  ('contact_address', '62, Avenue de France, 3ème étage – Bureau n°9, 2013 Ben Arous, Tunisie'),
  ('about_text', 'Cabinet de recouvrement & contentieux en Tunisie et à l''international. Honoraires 100% au résultat.'),
  ('seo_title', 'Recouvrement de créances en Tunisie | MIRAJ Recouvrement'),
  ('seo_desc', 'Recouvrement de créances en Tunisie et à l''international : amiable, judiciaire, relance commerciale et études de solvabilité. Honoraires au résultat.'),
  ('seo_canonical', 'https://mirajrecovery.com/'),
  ('seo_geo', 'Ben Arous, Tunisie (TN-13) — Lat: 36.7617263, Long: 10.2248333'),
  ('admin_path', 'admin');
