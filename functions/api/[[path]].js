// ============================================================
//  MIRAJ Recouvrement — Cloudflare Pages Functions + D1 API
//  Parité complète avec server/ sans dépendance Node native
//  (Web Crypto PBKDF2-SHA256 + HMAC-SHA256 JWT + D1 Rate Limit)
// ============================================================

import {
  encryptSecret,
  decryptSecret,
  validateSmtpConfig,
  loadSmtpConfig,
  sendSmtpMail,
  buildContactEmail,
  buildDownloadEmail,
  buildContactAutoReplyEmail,
  buildDownloadAutoReplyEmail,
  buildTestEmail,
} from '../_smtp.js';

const CRM_STATUSES = new Set(['nouveau', 'audit', 'devis', 'signe', 'cloture']);
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const GUIDE_LABELS = {
  amiable: 'Guide Recouvrement amiable',
  psychologie: 'Guide Psychologie du recouvrement',
  juridique: 'Guide Recouvrement juridique',
};

const ALLOWED_CONTENT_KEYS = [
  'hero_badge', 'hero_title', 'hero_subtitle',
  'stat_1_val', 'stat_1_lbl', 'stat_2_val', 'stat_2_lbl',
  'stat_3_val', 'stat_3_lbl', 'about_text',
  'contact_phone', 'contact_email', 'contact_whatsapp', 'contact_address',
];

const SEO_KEYS = ['seo_title', 'seo_desc', 'seo_canonical', 'seo_geo'];
const ADMIN_PATH_RE = /^[a-z0-9][a-z0-9_-]{2,39}$/;
const RESERVED_ADMIN_PATHS = new Set([
  'api', 'assets', 'server', 'functions', 'migrations', 'scripts', 'dist',
  'index', 'robots', 'sitemap', 'llms', 'favicon',
  'etudes-commerciales-financieres', 'recouvrement-de-creances',
  'externalisation-relance-commerciale', 'formation-conseil-juridique',
  'mentions-legales', 'politique-de-confidentialite',
]);
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const PASSWORD_KEYS = new Set(['password', 'current', 'currentPassword', 'newPassword', 'smtp_pass', 'turnstile_secret']);
const JWT_EXPIRY_SEC = 8 * 60 * 60; // 8h
const PBKDF2_ITERATIONS = 100000;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ── Base64URL helpers ────────────────────────────────────────
function b64urlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ── Password hashing (Web Crypto PBKDF2-SHA256) ──────────────
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key, 256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('pbkdf2$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;
  const salt = b64urlDecode(parts[2]);
  const expected = b64urlDecode(parts[3]);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key, expected.length * 8
  );
  return timingSafeEqual(new Uint8Array(bits), expected);
}

// ── JWT (Web Crypto HS256) ───────────────────────────────────
async function hmacSign(data, secret) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return b64urlEncode(new Uint8Array(sig));
}

async function signJwt(payload, secret) {
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const now = Math.floor(Date.now() / 1000);
  const body = b64urlEncode(enc.encode(JSON.stringify({ ...payload, iat: now, exp: now + JWT_EXPIRY_SEC })));
  const sig = await hmacSign(`${header}.${body}`, secret);
  return `${header}.${body}.${sig}`;
}

async function verifyJwt(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  let hdr;
  try { hdr = JSON.parse(dec.decode(b64urlDecode(header))); } catch { return null; }
  if (!hdr || hdr.alg !== 'HS256') return null;
  const expectedSig = await hmacSign(`${header}.${body}`, secret);
  if (!timingSafeEqual(enc.encode(sig), enc.encode(expectedSig))) return null;
  let payload;
  try { payload = JSON.parse(dec.decode(b64urlDecode(body))); } catch { return null; }
  if (!payload || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

// ── HTTP / CORS helpers ──────────────────────────────────────
function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'X-Content-Type-Options': 'nosniff',
  };
  if (!origin) return { headers, allowed: true };

  const reqOrigin = new URL(request.url).origin;
  if (origin === reqOrigin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    return { headers, allowed: true };
  }

  const isProd = env.NODE_ENV === 'production';
  if (!isProd) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    return { headers, allowed: true };
  }

  const allowedList = (env.ALLOWED_ORIGINS || 'https://mirajrecovery.com,https://www.mirajrecovery.com,https://recouv.pages.dev')
    .split(',').map((o) => o.trim().toLowerCase()).filter(Boolean);
  if (allowedList.includes(origin.toLowerCase())) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    return { headers, allowed: true };
  }
  return { headers, allowed: false };
}

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

// ── Input helpers ────────────────────────────────────────────
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function sanitizeBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') {
      if (PASSWORD_KEYS.has(k)) {
        out[k] = v.slice(0, 200);
      } else {
        const maxLen =
          k === 'message' ? 4000 :
          k === 'notes' ? 2000 :
          (k === 'cf-turnstile-response' || k === 'cf_turnstile_response') ? 2048 :
          200;
        out[k] = v.replace(/<[^>]*>/g, '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function checkAntiSpam(body) {
  if (body.website && String(body.website).trim() !== '') return { spam: true };
  if (body._t !== undefined && body._t !== null && body._t !== '') {
    const ts = Number(body._t);
    const now = Date.now();
    if (!Number.isFinite(ts) || ts > now + 5000) return { error: 'Requête invalide.', status: 400 };
    if (now - ts < 2500) return { error: 'Soumission trop rapide, veuillez patienter.', status: 429 };
  }
  return { ok: true };
}

function parseId(raw) {
  if (!/^\d+$/.test(String(raw || ''))) return null;
  const n = parseInt(raw, 10);
  return n > 0 ? n : null;
}

function csvCell(val) {
  if (val === null || val === undefined || val === '') return '';
  let s = String(val);
  if (/^[=+\-@\t\r]/.test(s.trimStart())) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

// ── D1 Rate Limiter ──────────────────────────────────────────
async function checkRateLimit(db, bucket, maxHits, windowMs) {
  const now = Date.now();
  const row = await db.prepare('SELECT hits, reset_at_ms FROM rate_limits WHERE bucket = ?').bind(bucket).first();
  if (!row || row.reset_at_ms <= now) {
    await db.prepare(
      'INSERT INTO rate_limits (bucket, hits, reset_at_ms) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET hits = 1, reset_at_ms = excluded.reset_at_ms'
    ).bind(bucket, now + windowMs).run();
    return true;
  }
  if (row.hits >= maxHits) return false;
  await db.prepare('UPDATE rate_limits SET hits = hits + 1 WHERE bucket = ?').bind(bucket).run();
  return true;
}

// ── Lazy Admin Seeding ───────────────────────────────────────
async function ensureAdmin(env) {
  const db = env.DB;
  const existing = await db.prepare('SELECT COUNT(*) as n FROM admins').first();
  if (existing && existing.n > 0) return;

  const isProd = env.NODE_ENV === 'production';
  const username = (env.ADMIN_USERNAME || 'admin').trim();
  const password = env.ADMIN_PASSWORD || (isProd ? '' : 'miraj2025');
  if (!password || (isProd && password.length < 10)) {
    throw new Error('ADMIN_PASSWORD manquant ou trop court (min. 10 caractères en production).');
  }
  const hash = await hashPassword(password);
  await db.prepare('INSERT OR IGNORE INTO admins (username, password_hash) VALUES (?, ?)').bind(username, hash).run();
}

function getJwtSecret(env) {
  const secret = env.JWT_SECRET;
  if (env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
    throw new Error('JWT_SECRET manquant ou trop court (min. 32 caractères en production).');
  }
  return secret || 'dev-only-insecure-secret-change-in-production-32ch';
}

function getExpectedTurnstileHostnames(env) {
  const raw = env && env.TURNSTILE_HOSTNAMES ? String(env.TURNSTILE_HOSTNAMES) : '';
  return new Set(raw.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
}

async function loadTurnstileConfig(db, env) {
  const { results } = await db.prepare('SELECT key, value FROM site_content').all();
  const map = {};
  (results || []).forEach((r) => {
    if (r.key === 'turnstile_site_key' || r.key === 'turnstile_secret_enc') map[r.key] = r.value;
  });
  const envSiteKey = (env && env.TURNSTILE_SITE_KEY ? String(env.TURNSTILE_SITE_KEY) : '').trim();
  const envSecret = (env && (env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET)
    ? String(env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET)
    : '').trim();

  let dbSecret = '';
  if (map.turnstile_secret_enc) {
    try { dbSecret = await decryptSecret(map.turnstile_secret_enc, getJwtSecret(env)); } catch { dbSecret = ''; }
  }

  const siteKey = (map.turnstile_site_key || envSiteKey || '').trim();
  const secret = (dbSecret || envSecret || '').trim();
  const hasSecret = Boolean(map.turnstile_secret_enc || envSecret);
  const fromEnv = Boolean(!map.turnstile_site_key && !map.turnstile_secret_enc && (envSiteKey || envSecret));
  return { siteKey, secret, hasSecret, enabled: Boolean(siteKey && secret), fromEnv };
}

async function verifyTurnstileToken({ secret, token, remoteip, expectedAction, expectedHostnames }) {
  if (!secret) return { ok: true, skipped: true };
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, error: 'Validation anti-bot requise.' };
  }
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteip) body.set('remoteip', String(remoteip));
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body,
    });
    if (!r.ok) return { ok: false, error: 'Vérification anti-bot indisponible.' };
    const result = await r.json();
    if (!result || result.success !== true) {
      return { ok: false, error: 'Vérification anti-bot échouée. Veuillez réessayer.' };
    }
    if (expectedAction && result.action && result.action !== expectedAction) {
      return { ok: false, error: 'Action anti-bot invalide.' };
    }
    if (expectedHostnames && expectedHostnames.size > 0) {
      const host = String(result.hostname || '').toLowerCase();
      if (!expectedHostnames.has(host)) {
        return { ok: false, error: 'Domaine anti-bot non autorisé.' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Vérification anti-bot échouée. Veuillez réessayer.' };
  }
}

async function parseJson(request) {
  try {
    const raw = await request.text();
    if (raw.length > 50 * 1024) return { error: 'Charge utile trop volumineuse', status: 413 };
    const parsed = JSON.parse(raw || '{}');
    const clean = sanitizeBody(parsed);
    if (!clean) return { error: 'Format de données invalide', status: 400 };
    return { body: clean };
  } catch {
    return { error: 'Format JSON invalide', status: 400 };
  }
}

// ── Main Pages Function Handler ──────────────────────────────
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const { headers: corsHeaders, allowed } = getCorsHeaders(request, env);

  if (method === 'OPTIONS') {
    return new Response(null, { status: allowed ? 204 : 403, headers: corsHeaders });
  }
  if (!allowed) {
    return jsonRes({ error: 'Accès interdit par CORS' }, 403, corsHeaders);
  }
  if (!env.DB) {
    return jsonRes({ error: 'Base de données D1 non configurée (binding DB manquant).' }, 500, corsHeaders);
  }

  const db = env.DB;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  try {
    // ── GET /api/health ──────────────────────────────────────
    if (path === '/api/health' && method === 'GET') {
      return jsonRes({ status: 'ok', runtime: 'cloudflare-pages-d1', time: new Date().toISOString() }, 200, corsHeaders);
    }

    // ── GET /api/content (ne jamais exposer admin_path, seo_*, smtp_* ni turnstile_secret_enc) ──
    if (path === '/api/content' && method === 'GET') {
      const { results } = await db.prepare('SELECT key, value FROM site_content').all();
      const content = {};
      (results || []).forEach((r) => {
        if (r.key === 'admin_path' || r.key.startsWith('seo_') || r.key.startsWith('smtp_') || r.key.startsWith('turnstile_')) return;
        content[r.key] = r.value;
      });
      const tsCfg = await loadTurnstileConfig(db, env);
      if (tsCfg.enabled && tsCfg.siteKey) {
        content.turnstile_site_key = tsCfg.siteKey;
      }
      return jsonRes(content, 200, { ...corsHeaders, 'Cache-Control': 'no-cache' });
    }

    // ── POST /api/contact ────────────────────────────────────
    if (path === '/api/contact' && method === 'POST') {
      const ok = await checkRateLimit(db, `form:${ip}`, 8, 15 * 60 * 1000);
      if (!ok) return jsonRes({ error: 'Trop de formulaires soumis, veuillez réessayer dans quelques minutes.' }, 429, corsHeaders);

      const parsed = await parseJson(request);
      if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
      const body = parsed.body;

      const spam = checkAntiSpam(body);
      if (spam.spam) return jsonRes({ success: true }, 200, corsHeaders);
      if (spam.error) return jsonRes({ error: spam.error }, spam.status, corsHeaders);

      const nom = str(body.nom);
      const email = str(body.email).toLowerCase();
      const message = str(body.message);
      const errs = [];
      if (nom.length < 2) errs.push('nom requis');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.push('email invalide');
      if (message.length < 5) errs.push('message requis (min. 5 caractères)');
      if (errs.length) return jsonRes({ error: errs.join(', ') }, 400, corsHeaders);

      const tsCfg = await loadTurnstileConfig(db, env);
      if (tsCfg.enabled) {
        const ver = await verifyTurnstileToken({
          secret: tsCfg.secret,
          token: body['cf-turnstile-response'] || body.cf_turnstile_response || '',
          remoteip: ip !== 'unknown' ? ip : undefined,
          expectedAction: 'contact',
          expectedHostnames: getExpectedTurnstileHostnames(env),
        });
        if (!ver.ok) return jsonRes({ error: ver.error || 'Vérification anti-bot échouée.' }, 403, corsHeaders);
      }

      const info = await db.prepare(
        'INSERT INTO contacts (nom, entreprise, email, telephone, service, message) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(nom, str(body.entreprise), email, str(body.telephone), str(body.service), message).run();

      const contactData = {
        nom, entreprise: str(body.entreprise), email, telephone: str(body.telephone), service: str(body.service), message,
      };
      const notifyTask = (async () => {
        const cfg = await loadSmtpConfig(db, getJwtSecret(env));
        if (!cfg.enabled || !cfg.host || !cfg.from) return;
        if (cfg.to) {
          try { await sendSmtpMail(cfg, buildContactEmail(contactData)); }
          catch (e) { console.error('SMTP contact (admin) error:', e?.message || e); }
        }
        if (cfg.autoreply && EMAIL_RE.test(email)) {
          try { await sendSmtpMail(cfg, buildContactAutoReplyEmail(contactData, cfg)); }
          catch (e) { console.error('SMTP contact (autoreply) error:', e?.message || e); }
        }
      })().catch((e) => console.error('SMTP contact error:', e?.message || e));
      if (typeof context.waitUntil === 'function') context.waitUntil(notifyTask);

      return jsonRes({ success: true, id: info.meta?.last_row_id || null }, 200, corsHeaders);
    }

    // ── POST /api/download (demande manuelle — pas de downloadUrl) ──
    if (path === '/api/download' && method === 'POST') {
      const ok = await checkRateLimit(db, `form:${ip}`, 8, 15 * 60 * 1000);
      if (!ok) return jsonRes({ error: 'Trop de formulaires soumis, veuillez réessayer dans quelques minutes.' }, 429, corsHeaders);

      const parsed = await parseJson(request);
      if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
      const body = parsed.body;

      const spam = checkAntiSpam(body);
      if (spam.spam) return jsonRes({ success: true }, 200, corsHeaders);
      if (spam.error) return jsonRes({ error: spam.error }, spam.status, corsHeaders);

      const guide = str(body.guide);
      const nom = str(body.nom);
      const telephone = str(body.telephone);
      const fonction = str(body.fonction);
      const entreprise = str(body.entreprise);
      const email = str(body.email).toLowerCase();
      const errs = [];
      if (!Object.prototype.hasOwnProperty.call(GUIDE_LABELS, guide)) errs.push('guide invalide');
      if (nom.length < 2) errs.push('nom requis');
      if (telephone.length < 6) errs.push('téléphone requis');
      if (fonction.length < 2) errs.push('fonction requise');
      if (entreprise.length < 2) errs.push('entreprise requise');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.push('email invalide');
      if (errs.length) return jsonRes({ error: errs.join(', ') }, 400, corsHeaders);

      const tsCfg = await loadTurnstileConfig(db, env);
      if (tsCfg.enabled) {
        const ver = await verifyTurnstileToken({
          secret: tsCfg.secret,
          token: body['cf-turnstile-response'] || body.cf_turnstile_response || '',
          remoteip: ip !== 'unknown' ? ip : undefined,
          expectedAction: 'download',
          expectedHostnames: getExpectedTurnstileHostnames(env),
        });
        if (!ver.ok) return jsonRes({ error: ver.error || 'Vérification anti-bot échouée.' }, 403, corsHeaders);
      }

      const info = await db.prepare(
        'INSERT INTO downloads (guide, nom, telephone, fonction, entreprise, email) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(guide, nom, telephone, fonction, entreprise, email).run();

      const dlData = {
        guide, guideLabel: GUIDE_LABELS[guide], nom, telephone, fonction, entreprise, email,
      };
      const notifyTask = (async () => {
        const cfg = await loadSmtpConfig(db, getJwtSecret(env));
        if (!cfg.enabled || !cfg.host || !cfg.from) return;
        if (cfg.to) {
          try { await sendSmtpMail(cfg, buildDownloadEmail(dlData)); }
          catch (e) { console.error('SMTP download (admin) error:', e?.message || e); }
        }
        if (cfg.autoreply && EMAIL_RE.test(email)) {
          try { await sendSmtpMail(cfg, buildDownloadAutoReplyEmail(dlData, cfg)); }
          catch (e) { console.error('SMTP download (autoreply) error:', e?.message || e); }
        }
      })().catch((e) => console.error('SMTP download error:', e?.message || e));
      if (typeof context.waitUntil === 'function') context.waitUntil(notifyTask);

      return jsonRes({ success: true, id: info.meta?.last_row_id || null, guide: GUIDE_LABELS[guide] }, 200, corsHeaders);
    }

    // ── POST /api/admin/login ────────────────────────────────
    if (path === '/api/admin/login' && method === 'POST') {
      const ok = await checkRateLimit(db, `login:${ip}`, 5, 15 * 60 * 1000);
      if (!ok) return jsonRes({ error: 'Trop de tentatives de connexion échouées, veuillez réessayer dans 15 minutes.' }, 429, corsHeaders);

      await ensureAdmin(env);
      const parsed = await parseJson(request);
      if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
      const { username, password } = parsed.body;
      if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
        return jsonRes({ error: 'Identifiants requis' }, 400, corsHeaders);
      }

      const admin = await db.prepare('SELECT id, username, password_hash, token_version FROM admins WHERE username = ?').bind(username.trim()).first();
      if (!admin || !(await verifyPassword(password, admin.password_hash))) {
        return jsonRes({ error: 'Identifiants incorrects' }, 401, corsHeaders);
      }

      // Reset failed-login bucket on success
      await db.prepare('DELETE FROM rate_limits WHERE bucket = ?').bind(`login:${ip}`).run();

      const token = await signJwt({ id: admin.id, username: admin.username, tv: Number(admin.token_version || 1) }, getJwtSecret(env));
      return jsonRes({ token, username: admin.username }, 200, corsHeaders);
    }

    // ── Protected /api/admin/* routes ────────────────────────
    if (path.startsWith('/api/admin/')) {
      const authHeader = request.headers.get('Authorization') || '';
      if (!authHeader.startsWith('Bearer ')) {
        return jsonRes({ error: 'Token manquant' }, 401, corsHeaders);
      }
      const adminPayload = await verifyJwt(authHeader.slice(7), getJwtSecret(env));
      if (!adminPayload) {
        return jsonRes({ error: 'Token invalide ou expiré' }, 401, corsHeaders);
      }
      const sessionAdmin = await db.prepare('SELECT id, username, token_version FROM admins WHERE id = ?').bind(adminPayload.id).first();
      if (!sessionAdmin || Number(sessionAdmin.token_version || 1) !== Number(adminPayload.tv || 1)) {
        return jsonRes({ error: 'Session expirée ou révoquée. Veuillez vous reconnecter.' }, 401, corsHeaders);
      }
      adminPayload.username = sessionAdmin.username;
      adminPayload.tv = Number(sessionAdmin.token_version || 1);

      // GET /api/admin/stats
      if (path === '/api/admin/stats' && method === 'GET') {
        const today = new Date().toISOString().slice(0, 10) + '%';
        const [c, cu, ct, d, du, dt] = await Promise.all([
          db.prepare('SELECT COUNT(*) as n FROM contacts').first(),
          db.prepare('SELECT COUNT(*) as n FROM contacts WHERE is_read = 0').first(),
          db.prepare('SELECT COUNT(*) as n FROM contacts WHERE created_at LIKE ?').bind(today).first(),
          db.prepare('SELECT COUNT(*) as n FROM downloads').first(),
          db.prepare('SELECT COUNT(*) as n FROM downloads WHERE is_read = 0').first(),
          db.prepare('SELECT COUNT(*) as n FROM downloads WHERE created_at LIKE ?').bind(today).first(),
        ]);
        return jsonRes({
          contacts: c?.n || 0,
          contacts_unread: cu?.n || 0,
          contacts_today: ct?.n || 0,
          downloads: d?.n || 0,
          downloads_unread: du?.n || 0,
          downloads_today: dt?.n || 0,
        }, 200, corsHeaders);
      }

      // GET /api/admin/contacts | downloads
      if ((path === '/api/admin/contacts' || path === '/api/admin/downloads') && method === 'GET') {
        const table = path.endsWith('/contacts') ? 'contacts' : 'downloads';
        const q = url.searchParams.get('q');
        const read = url.searchParams.get('read');
        const status = url.searchParams.get('status');
        let limitNum = parseInt(url.searchParams.get('limit') || '50', 10);
        if (!Number.isFinite(limitNum) || limitNum < 1) limitNum = 50;
        if (limitNum > 200) limitNum = 200;
        let offsetNum = parseInt(url.searchParams.get('offset') || '0', 10);
        if (!Number.isFinite(offsetNum) || offsetNum < 0) offsetNum = 0;

        let sql = `SELECT * FROM ${table} WHERE 1=1`;
        const binds = [];
        if (q && q.trim()) {
          const like = `%${q.trim()}%`;
          const lastCol = table === 'contacts' ? 'message' : 'guide';
          sql += ` AND (nom LIKE ? OR email LIKE ? OR entreprise LIKE ? OR ${lastCol} LIKE ?)`;
          binds.push(like, like, like, like);
        }
        if (read === '0') sql += ' AND is_read = 0';
        if (read === '1') sql += ' AND is_read = 1';
        if (status && CRM_STATUSES.has(status)) {
          sql += ' AND status = ?';
          binds.push(status);
        }
        sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        binds.push(limitNum, offsetNum);

        const { results } = await db.prepare(sql).bind(...binds).all();
        const totalRow = await db.prepare(`SELECT COUNT(*) as n FROM ${table}`).first();
        return jsonRes({ rows: results || [], total: totalRow?.n || 0 }, 200, corsHeaders);
      }

      // PATCH /api/admin/(contacts|downloads)/:id/crm
      let mCrm = path.match(/^\/api\/admin\/(contacts|downloads)\/([^/]+)\/crm$/);
      if (mCrm && method === 'PATCH') {
        const id = parseId(mCrm[2]);
        if (!id) return jsonRes({ error: 'ID invalide' }, 400, corsHeaders);
        const existing = await db.prepare(`SELECT id, status, notes FROM ${mCrm[1]} WHERE id = ?`).bind(id).first();
        if (!existing) return jsonRes({ error: 'Entrée introuvable' }, 404, corsHeaders);
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const status = typeof parsed.body.status === 'string' && parsed.body.status
          ? parsed.body.status.trim()
          : (existing.status || 'nouveau');
        if (!CRM_STATUSES.has(status)) return jsonRes({ error: 'Statut CRM invalide' }, 400, corsHeaders);
        const notes = typeof parsed.body.notes === 'string' ? parsed.body.notes.slice(0, 2000) : (existing.notes || '');
        await db.prepare(`UPDATE ${mCrm[1]} SET status = ?, notes = ? WHERE id = ?`).bind(status, notes, id).run();
        return jsonRes({ success: true, status, notes }, 200, corsHeaders);
      }

      // PATCH /api/admin/(contacts|downloads)/:id/read
      let m = path.match(/^\/api\/admin\/(contacts|downloads)\/([^/]+)\/read$/);
      if (m && method === 'PATCH') {
        const id = parseId(m[2]);
        if (!id) return jsonRes({ error: 'ID invalide' }, 400, corsHeaders);
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const val = parsed.body.is_read !== undefined ? (parsed.body.is_read ? 1 : 0) : 1;
        const info = await db.prepare(`UPDATE ${m[1]} SET is_read = ? WHERE id = ?`).bind(val, id).run();
        if (!info.meta?.changes) return jsonRes({ error: 'Entrée introuvable' }, 404, corsHeaders);
        return jsonRes({ success: true }, 200, corsHeaders);
      }

      // DELETE /api/admin/(contacts|downloads)/:id
      m = path.match(/^\/api\/admin\/(contacts|downloads)\/([^/]+)$/);
      if (m && method === 'DELETE') {
        const id = parseId(m[2]);
        if (!id) return jsonRes({ error: 'ID invalide' }, 400, corsHeaders);
        const info = await db.prepare(`DELETE FROM ${m[1]} WHERE id = ?`).bind(id).run();
        if (!info.meta?.changes) return jsonRes({ error: 'Entrée introuvable' }, 404, corsHeaders);
        return jsonRes({ success: true }, 200, corsHeaders);
      }

      // GET /api/admin/export/contacts | downloads
      if (path === '/api/admin/export/contacts' && method === 'GET') {
        const { results } = await db.prepare('SELECT * FROM contacts ORDER BY created_at DESC').all();
        const header = 'ID,Nom,Entreprise,Email,Téléphone,Service,Message,Lu,Date,Statut CRM,Notes\n';
        const csv = (results || []).map((r) =>
          [r.id, csvCell(r.nom), csvCell(r.entreprise), csvCell(r.email), csvCell(r.telephone), csvCell(r.service), csvCell(r.message), r.is_read ? 'Oui' : 'Non', r.created_at, csvCell(r.status || 'nouveau'), csvCell(r.notes || '')].join(',')
        ).join('\n');
        return new Response('\uFEFF' + header + csv, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="contacts-miraj.csv"',
          },
        });
      }

      if (path === '/api/admin/export/downloads' && method === 'GET') {
        const { results } = await db.prepare('SELECT * FROM downloads ORDER BY created_at DESC').all();
        const header = 'ID,Guide,Nom,Email,Téléphone,Fonction,Entreprise,Lu,Date,Statut CRM,Notes\n';
        const csv = (results || []).map((r) =>
          [r.id, csvCell(r.guide), csvCell(r.nom), csvCell(r.email), csvCell(r.telephone), csvCell(r.fonction), csvCell(r.entreprise), r.is_read ? 'Oui' : 'Non', r.created_at, csvCell(r.status || 'nouveau'), csvCell(r.notes || '')].join(',')
        ).join('\n');
        return new Response('\uFEFF' + header + csv, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="telechargements-miraj.csv"',
          },
        });
      }

      // POST /api/admin/change-password
      if (path === '/api/admin/change-password' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const { current, newPassword } = parsed.body;
        if (typeof current !== 'string' || typeof newPassword !== 'string' || !current || !newPassword) {
          return jsonRes({ error: 'Mots de passe requis' }, 400, corsHeaders);
        }
        if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,}$/.test(newPassword)) {
          return jsonRes({ error: 'Le mot de passe doit comporter au moins 10 caractères (1 majuscule, 1 minuscule, 1 chiffre).' }, 400, corsHeaders);
        }
        const admin = await db.prepare('SELECT id, username, password_hash, token_version FROM admins WHERE id = ?').bind(adminPayload.id).first();
        if (!admin || !(await verifyPassword(current, admin.password_hash))) {
          return jsonRes({ error: 'Mot de passe actuel incorrect' }, 401, corsHeaders);
        }
        const hash = await hashPassword(newPassword);
        const nextTv = Number(admin.token_version || 1) + 1;
        await db.prepare('UPDATE admins SET password_hash = ?, token_version = ? WHERE id = ?').bind(hash, nextTv, adminPayload.id).run();
        const token = await signJwt({ id: admin.id, username: admin.username, tv: nextTv }, getJwtSecret(env));
        return jsonRes({ success: true, token }, 200, corsHeaders);
      }

      // POST /api/admin/logout-all
      if (path === '/api/admin/logout-all' && method === 'POST') {
        const admin = await db.prepare('SELECT id, token_version FROM admins WHERE id = ?').bind(adminPayload.id).first();
        if (!admin) return jsonRes({ error: 'Compte introuvable' }, 404, corsHeaders);
        const nextTv = Number(admin.token_version || 1) + 1;
        await db.prepare('UPDATE admins SET token_version = ? WHERE id = ?').bind(nextTv, admin.id).run();
        return jsonRes({ success: true }, 200, corsHeaders);
      }

      // GET /api/admin/content
      if (path === '/api/admin/content' && method === 'GET') {
        const { results } = await db.prepare('SELECT key, value FROM site_content').all();
        const content = {};
        (results || []).forEach((r) => {
          if (r.key === 'admin_path' || r.key.startsWith('smtp_') || r.key.startsWith('seo_') || r.key.startsWith('turnstile_')) return;
          content[r.key] = r.value;
        });
        return jsonRes(content, 200, corsHeaders);
      }

      // POST /api/admin/content
      if (path === '/api/admin/content' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const stmts = [];
        for (const [k, v] of Object.entries(parsed.body)) {
          if (ALLOWED_CONTENT_KEYS.includes(k)) {
            const valStr = typeof v === 'string' ? v.slice(0, 2000) : String(v).slice(0, 2000);
            stmts.push(db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, valStr));
          }
        }
        if (stmts.length) await db.batch(stmts);
        return jsonRes({ success: true }, 200, corsHeaders);
      }

      // GET /api/admin/seo
      if (path === '/api/admin/seo' && method === 'GET') {
        const { results } = await db.prepare('SELECT key, value FROM site_content').all();
        const seo = {};
        (results || []).forEach((r) => { if (SEO_KEYS.includes(r.key)) seo[r.key] = r.value; });
        return jsonRes(seo, 200, corsHeaders);
      }

      // POST /api/admin/seo
      if (path === '/api/admin/seo' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const stmts = [];
        for (const [k, v] of Object.entries(parsed.body)) {
          if (SEO_KEYS.includes(k) && typeof v === 'string') {
            stmts.push(db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v.trim().slice(0, 500)));
          }
        }
        if (stmts.length) await db.batch(stmts);
        return jsonRes({ success: true }, 200, corsHeaders);
      }

      // GET /api/admin/settings
      if (path === '/api/admin/settings' && method === 'GET') {
        const row = await db.prepare('SELECT value FROM site_content WHERE key = ?').bind('admin_path').first();
        const val = row && typeof row.value === 'string' && ADMIN_PATH_RE.test(row.value) ? row.value : 'admin';
        const admin = await db.prepare('SELECT username FROM admins WHERE id = ?').bind(adminPayload.id).first();
        return jsonRes({ admin_path: val, username: admin?.username || adminPayload.username }, 200, corsHeaders);
      }

      // POST /api/admin/settings/username
      if (path === '/api/admin/settings/username' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const { newUsername, currentPassword } = parsed.body;
        if (typeof newUsername !== 'string' || typeof currentPassword !== 'string' || !currentPassword) {
          return jsonRes({ error: 'Nouvel identifiant et mot de passe actuel requis.' }, 400, corsHeaders);
        }
        const cleanUser = newUsername.trim();
        if (!USERNAME_RE.test(cleanUser)) {
          return jsonRes({ error: 'Identifiant invalide : 3 à 32 caractères (lettres, chiffres, point, tiret - ou _).' }, 400, corsHeaders);
        }
        const admin = await db.prepare('SELECT id, password_hash, token_version FROM admins WHERE id = ?').bind(adminPayload.id).first();
        if (!admin || !(await verifyPassword(currentPassword, admin.password_hash))) {
          return jsonRes({ error: 'Mot de passe actuel incorrect.' }, 401, corsHeaders);
        }
        const existing = await db.prepare('SELECT id FROM admins WHERE username = ?').bind(cleanUser).first();
        if (existing && String(existing.id) !== String(admin.id)) {
          return jsonRes({ error: 'Cet identifiant est déjà utilisé.' }, 409, corsHeaders);
        }
        await db.prepare('UPDATE admins SET username = ? WHERE id = ?').bind(cleanUser, admin.id).run();
        const token = await signJwt({ id: admin.id, username: cleanUser, tv: Number(admin.token_version || 1) }, getJwtSecret(env));
        return jsonRes({ success: true, username: cleanUser, token }, 200, corsHeaders);
      }

      // POST /api/admin/settings/admin-path
      if (path === '/api/admin/settings/admin-path' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const raw = typeof parsed.body.admin_path === 'string' ? parsed.body.admin_path : '';
        const slug = raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
        if (!ADMIN_PATH_RE.test(slug)) {
          return jsonRes({
            error: 'Chemin invalide : utilisez 3 à 40 caractères (lettres minuscules, chiffres, tirets - ou _).'
          }, 400, corsHeaders);
        }
        if (RESERVED_ADMIN_PATHS.has(slug)) {
          return jsonRes({ error: 'Ce chemin est réservé par le site. Veuillez en choisir un autre.' }, 400, corsHeaders);
        }
        await db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind('admin_path', slug).run();
        return jsonRes({ success: true, admin_path: slug }, 200, corsHeaders);
      }

      // GET /api/admin/settings/smtp
      if (path === '/api/admin/settings/smtp' && method === 'GET') {
        const cfg = await loadSmtpConfig(db, getJwtSecret(env));
        return jsonRes({
          smtp_enabled: cfg.enabled,
          smtp_autoreply: cfg.autoreply,
          smtp_host: cfg.host,
          smtp_port: cfg.port,
          smtp_secure: cfg.secure,
          smtp_user: cfg.user,
          smtp_from: cfg.from,
          smtp_to: cfg.to,
          has_password: cfg.hasPassword,
        }, 200, corsHeaders);
      }

      // POST /api/admin/settings/smtp
      if (path === '/api/admin/settings/smtp' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const { config, error } = validateSmtpConfig(parsed.body);
        if (error) return jsonRes({ error }, 400, corsHeaders);

        const existing = await loadSmtpConfig(db, getJwtSecret(env));
        if (config.smtp_enabled === '1' && !config.smtp_pass && !existing.hasPassword) {
          return jsonRes({ error: 'Mot de passe SMTP requis pour activer les notifications.' }, 400, corsHeaders);
        }

        const stmts = [
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_enabled', config.smtp_enabled),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_autoreply', config.smtp_autoreply),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_host', config.smtp_host),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_port', config.smtp_port),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_secure', config.smtp_secure),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_user', config.smtp_user),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_from', config.smtp_from),
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_to', config.smtp_to),
        ];
        if (config.smtp_pass) {
          const encPass = await encryptSecret(config.smtp_pass, getJwtSecret(env));
          stmts.push(
            db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('smtp_pass_enc', encPass)
          );
        }
        await db.batch(stmts);
        return jsonRes({ success: true, has_password: Boolean(config.smtp_pass || existing.hasPassword) }, 200, corsHeaders);
      }

      // GET /api/admin/settings/turnstile
      if (path === '/api/admin/settings/turnstile' && method === 'GET') {
        const cfg = await loadTurnstileConfig(db, env);
        return jsonRes({
          turnstile_site_key: cfg.siteKey,
          has_secret: cfg.hasSecret,
          enabled: cfg.enabled,
          from_env: cfg.fromEnv,
        }, 200, corsHeaders);
      }

      // POST /api/admin/settings/turnstile
      if (path === '/api/admin/settings/turnstile' && method === 'POST') {
        const parsed = await parseJson(request);
        if (parsed.error) return jsonRes({ error: parsed.error }, parsed.status, corsHeaders);
        const siteKey = typeof parsed.body.turnstile_site_key === 'string' ? parsed.body.turnstile_site_key.trim().slice(0, 120) : '';
        const secret = typeof parsed.body.turnstile_secret === 'string' ? parsed.body.turnstile_secret.trim().slice(0, 200) : '';
        const stmts = [
          db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('turnstile_site_key', siteKey),
        ];
        if (secret) {
          const encTs = await encryptSecret(secret, getJwtSecret(env));
          stmts.push(
            db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('turnstile_secret_enc', encTs)
          );
        } else if (!siteKey) {
          stmts.push(
            db.prepare('INSERT INTO site_content (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('turnstile_secret_enc', '')
          );
        }
        await db.batch(stmts);
        const updated = await loadTurnstileConfig(db, env);
        return jsonRes({
          success: true,
          turnstile_site_key: updated.siteKey,
          has_secret: updated.hasSecret,
          enabled: updated.enabled,
        }, 200, corsHeaders);
      }

      // POST /api/admin/settings/smtp/test
      if (path === '/api/admin/settings/smtp/test' && method === 'POST') {
        const cfg = await loadSmtpConfig(db, getJwtSecret(env));
        if (!cfg.host || !cfg.from || !cfg.to) {
          return jsonRes({ error: 'Enregistrez d’abord un hôte, un expéditeur (From) et un destinataire (To).' }, 400, corsHeaders);
        }
        if (!cfg.pass) {
          return jsonRes({ error: 'Mot de passe SMTP manquant. Saisissez-le et enregistrez avant de tester.' }, 400, corsHeaders);
        }
        try {
          await sendSmtpMail(cfg, buildTestEmail());
          return jsonRes({ success: true }, 200, corsHeaders);
        } catch (err) {
          return jsonRes({ error: err?.message || 'Échec de l’envoi de test SMTP.' }, 502, corsHeaders);
        }
      }
    }

    return jsonRes({ error: 'Route introuvable' }, 404, corsHeaders);
  } catch (err) {
    console.error('API Error:', err?.message || err);
    return jsonRes({ error: 'Erreur serveur' }, 500, corsHeaders);
  }
}
