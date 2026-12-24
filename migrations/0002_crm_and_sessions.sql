-- ============================================================
--  MIRAJ Recouvrement — Cloudflare D1 Migration 0002
--  Ajoute le suivi CRM (status, notes) et la révocation de sessions (token_version)
--  Exécution : npx wrangler d1 execute miraj-db --remote --file=migrations/0002_crm_and_sessions.sql
-- ============================================================

ALTER TABLE contacts ADD COLUMN status TEXT NOT NULL DEFAULT 'nouveau';
ALTER TABLE contacts ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE downloads ADD COLUMN status TEXT NOT NULL DEFAULT 'nouveau';
ALTER TABLE downloads ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE admins ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
