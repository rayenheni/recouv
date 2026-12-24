// ============================================================
//  MIRAJ Recouvrement — server/turnstile.js
//  Vérification Cloudflare Turnstile optionnelle côté serveur
// ============================================================

const { encryptSecret, decryptSecret } = require('./mailer');

const TURNSTILE_KEYS = ['turnstile_site_key', 'turnstile_secret_enc'];

function getExpectedHostnames(env = process.env) {
  const raw = env && env.TURNSTILE_HOSTNAMES ? String(env.TURNSTILE_HOSTNAMES) : '';
  return new Set(
    raw
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
}

function loadTurnstileConfig(db, env = process.env) {
  const rows = db.prepare('SELECT key, value FROM site_content').all();
  const map = {};
  rows.forEach((r) => {
    if (TURNSTILE_KEYS.includes(r.key)) map[r.key] = r.value;
  });

  const envSiteKey = (env && env.TURNSTILE_SITE_KEY ? String(env.TURNSTILE_SITE_KEY) : '').trim();
  const envSecret = (env && (env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET)
    ? String(env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET)
    : '').trim();

  let dbSecret = '';
  if (map.turnstile_secret_enc) {
    try {
      dbSecret = decryptSecret(map.turnstile_secret_enc);
    } catch {
      dbSecret = '';
    }
  }

  const siteKey = (map.turnstile_site_key || envSiteKey || '').trim();
  const secret = (dbSecret || envSecret || '').trim();
  const hasSecret = Boolean(map.turnstile_secret_enc || envSecret);
  const fromEnv = Boolean(!map.turnstile_site_key && !map.turnstile_secret_enc && (envSiteKey || envSecret));

  return {
    siteKey,
    secret,
    hasSecret,
    enabled: Boolean(siteKey && secret),
    fromEnv,
  };
}

async function verifyTurnstileToken({ secret, token, remoteip, expectedAction, expectedHostnames }) {
  if (!secret) return { ok: true, skipped: true };

  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, error: 'Validation anti-bot requise.' };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
    });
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

module.exports = {
  TURNSTILE_KEYS,
  encryptSecret,
  getExpectedHostnames,
  loadTurnstileConfig,
  verifyTurnstileToken,
};
