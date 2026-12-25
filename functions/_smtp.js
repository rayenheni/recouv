// ============================================================
//  MIRAJ Recouvrement — functions/_smtp.js
//  Client SMTP pour Cloudflare Pages Functions (cloudflare:sockets + Web Crypto)
// ============================================================

const ALLOWED_PORTS = new Set([465, 587, 2525]);
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{1,251}[a-z0-9])$/i;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
export const SMTP_KEYS = [
  'smtp_enabled',
  'smtp_autoreply',
  'smtp_host',
  'smtp_port',
  'smtp_secure',
  'smtp_user',
  'smtp_pass_enc',
  'smtp_from',
  'smtp_to',
];

const enc = new TextEncoder();
const dec = new TextDecoder();

function stripCrlf(s) {
  return String(s || '').replace(/[\r\n]+/g, ' ').trim();
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeMimeWord(str) {
  return `=?UTF-8?B?${bytesToBase64(enc.encode(stripCrlf(str)))}?=`;
}

function wrapBase64(str) {
  return bytesToBase64(enc.encode(String(str))).replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function isBlockedHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h || h.includes(':')) return true;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

async function importAesKey(secret) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(String(secret)));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plain, secret) {
  if (!plain) return '';
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plain))));
  // Keep 5-part format compatible (tag is appended to ct in Web Crypto AES-GCM)
  const tag = ct.slice(ct.length - 16);
  const body = ct.slice(0, ct.length - 16);
  return `enc$v1$${bytesToBase64(iv)}$${bytesToBase64(tag)}$${bytesToBase64(body)}`;
}

export async function decryptSecret(stored, secret) {
  if (!stored || typeof stored !== 'string' || !stored.startsWith('enc$v1$')) return '';
  const parts = stored.split('$');
  if (parts.length !== 5) return '';
  const key = await importAesKey(secret);
  const iv = base64ToBytes(parts[2]);
  const tag = base64ToBytes(parts[3]);
  const body = base64ToBytes(parts[4]);
  const combined = new Uint8Array(body.length + tag.length);
  combined.set(body, 0);
  combined.set(tag, body.length);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, combined);
  return dec.decode(plain);
}

export function validateSmtpConfig(input) {
  const b = input && typeof input === 'object' ? input : {};
  const enabled = b.smtp_enabled === true || b.smtp_enabled === '1' || b.smtp_enabled === 'true';
  const autoreply = b.smtp_autoreply === true || b.smtp_autoreply === '1' || b.smtp_autoreply === 'true';
  const host = stripCrlf(b.smtp_host).toLowerCase();
  const port = parseInt(b.smtp_port, 10) || 465;
  const secure = port === 465 ? 'ssl' : (b.smtp_secure === 'ssl' ? 'ssl' : 'starttls');
  const user = stripCrlf(b.smtp_user);
  let pass = typeof b.smtp_pass === 'string' ? b.smtp_pass.replace(/[\r\n]/g, '') : '';
  if (host === 'smtp.gmail.com' && pass) {
    pass = pass.replace(/\s+/g, '');
  }
  const from = stripCrlf(b.smtp_from || user);
  const to = stripCrlf(b.smtp_to);

  if (!ALLOWED_PORTS.has(port)) {
    return { error: 'Port SMTP non autorisé. Utilisez 465 (SSL/TLS recommandé), 587 (STARTTLS) ou 2525.' };
  }
  if (enabled || host) {
    if (!HOST_RE.test(host) || isBlockedHost(host)) {
      return { error: 'Hôte SMTP invalide ou non autorisé.' };
    }
  }
  if (enabled) {
    if (!user) return { error: 'Identifiant SMTP requis pour activer les notifications.' };
    if (!EMAIL_RE.test(from)) return { error: 'Adresse d’expédition (From) invalide.' };
    if (!EMAIL_RE.test(to)) return { error: 'Adresse de réception (To) invalide.' };
  } else {
    if (from && !EMAIL_RE.test(from)) return { error: 'Adresse d’expédition (From) invalide.' };
    if (to && !EMAIL_RE.test(to)) return { error: 'Adresse de réception (To) invalide.' };
  }

  return {
    config: {
      smtp_enabled: enabled ? '1' : '0',
      smtp_autoreply: autoreply ? '1' : '0',
      smtp_host: host,
      smtp_port: String(port),
      smtp_secure: secure,
      smtp_user: user,
      smtp_pass: pass,
      smtp_from: from,
      smtp_to: to,
    },
  };
}

export async function loadSmtpConfig(db, secret) {
  const { results } = await db.prepare('SELECT key, value FROM site_content').all();
  const map = {};
  (results || []).forEach((r) => {
    if (SMTP_KEYS.includes(r.key)) map[r.key] = r.value;
  });
  let pass = '';
  if (map.smtp_pass_enc) {
    try { pass = await decryptSecret(map.smtp_pass_enc, secret); } catch { pass = ''; }
  }
  return {
    enabled: map.smtp_enabled === '1',
    autoreply: map.smtp_autoreply === '1',
    host: map.smtp_host || '',
    port: parseInt(map.smtp_port, 10) || 465,
    secure: map.smtp_secure === 'starttls' ? 'starttls' : 'ssl',
    user: map.smtp_user || '',
    pass,
    hasPassword: Boolean(map.smtp_pass_enc),
    from: map.smtp_from || map.smtp_user || '',
    to: map.smtp_to || '',
  };
}

function buildMimeMessage({ from, to, replyTo, subject, text, html }) {
  const rnd = bytesToBase64(crypto.getRandomValues(new Uint8Array(9))).replace(/[^a-zA-Z0-9]/g, '');
  const boundary = 'miraj_' + rnd;
  const headers = [
    `From: ${encodeMimeWord('MIRAJ Recouvrement')} <${stripCrlf(from)}>`,
    `To: <${stripCrlf(to)}>`,
    ...(replyTo && EMAIL_RE.test(stripCrlf(replyTo)) ? [`Reply-To: <${stripCrlf(replyTo)}>`] : []),
    `Subject: ${encodeMimeWord(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${rnd}@${stripCrlf(from).split('@')[1] || 'mirajrecovery.com'}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(text),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(html),
    '',
    `--${boundary}--`,
  ];
  return (headers.join('\r\n') + '\r\n\r\n' + body.join('\r\n')).replace(/\r\n\./g, '\r\n..');
}

function createSocketSession(socket) {
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  let buf = '';

  const readReply = async () => {
    while (true) {
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          const reply = lines.slice(0, i + 1).join('\n');
          buf = lines.slice(i + 1).join('\r\n');
          return reply;
        }
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('Connexion SMTP fermée prématurément.');
      buf += dec.decode(value, { stream: true });
    }
  };

  const command = async (cmd, expectedCodes) => {
    await writer.write(enc.encode(cmd + '\r\n'));
    const reply = await readReply();
    const code = parseInt(reply.slice(0, 3), 10);
    if (!expectedCodes.includes(code)) {
      throw new Error(`Erreur SMTP (${code}): ${reply.replace(/\s+/g, ' ').slice(0, 180)}`);
    }
    return reply;
  };

  const release = () => {
    try { reader.releaseLock(); } catch {}
    try { writer.releaseLock(); } catch {}
  };

  return { readReply, command, release };
}

export async function sendSmtpMail(config, message) {
  const { connect } = await import('cloudflare:sockets');
  const port = Number(config.port) || 465;
  const host = stripCrlf(config.host);
  const useImplicitTls = config.secure === 'ssl' || port === 465;

  let socket = connect(
    { hostname: host, port },
    { secureTransport: useImplicitTls ? 'on' : 'starttls' }
  );
  let session = createSocketSession(socket);

  try {
    const greet = await session.readReply();
    if (!greet.startsWith('220')) throw new Error(`Réponse SMTP initiale invalide: ${greet.slice(0, 120)}`);

    let ehlo = await session.command('EHLO mirajrecovery.com', [250]);

    if (!useImplicitTls) {
      await session.command('STARTTLS', [220]);
      session.release();
      socket = socket.startTls();
      session = createSocketSession(socket);
      ehlo = await session.command('EHLO mirajrecovery.com', [250]);
    }

    if (config.user && config.pass) {
      if (/AUTH\b.*LOGIN/i.test(ehlo)) {
        await session.command('AUTH LOGIN', [334]);
        await session.command(bytesToBase64(enc.encode(config.user)), [334]);
        await session.command(bytesToBase64(enc.encode(config.pass)), [235]);
      } else {
        const plain = bytesToBase64(enc.encode(`\u0000${config.user}\u0000${config.pass}`));
        await session.command(`AUTH PLAIN ${plain}`, [235]);
      }
    }

    await session.command(`MAIL FROM:<${stripCrlf(config.from)}>`, [250]);
    await session.command(`RCPT TO:<${stripCrlf(message.to || config.to)}>`, [250, 251]);
    await session.command('DATA', [354]);
    const mime = buildMimeMessage({
      from: config.from,
      to: message.to || config.to,
      replyTo: message.replyTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    await session.command(`${mime}\r\n.`, [250]);
    try { await session.command('QUIT', [221]); } catch {}
    session.release();
    await socket.close();
    return { success: true };
  } catch (err) {
    session.release();
    try { await socket.close(); } catch {}
    throw err;
  }
}

function waDigits(tel) {
  let n = String(tel || '').replace(/[^\d]/g, '');
  if (!n) return '';
  if (n.startsWith('00')) n = n.slice(2);
  if (n.length === 8) n = '216' + n;
  return n;
}

function wrapEmailLayout(title, badge, rows, bodyHtml, waHref) {
  const trs = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:10px 14px;background:#F4F3EF;font-weight:700;color:#4B5563;font-size:13px;border-bottom:1px solid #EBEAE5;width:140px;">${escHtml(k)}</td><td style="padding:10px 14px;color:#111827;font-size:14px;border-bottom:1px solid #EBEAE5;">${escHtml(v)}</td></tr>`)
    .join('');
  const waBtn = waHref
    ? `<p style="margin:20px 0 0;"><a href="${escHtml(waHref)}" style="display:inline-block;background:#15803D;color:#FFFFFF;text-decoration:none;padding:10px 20px;border-radius:50px;font-weight:700;font-size:13px;">Répondre sur WhatsApp</a></p>`
    : '';
  return `<!DOCTYPE html><html lang="fr"><body style="margin:0;padding:24px;background:#FAF9F6;font-family:'Plus Jakarta Sans',Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #EBEAE5;border-radius:20px;overflow:hidden;">
    <div style="background:#0F141C;padding:24px 28px;border-bottom:3px solid #F5A623;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.1em;color:#F5A623;text-transform:uppercase;margin-bottom:6px;">${escHtml(badge)}</div>
      <h1 style="margin:0;font-size:20px;color:#FFFFFF;">${escHtml(title)}</h1>
    </div>
    <div style="padding:24px 28px;">
      <table style="width:100%;border-collapse:collapse;border:1px solid #EBEAE5;border-radius:12px;overflow:hidden;">${trs}</table>
      ${bodyHtml || ''}
      ${waBtn}
    </div>
    <div style="padding:16px 28px;background:#FAF9F6;border-top:1px solid #EBEAE5;font-size:12px;color:#6B7280;">
      Notification automatique — MIRAJ Recouvrement
    </div>
  </div></body></html>`;
}

export function buildContactEmail(c) {
  const wa = waDigits(c.telephone);
  const subject = `Nouveau contact : ${stripCrlf(c.nom)}${c.service ? ' — ' + stripCrlf(c.service) : ''}`;
  const text = [
    'Nouvelle demande de contact reçue sur mirajrecovery.com',
    `Nom : ${c.nom}`,
    `Entreprise : ${c.entreprise || '—'}`,
    `Email : ${c.email}`,
    `Téléphone : ${c.telephone || '—'}`,
    `Service : ${c.service || '—'}`,
    '',
    'Message :',
    c.message,
  ].join('\n');
  const html = wrapEmailLayout(
    'Nouvelle demande de contact',
    'Formulaire site web',
    [['Nom', c.nom], ['Entreprise', c.entreprise || '—'], ['Email', c.email], ['Téléphone', c.telephone || '—'], ['Service', c.service || '—']],
    `<div style="margin-top:18px;padding:14px 16px;background:#FAF9F6;border-left:3px solid #F5A623;border-radius:0 10px 10px 0;font-size:14px;color:#111827;white-space:pre-wrap;">${escHtml(c.message)}</div>`,
    wa ? `https://wa.me/${wa}` : ''
  );
  return { subject, text, html, replyTo: c.email };
}

export function buildDownloadEmail(d) {
  const wa = waDigits(d.telephone);
  const subject = `Demande de guide : ${stripCrlf(d.guideLabel || d.guide)} — ${stripCrlf(d.nom)}`;
  const text = [
    'Nouvelle demande de guide reçue (envoi manuel requis)',
    `Guide : ${d.guideLabel || d.guide}`,
    `Nom : ${d.nom}`,
    `Fonction : ${d.fonction}`,
    `Entreprise : ${d.entreprise}`,
    `Email : ${d.email}`,
    `Téléphone : ${d.telephone}`,
  ].join('\n');
  const html = wrapEmailLayout(
    'Nouvelle demande de guide (envoi manuel)',
    'Ressources gratuites',
    [['Guide', d.guideLabel || d.guide], ['Nom', d.nom], ['Fonction', d.fonction], ['Entreprise', d.entreprise], ['Email', d.email], ['Téléphone', d.telephone]],
    '<p style="margin-top:16px;font-size:13px;color:#4B5563;">Pensez à envoyer le PDF correspondant par email ou WhatsApp et à marquer la demande comme traitée dans votre espace Admin.</p>',
    wa ? `https://wa.me/${wa}` : ''
  );
  return { subject, text, html, replyTo: d.email };
}

export function buildContactAutoReplyEmail(c, cfg) {
  const serviceLabel = c.service || 'Demande d’audit';
  const subject = "Accusé de réception — Votre demande d'audit | MIRAJ Recouvrement";
  const text = [
    `Bonjour ${c.nom},`,
    '',
    'Nous confirmons la bonne réception de votre demande auprès du Cabinet MIRAJ Recouvrement.',
    `Objet : ${serviceLabel}`,
    '',
    'Un juriste spécialisé étudie votre dossier et vous répondra sous 48h ouvrées.',
    'Pour toute urgence, vous pouvez nous joindre au +216 20 309 212 ou sur WhatsApp : https://wa.me/21620309212',
    '',
    'Cordialement,',
    'L’équipe MIRAJ Recouvrement',
    '62, Avenue de France, 3ème étage – Bureau n°9, 2013 Ben Arous, Tunisie',
  ].join('\n');
  const html = wrapEmailLayout(
    'Votre demande a bien été reçue',
    'Accusé de réception',
    [
      ['Demandeur', c.nom],
      ['Objet', serviceLabel],
      ['Délai de réponse', 'Sous 48h ouvrées'],
      ['Téléphone direct', '+216 20 309 212'],
    ],
    `<p style="margin-top:16px;font-size:14px;color:#374151;line-height:1.6;">Bonjour <strong>${escHtml(c.nom)}</strong>,<br><br>Merci d'avoir contacté <strong>MIRAJ Recouvrement</strong>. Votre demande d'audit confidentiel est bien enregistrée et un juriste dédié reviendra vers vous sous <strong>48 heures ouvrées</strong> avec une première analyse de faisabilité.</p>`,
    'https://wa.me/21620309212?text=' + encodeURIComponent("Bonjour MIRAJ Recouvrement, je souhaite suivre ma demande d'audit.")
  );
  return {
    to: stripCrlf(c.email),
    replyTo: (cfg && (cfg.to || cfg.from)) || '',
    subject,
    text,
    html,
  };
}

export function buildDownloadAutoReplyEmail(d, cfg) {
  const label = d.guideLabel || d.guide;
  const subject = 'Votre demande de guide — MIRAJ Recouvrement';
  const text = [
    `Bonjour ${d.nom},`,
    '',
    `Nous avons bien reçu votre demande pour : ${label}.`,
    'Notre équipe vous transmettra le guide PDF manuellement par email ou WhatsApp dans les plus brefs délais.',
    '',
    'Pour échanger immédiatement avec un juriste : +216 20 309 212 (https://wa.me/21620309212)',
    '',
    'Cordialement,',
    'L’équipe MIRAJ Recouvrement',
  ].join('\n');
  const html = wrapEmailLayout(
    'Demande de guide bien enregistrée',
    'Ressources MIRAJ',
    [
      ['Demandeur', d.nom],
      ['Guide demandé', label],
      ['Envoi', 'Transmission manuelle par email / WhatsApp'],
      ['Contact direct', '+216 20 309 212'],
    ],
    `<p style="margin-top:16px;font-size:14px;color:#374151;line-height:1.6;">Bonjour <strong>${escHtml(d.nom)}</strong>,<br><br>Votre demande concernant le <strong>${escHtml(label)}</strong> est bien enregistrée. Un membre de notre équipe vous enverra le document PDF très prochainement par email ou WhatsApp.</p>`,
    'https://wa.me/21620309212?text=' + encodeURIComponent(`Bonjour MIRAJ Recouvrement, je viens de demander le ${label}.`)
  );
  return {
    to: stripCrlf(d.email),
    replyTo: (cfg && (cfg.to || cfg.from)) || '',
    subject,
    text,
    html,
  };
}

export function buildTestEmail() {
  return {
    subject: 'Test SMTP — MIRAJ Recouvrement',
    text: 'Ceci est un email de test envoyé depuis votre espace Admin MIRAJ Recouvrement. Votre configuration SMTP fonctionne correctement.',
    html: wrapEmailLayout(
      'Configuration SMTP opérationnelle',
      'Email de test',
      [['Statut', 'Connexion et authentification réussies'], ['Date', new Date().toLocaleString('fr-FR')]],
      '<p style="margin-top:16px;font-size:14px;color:#4B5563;">Vous recevrez désormais une notification à chaque soumission de formulaire de contact ou de demande de guide.</p>'
    ),
  };
}
