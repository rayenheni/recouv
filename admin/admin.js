/* ============================================================
   MIRAJ Admin — admin.js
   Frontend logic for the admin panel
   ============================================================ */

'use strict';

const API = '/api';
let token = localStorage.getItem('miraj_token');
let currentTab = 'dashboard';
let statsInterval = null;

// ── Debounce ──────────────────────────────────────────────────
function debounce(fn, ms = 350) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ── API helper ────────────────────────────────────────────────
async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

// ── Format date ───────────────────────────────────────────────
function fmtDate(str) {
  if (!str) return '—';
  return new Date(str).toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

// ── Escape HTML ───────────────────────────────────────────────
function esc(str) {
  if (str === null || str === undefined || str === '') return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Guide label ───────────────────────────────────────────────
const GUIDE_LABELS = {
  amiable:     'Recouvrement amiable',
  psychologie: 'Psychologie',
  juridique:   'Recouvrement juridique',
};
function guideLabel(g) { return GUIDE_LABELS[g] || g; }

// ── CRM Pipeline helpers ──────────────────────────────────────
const CRM_STATUS_MAP = {
  nouveau: { label: 'Nouveau',             cls: 'pill--crm-nouveau' },
  audit:   { label: 'Audit en cours',      cls: 'pill--crm-audit' },
  devis:   { label: 'Proposition envoyée', cls: 'pill--crm-devis' },
  signe:   { label: 'Dossier signé',       cls: 'pill--crm-signe' },
  cloture: { label: 'Clôturé',             cls: 'pill--crm-cloture' },
};
function crmPill(status) {
  const key = CRM_STATUS_MAP[status] ? status : 'nouveau';
  const info = CRM_STATUS_MAP[key];
  return `<span class="pill ${info.cls}">${esc(info.label)}</span>`;
}
function crmOptionsHtml(current) {
  const active = CRM_STATUS_MAP[current] ? current : 'nouveau';
  return Object.entries(CRM_STATUS_MAP)
    .map(([k, v]) => `<option value="${k}"${k === active ? ' selected' : ''}>${esc(v.label)}</option>`)
    .join('');
}

// ── WhatsApp helpers ──────────────────────────────────────────
// Normalise un numéro (216 20 309 212 / 20309212 / +216-20-309-212) → 21620309212
function waNumber(tel) {
  let n = String(tel || '').replace(/[^\d]/g, '');
  if (!n) return '';
  if (n.indexOf('00') === 0) n = n.slice(2);
  if (n.length === 8) n = '216' + n; // numéro local tunisien
  return n;
}

// Construit un lien wa.me avec message pré-rempli (renvoie '' si pas de numéro)
function waLink(tel, text) {
  const n = waNumber(tel);
  if (!n) return '';
  return `https://wa.me/${n}${text ? '?text=' + encodeURIComponent(text) : ''}`;
}

const WA_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.347-.347.52-.52.174-.174.232-.297.347-.495.115-.198.057-.371-.03-.52-.086-.148-.66-1.59-.904-2.176-.239-.578-.482-.5-.66-.51-.172-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>';

// Bouton d'action (icône) pour les lignes du tableau
function waRowButton(tel, text) {
  const href = waLink(tel, text);
  if (!href) return '';
  return `<a class="btn-icon btn-icon--wa" href="${href}" target="_blank" rel="noopener noreferrer"
    title="Répondre sur WhatsApp" aria-label="Répondre sur WhatsApp">${WA_ICON}</a>`;
}

// Bouton complet pour les fiches détaillées
function waDetailButton(tel, text) {
  const href = waLink(tel, text);
  if (!href) return '';
  return `<a class="btn btn--wa btn--sm" href="${href}" target="_blank" rel="noopener noreferrer">
    ${WA_ICON}<span>Répondre sur WhatsApp</span></a>`;
}

// ============================================================
//  AUTH
// ============================================================
function showApp(username) {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('adminApp').style.display    = 'grid';
  document.getElementById('topbarUser').textContent    = username || 'admin';
  initApp();
}

function showLogin() {
  token = null;
  if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }
  localStorage.removeItem('miraj_token');
  document.getElementById('adminApp').style.display   = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
}

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('loginBtn');
  const err = document.getElementById('loginError');
  const loginUserEl = document.getElementById('loginUser');
  const loginPassEl = document.getElementById('loginPass');
  err.style.display = 'none';
  btn.disabled = true; btn.textContent = 'Connexion…';
  try {
    const data = await api('/admin/login', {
      method: 'POST',
      body: { username: loginUserEl.value.trim(), password: loginPassEl.value }
    });
    token = data.token;
    localStorage.setItem('miraj_token', token);
    showApp(data.username);
  } catch (ex) {
    err.textContent   = ex.message;
    err.style.display = 'block';
  } finally {
    btn.disabled = false; btn.innerHTML = '<span>Se connecter</span><svg class="arrow-shift" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>';
  }
});

document.getElementById('logoutBtn').addEventListener('click', showLogin);

// ============================================================
//  TAB NAVIGATION
// ============================================================
const TAB_TITLES = {
  dashboard: 'Tableau de bord',
  contacts:  'Contacts',
  downloads: 'Demandes de guides',
  settings:  'Paramètres',
  seo:       'Paramètres SEO',
  content:   'Contenu du site'
};

function switchTab(tab) {
  currentTab = tab;
  // update nav
  document.querySelectorAll('.nav-item[data-tab]').forEach(el => {
    el.classList.toggle('nav-item--active', el.dataset.tab === tab);
  });
  // update content
  document.querySelectorAll('.tab-content').forEach(el => {
    el.classList.toggle('is-active', el.id === `tab-${tab}`);
  });
  document.getElementById('topbarTitle').textContent = TAB_TITLES[tab] || tab;
  // load data
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'contacts')  loadContacts();
  if (tab === 'downloads') loadDownloads();
  if (tab === 'content')   loadSiteContent();
  if (tab === 'seo')       loadSeoSettings();
  if (tab === 'settings')  loadAdminSettings();
  closeMobileSidebar();
}

// Mobile sidebar toggle
const sidebarEl = document.getElementById('adminSidebar');
const sidebarBackdrop = document.getElementById('sidebarBackdrop');
const sidebarToggle = document.getElementById('sidebarToggle');

function closeMobileSidebar() {
  if (sidebarEl) sidebarEl.classList.remove('is-open');
  if (sidebarBackdrop) sidebarBackdrop.classList.remove('is-open');
  if (sidebarToggle) sidebarToggle.setAttribute('aria-expanded', 'false');
}

if (sidebarToggle && sidebarEl && sidebarBackdrop) {
  sidebarToggle.addEventListener('click', () => {
    const open = sidebarEl.classList.toggle('is-open');
    sidebarBackdrop.classList.toggle('is-open', open);
    sidebarToggle.setAttribute('aria-expanded', String(open));
  });
  sidebarBackdrop.addEventListener('click', closeMobileSidebar);
}

document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-tab-jump]').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tabJump));
});

// ============================================================
//  DASHBOARD
// ============================================================
async function loadDashboard() {
  try {
    const s = await api('/admin/stats');
    document.getElementById('statContacts').textContent        = s.contacts;
    document.getElementById('statContactsUnread').textContent  = s.contacts_unread;
    document.getElementById('statContactsToday').textContent   = `+${s.contacts_today} aujourd'hui`;
    document.getElementById('statDownloads').textContent       = s.downloads;
    document.getElementById('statDownloadsUnread').textContent = s.downloads_unread;
    document.getElementById('statDownloadsToday').textContent  = `+${s.downloads_today} aujourd'hui`;

    // Badges
    setBadge('badgeContacts',  s.contacts_unread);
    setBadge('badgeDownloads', s.downloads_unread);

    // Recent contacts (5) — also cache in contactsData so row clicks work from dashboard
    const dc = await api('/admin/contacts?limit=5');
    contactsData = dc.rows;
    document.getElementById('dashRecentContacts').innerHTML =
      dc.rows.length ? miniContactTable(dc.rows) : emptyState(ICON_MAIL, 'Aucun contact reçu pour le moment');

    // Recent downloads (5) — also cache in downloadsData so row clicks work from dashboard
    const dd = await api('/admin/downloads?limit=5');
    downloadsData = dd.rows;
    document.getElementById('dashRecentDownloads').innerHTML =
      dd.rows.length ? miniDownloadTable(dd.rows) : emptyState(ICON_FILE, 'Aucune demande de guide pour le moment');

  } catch (ex) { console.error(ex); }
}

function setBadge(id, n) {
  const el = document.getElementById(id);
  if (n > 0) { el.textContent = n; el.style.display = 'inline-block'; }
  else        { el.style.display = 'none'; }
}

const ICON_CHECK  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const ICON_CIRCLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';
const ICON_TRASH  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
const ICON_MAIL   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>';
const ICON_FILE   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

function emptyState(icon, msg) {
  return `<div class="empty"><div class="empty-icon">${icon}</div><div>${msg}</div></div>`;
}

// ── Mini tables for dashboard ──────────────────────────────────
function miniContactTable(rows) {
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>
      <th>Nom</th><th>Email</th><th>Service</th><th>Date</th><th>Statut</th>
    </tr></thead>
    <tbody>
      ${rows.map(r => `
        <tr class="${r.is_read ? '' : 'unread'}" data-action="open-contact" data-id="${Number(r.id)}" title="Voir le détail">
          <td class="cell-name">${esc(r.nom)}</td>
          <td class="cell-email">${esc(r.email)}</td>
          <td>${esc(r.service) || '—'}</td>
          <td class="cell-date">${fmtDate(r.created_at)}</td>
          <td><span class="pill ${r.is_read ? 'pill--read' : 'pill--unread'}">${r.is_read ? 'Lu' : 'Nouveau'}</span></td>
        </tr>`).join('')}
    </tbody>
  </table></div>`;
}

function miniDownloadTable(rows) {
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>
      <th>Nom</th><th>Email</th><th>Guide</th><th>Date</th><th>Statut</th>
    </tr></thead>
    <tbody>
      ${rows.map(r => `
        <tr class="${r.is_read ? '' : 'unread'}" data-action="open-download" data-id="${Number(r.id)}" title="Voir le détail">
          <td class="cell-name">${esc(r.nom)}</td>
          <td class="cell-email">${esc(r.email)}</td>
          <td><span class="pill pill--guide">${esc(guideLabel(r.guide))}</span></td>
          <td class="cell-date">${fmtDate(r.created_at)}</td>
          <td><span class="pill ${r.is_read ? 'pill--read' : 'pill--unread'}">${r.is_read ? 'Traité' : 'À envoyer'}</span></td>
        </tr>`).join('')}
    </tbody>
  </table></div>`;
}

// ============================================================
//  CONTACTS
// ============================================================
let contactsData = [];

async function loadContacts() {
  const q      = document.getElementById('contactSearch').value;
  const read   = document.getElementById('contactFilter').value;
  const status = document.getElementById('contactStatusFilter') ? document.getElementById('contactStatusFilter').value : '';
  const container = document.getElementById('contactsTable');
  container.innerHTML = '<div class="empty">Chargement…</div>';

  try {
    const data = await api(`/admin/contacts?q=${encodeURIComponent(q)}&read=${read}&status=${encodeURIComponent(status)}&limit=100`);
    contactsData = data.rows;
    renderContactsTable(data.rows, data.total);
  } catch (ex) {
    container.innerHTML = `<div class="empty">${esc(ex.message)}</div>`;
  }
}

function renderContactsTable(rows, total) {
  const container = document.getElementById('contactsTable');
  if (!rows.length) {
    container.innerHTML = `<div class="panel">${emptyState(ICON_MAIL, 'Aucun contact trouvé')}</div>`;
    return;
  }
  container.innerHTML = `
    <div class="panel">
      <div class="panel__head">
        <span style="font-size:.85rem; color:var(--text-muted); font-weight:600;">${rows.length} / ${total} entrée(s)</span>
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr>
          <th>Nom</th><th>Entreprise</th><th>Email</th><th>Service</th><th>Message</th><th>Date</th><th>Suivi CRM</th><th>Actions</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => `
            <tr class="${r.is_read ? '' : 'unread'}" data-action="open-contact" data-id="${Number(r.id)}" title="Voir le détail">
              <td class="cell-name">${esc(r.nom)}</td>
              <td>${esc(r.entreprise) || '—'}</td>
              <td class="cell-email">${esc(r.email)}</td>
              <td>${esc(r.service) || '—'}</td>
              <td class="cell-msg">${esc(r.message)}</td>
              <td class="cell-date">${fmtDate(r.created_at)}</td>
              <td>${crmPill(r.status)}</td>
              <td data-stop-prop="1">
                <div class="row-actions">
                  ${waRowButton(r.telephone, `Bonjour ${r.nom}, MIRAJ Recouvrement a bien reçu votre demande. Comment pouvons-nous vous aider ?`)}
                  <button type="button" class="btn-icon btn-icon--read" title="${r.is_read ? 'Marquer non lu' : 'Marquer lu'}"
                    aria-label="${r.is_read ? 'Marquer non lu' : 'Marquer lu'}"
                    data-action="toggle-read" data-type="contacts" data-id="${Number(r.id)}" data-read="${r.is_read ? 1 : 0}">${r.is_read ? ICON_CIRCLE : ICON_CHECK}</button>
                  <button type="button" class="btn-icon btn-icon--danger" title="Supprimer" aria-label="Supprimer"
                    data-action="confirm-delete" data-type="contacts" data-id="${Number(r.id)}">${ICON_TRASH}</button>
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
}

// Search & filter listeners
document.getElementById('contactSearch').addEventListener('input', debounce(loadContacts));
document.getElementById('contactFilter').addEventListener('change', loadContacts);
const contactStatusFilterEl = document.getElementById('contactStatusFilter');
if (contactStatusFilterEl) contactStatusFilterEl.addEventListener('change', loadContacts);

// Export CSV link (JWT envoyé uniquement via Authorization header)
document.getElementById('exportContacts').addEventListener('click', (e) => {
  e.preventDefault();
  fetchExport('/admin/export/contacts', 'contacts-miraj.csv');
});

// ============================================================
//  DOWNLOADS
// ============================================================
let downloadsData = [];

async function loadDownloads() {
  const q      = document.getElementById('downloadSearch').value;
  const read   = document.getElementById('downloadFilter').value;
  const status = document.getElementById('downloadStatusFilter') ? document.getElementById('downloadStatusFilter').value : '';
  const container = document.getElementById('downloadsTable');
  container.innerHTML = '<div class="empty">Chargement…</div>';

  try {
    const data = await api(`/admin/downloads?q=${encodeURIComponent(q)}&read=${read}&status=${encodeURIComponent(status)}&limit=100`);
    downloadsData = data.rows;
    renderDownloadsTable(data.rows, data.total);
  } catch (ex) {
    container.innerHTML = `<div class="empty">${esc(ex.message)}</div>`;
  }
}

function renderDownloadsTable(rows, total) {
  const container = document.getElementById('downloadsTable');
  if (!rows.length) {
    container.innerHTML = `<div class="panel">${emptyState(ICON_FILE, 'Aucune demande de guide trouvée')}</div>`;
    return;
  }
  container.innerHTML = `
    <div class="panel">
      <div class="panel__head">
        <span style="font-size:.85rem; color:var(--text-muted); font-weight:600;">${rows.length} / ${total} entrée(s)</span>
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr>
          <th>Nom</th><th>Entreprise</th><th>Email</th><th>Fonction</th><th>Guide</th><th>Date</th><th>Suivi CRM</th><th>Actions</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => `
            <tr class="${r.is_read ? '' : 'unread'}" data-action="open-download" data-id="${Number(r.id)}" title="Voir le détail">
              <td class="cell-name">${esc(r.nom)}</td>
              <td>${esc(r.entreprise) || '—'}</td>
              <td class="cell-email">${esc(r.email)}</td>
              <td>${esc(r.fonction) || '—'}</td>
              <td><span class="pill pill--guide">${esc(guideLabel(r.guide))}</span></td>
              <td class="cell-date">${fmtDate(r.created_at)}</td>
              <td>${crmPill(r.status)}</td>
              <td data-stop-prop="1">
                <div class="row-actions">
                  ${waRowButton(r.telephone, `Bonjour ${r.nom}, MIRAJ Recouvrement vous envoie le guide demandé. Souhaitez-vous être rappelé par un juriste ?`)}
                  <button type="button" class="btn-icon btn-icon--read" title="${r.is_read ? 'Marquer à envoyer' : 'Marquer traité'}"
                    aria-label="${r.is_read ? 'Marquer à envoyer' : 'Marquer traité'}"
                    data-action="toggle-read" data-type="downloads" data-id="${Number(r.id)}" data-read="${r.is_read ? 1 : 0}">${r.is_read ? ICON_CIRCLE : ICON_CHECK}</button>
                  <button type="button" class="btn-icon btn-icon--danger" title="Supprimer" aria-label="Supprimer"
                    data-action="confirm-delete" data-type="downloads" data-id="${Number(r.id)}">${ICON_TRASH}</button>
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
}

document.getElementById('downloadSearch').addEventListener('input', debounce(loadDownloads));
document.getElementById('downloadFilter').addEventListener('change', loadDownloads);
const downloadStatusFilterEl = document.getElementById('downloadStatusFilter');
if (downloadStatusFilterEl) downloadStatusFilterEl.addEventListener('change', loadDownloads);
document.getElementById('exportDownloads').addEventListener('click', (e) => {
  e.preventDefault();
  fetchExport('/admin/export/downloads', 'telechargements-miraj.csv');
});

// ── CSV export via fetch (with auth header) ───────────────────
async function fetchExport(path, filename) {
  try {
    const res = await fetch(API + path, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Export échoué');
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  } catch (ex) { alert(ex.message); }
}

// ============================================================
//  READ / DELETE
// ============================================================
async function toggleRead(type, id, currentRead) {
  try {
    await api(`/admin/${type}/${id}/read`, {
      method: 'PATCH',
      body: { is_read: currentRead ? 0 : 1 }
    });
    if (currentTab === 'contacts')  loadContacts();
    else if (currentTab === 'downloads') loadDownloads();
    else loadDashboard();
    updateStats();
  } catch (ex) { alert(ex.message); }
}

let pendingDelete = null;
function confirmDelete(type, id) {
  pendingDelete = { type, id };
  document.getElementById('confirmText').textContent = `Supprimer cette entrée définitivement ?`;
  document.getElementById('confirmModal').style.display = 'flex';
}
function closeConfirm(confirmed) {
  document.getElementById('confirmModal').style.display = 'none';
  if (confirmed && pendingDelete) {
    const { type, id } = pendingDelete;
    api(`/admin/${type}/${id}`, { method: 'DELETE' }).then(() => {
      if (currentTab === 'contacts')  loadContacts();
      else if (currentTab === 'downloads') loadDownloads();
      else loadDashboard();
      updateStats();
    }).catch(ex => alert(ex.message));
  }
  pendingDelete = null;
}

// ============================================================
//  DETAIL MODALS
// ============================================================
function openContact(id) {
  const r = contactsData.find(x => x.id === id);
  if (!r) return;
  document.getElementById('detailContent').innerHTML = `
    <div class="detail-title">${esc(r.nom)}</div>
    <div class="detail-date">${fmtDate(r.created_at)}</div>
    <div class="detail-grid">
      <div class="detail-label">Email</div>      <div class="detail-value">${esc(r.email)}</div>
      <div class="detail-label">Téléphone</div>  <div class="detail-value">${esc(r.telephone) || '—'}</div>
      <div class="detail-label">Entreprise</div> <div class="detail-value">${esc(r.entreprise) || '—'}</div>
      <div class="detail-label">Service</div>    <div class="detail-value">${esc(r.service) || '—'}</div>
      <div class="detail-label detail-full">Message</div>
      <div class="detail-value detail-full" style="white-space:pre-wrap;">${esc(r.message)}</div>
    </div>
    <div class="crm-box">
      <div class="crm-box__title">Suivi CRM &amp; notes internes</div>
      <div class="crm-box__row">
        <select id="crmStatusSelect" aria-label="Statut du dossier">${crmOptionsHtml(r.status)}</select>
      </div>
      <textarea id="crmNotesInput" placeholder="Ajouter une note interne (montant, relance effectuée, appel client…)">${esc(r.notes || '')}</textarea>
      <div class="crm-box__actions">
        <button type="button" class="btn btn--rust btn--sm" data-action="save-crm" data-type="contacts" data-id="${Number(r.id)}">Enregistrer le suivi</button>
        <span id="crmSaveMsg" class="crm-save-msg"></span>
      </div>
    </div>
    <div class="detail-actions">
      ${waDetailButton(r.telephone, `Bonjour ${r.nom}, MIRAJ Recouvrement a bien reçu votre demande${r.service ? ' concernant : ' + r.service : ''}. Comment pouvons-nous vous aider ?`)}
      <button type="button" class="btn btn--outline btn--sm" data-action="modal-toggle-read" data-type="contacts" data-id="${Number(r.id)}" data-read="${r.is_read ? 1 : 0}">
        ${r.is_read ? '○ Marquer non lu' : '✓ Marquer lu'}
      </button>
      <button type="button" class="btn btn--sm btn--danger"
        data-action="modal-delete" data-type="contacts" data-id="${Number(r.id)}">✕ Supprimer</button>
    </div>`;
  document.getElementById('detailModal').style.display = 'flex';
  // auto-mark as read
  if (!r.is_read) {
    api(`/admin/contacts/${r.id}/read`, { method: 'PATCH', body: { is_read: 1 } })
      .then(() => { r.is_read = 1; updateStats(); });
  }
}

function openDownload(id) {
  const r = downloadsData.find(x => x.id === id);
  if (!r) return;
  document.getElementById('detailContent').innerHTML = `
    <div class="detail-title">${esc(r.nom)}</div>
    <div class="detail-date">${fmtDate(r.created_at)}</div>
    <div class="detail-grid">
      <div class="detail-label">Email</div>      <div class="detail-value">${esc(r.email)}</div>
      <div class="detail-label">Téléphone</div>  <div class="detail-value">${esc(r.telephone) || '—'}</div>
      <div class="detail-label">Entreprise</div> <div class="detail-value">${esc(r.entreprise) || '—'}</div>
      <div class="detail-label">Fonction</div>   <div class="detail-value">${esc(r.fonction) || '—'}</div>
      <div class="detail-label">Guide</div>
      <div class="detail-value"><span class="pill pill--guide">${esc(guideLabel(r.guide))}</span></div>
    </div>
    <div class="crm-box">
      <div class="crm-box__title">Suivi CRM &amp; notes internes</div>
      <div class="crm-box__row">
        <select id="crmStatusSelect" aria-label="Statut du dossier">${crmOptionsHtml(r.status)}</select>
      </div>
      <textarea id="crmNotesInput" placeholder="Ajouter une note interne (guide envoyé le…, relance commerciale…)">${esc(r.notes || '')}</textarea>
      <div class="crm-box__actions">
        <button type="button" class="btn btn--rust btn--sm" data-action="save-crm" data-type="downloads" data-id="${Number(r.id)}">Enregistrer le suivi</button>
        <span id="crmSaveMsg" class="crm-save-msg"></span>
      </div>
    </div>
    <div class="detail-actions">
      ${waDetailButton(r.telephone, `Bonjour ${r.nom}, MIRAJ Recouvrement a bien reçu votre demande de guide. Souhaitez-vous être rappelé par un juriste ?`)}
      <button type="button" class="btn btn--outline btn--sm" data-action="modal-toggle-read" data-type="downloads" data-id="${Number(r.id)}" data-read="${r.is_read ? 1 : 0}">
        ${r.is_read ? '○ Marquer non lu' : '✓ Marquer lu'}
      </button>
      <button type="button" class="btn btn--sm btn--danger"
        data-action="modal-delete" data-type="downloads" data-id="${Number(r.id)}">✕ Supprimer</button>
    </div>`;
  document.getElementById('detailModal').style.display = 'flex';
  if (!r.is_read) {
    api(`/admin/downloads/${r.id}/read`, { method: 'PATCH', body: { is_read: 1 } })
      .then(() => { r.is_read = 1; updateStats(); });
  }
}

function closeDetail() {
  document.getElementById('detailModal').style.display = 'none';
  if (currentTab === 'contacts')       loadContacts();
  else if (currentTab === 'downloads') loadDownloads();
  else                                 loadDashboard();
}

// ============================================================
//  SETTINGS — Custom Admin URL Path
// ============================================================
function updatePathPreview(val) {
  const clean = String(val || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase() || 'admin';
  const el = document.getElementById('adminPathPreview');
  if (el) el.textContent = `${window.location.origin}/${clean}/`;
}

async function loadAdminSettings() {
  const input = document.getElementById('adminPathInput');
  const userInput = document.getElementById('userNew');
  try {
    const s = await api('/admin/settings');
    if (input && s.admin_path) {
      input.value = s.admin_path;
      updatePathPreview(s.admin_path);
    }
    if (userInput && s.username) {
      userInput.value = s.username;
    }
  } catch (ex) {
    if (input) updatePathPreview(input.value);
    console.error('Erreur chargement paramètres:', ex);
  }
  loadSmtpSettings();
  loadTurnstileSettings();
}

// ============================================================
//  SETTINGS — Cloudflare Turnstile
// ============================================================
async function loadTurnstileSettings() {
  const siteEl = document.getElementById('turnstileSiteKey');
  if (!siteEl) return;
  try {
    const s = await api('/admin/settings/turnstile');
    siteEl.value = s.turnstile_site_key || '';
    const secEl = document.getElementById('turnstileSecret');
    const hintEl = document.getElementById('turnstileSecretHint');
    secEl.value = '';
    if (s.has_secret) {
      secEl.placeholder = '•••••••••••• (enregistrée — laisser vide pour conserver)';
      if (hintEl) hintEl.textContent = s.from_env
        ? 'Clé active via variable d’environnement serveur.'
        : 'Clé secrète enregistrée et chiffrée (AES-256). Laissez vide pour la conserver.';
    } else {
      secEl.placeholder = '0x4AAAAAAA...';
      if (hintEl) hintEl.textContent = 'Optionnel : tant que vide, les formulaires utilisent la protection honeypot + délai.';
    }
  } catch (ex) {
    console.error('Erreur chargement Turnstile:', ex);
  }
}

const turnstileForm = document.getElementById('turnstileForm');
if (turnstileForm) {
  turnstileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('turnstileAlert');
    const btn = document.getElementById('turnstileSaveBtn');
    alert.className = 'alert';
    alert.style.display = 'none';
    if (btn) btn.disabled = true;
    try {
      const data = await api('/admin/settings/turnstile', {
        method: 'POST',
        body: {
          turnstile_site_key: document.getElementById('turnstileSiteKey').value.trim(),
          turnstile_secret: document.getElementById('turnstileSecret').value.trim(),
        },
      });
      alert.className = 'alert alert--success';
      alert.textContent = data.enabled
        ? '✓ Cloudflare Turnstile activé sur les formulaires publics.'
        : '✓ Configuration Turnstile enregistrée (désactivée tant que les deux clés ne sont pas renseignées).';
      alert.style.display = 'block';
      loadTurnstileSettings();
    } catch (ex) {
      alert.className = 'alert alert--error';
      alert.textContent = ex.message || 'Erreur lors de la sauvegarde Turnstile.';
      alert.style.display = 'block';
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

// ============================================================
//  SETTINGS — SMTP Notifications
// ============================================================
async function loadSmtpSettings() {
  const hostEl = document.getElementById('smtpHost');
  if (!hostEl) return;
  try {
    const s = await api('/admin/settings/smtp');
    document.getElementById('smtpEnabled').checked = Boolean(s.smtp_enabled);
    const autoEl = document.getElementById('smtpAutoreply');
    if (autoEl) autoEl.checked = Boolean(s.smtp_autoreply);
    hostEl.value = s.smtp_host || '';
    document.getElementById('smtpPort').value = String(s.smtp_port || 465);
    document.getElementById('smtpUser').value = s.smtp_user || '';
    document.getElementById('smtpFrom').value = s.smtp_from || '';
    document.getElementById('smtpTo').value = s.smtp_to || '';
    const passEl = document.getElementById('smtpPass');
    const hintEl = document.getElementById('smtpPassHint');
    passEl.value = '';
    if (s.has_password) {
      passEl.placeholder = '•••••••••••• (enregistré — laisser vide pour conserver)';
      if (hintEl) hintEl.textContent = 'Un mot de passe SMTP est déjà enregistré et chiffré (AES-256). Laissez vide pour le conserver.';
    } else {
      passEl.placeholder = "Mot de passe d'application SMTP";
      if (hintEl) hintEl.textContent = 'Aucun mot de passe enregistré pour le moment.';
    }
  } catch (ex) {
    console.error('Erreur chargement SMTP:', ex);
  }
}

const smtpGmailPresetBtn = document.getElementById('smtpGmailPresetBtn');
if (smtpGmailPresetBtn) {
  smtpGmailPresetBtn.addEventListener('click', () => {
    document.getElementById('smtpEnabled').checked = true;
    const autoEl = document.getElementById('smtpAutoreply');
    if (autoEl) autoEl.checked = true;
    document.getElementById('smtpHost').value = 'smtp.gmail.com';
    document.getElementById('smtpPort').value = '465';
    const userEl = document.getElementById('smtpUser');
    const fromEl = document.getElementById('smtpFrom');
    if (userEl.value.trim() && !fromEl.value.trim()) fromEl.value = userEl.value.trim();
    const alert = document.getElementById('smtpAlert');
    alert.className = 'alert alert--success';
    alert.textContent = 'Preset Gmail appliqué (smtp.gmail.com:465 SSL/TLS). Saisissez votre adresse Gmail, votre mot de passe d’application (16 caractères) et cliquez sur Enregistrer.';
    alert.style.display = 'block';
    if (!userEl.value.trim()) userEl.focus();
    else document.getElementById('smtpPass').focus();
  });
}

const smtpUserEl = document.getElementById('smtpUser');
if (smtpUserEl) {
  smtpUserEl.addEventListener('blur', () => {
    const host = (document.getElementById('smtpHost').value || '').trim().toLowerCase();
    const fromEl = document.getElementById('smtpFrom');
    if (host === 'smtp.gmail.com' && smtpUserEl.value.trim() && !fromEl.value.trim()) {
      fromEl.value = smtpUserEl.value.trim();
    }
  });
}

const smtpForm = document.getElementById('smtpForm');
if (smtpForm) {
  smtpForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('smtpAlert');
    const btn = document.getElementById('smtpSaveBtn');
    const port = Number(document.getElementById('smtpPort').value) || 465;
    alert.className = 'alert';
    alert.style.display = 'none';
    if (btn) btn.disabled = true;

    try {
      const payload = {
        smtp_enabled: document.getElementById('smtpEnabled').checked,
        smtp_autoreply: document.getElementById('smtpAutoreply') ? document.getElementById('smtpAutoreply').checked : false,
        smtp_host: document.getElementById('smtpHost').value.trim(),
        smtp_port: port,
        smtp_secure: port === 465 ? 'ssl' : 'starttls',
        smtp_user: document.getElementById('smtpUser').value.trim(),
        smtp_pass: document.getElementById('smtpPass').value,
        smtp_from: document.getElementById('smtpFrom').value.trim(),
        smtp_to: document.getElementById('smtpTo').value.trim(),
      };
      const data = await api('/admin/settings/smtp', { method: 'POST', body: payload });
      alert.className = 'alert alert--success';
      alert.textContent = payload.smtp_enabled
        ? '✓ Configuration SMTP enregistrée et notifications activées.'
        : '✓ Configuration SMTP enregistrée (notifications désactivées).';
      alert.style.display = 'block';
      if (data.has_password) {
        const passEl = document.getElementById('smtpPass');
        passEl.value = '';
        passEl.placeholder = '•••••••••••• (enregistré — laisser vide pour conserver)';
      }
      loadSmtpSettings();
    } catch (ex) {
      alert.className = 'alert alert--error';
      alert.textContent = ex.message || 'Erreur lors de la sauvegarde SMTP.';
      alert.style.display = 'block';
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

const smtpTestBtn = document.getElementById('smtpTestBtn');
if (smtpTestBtn) {
  smtpTestBtn.addEventListener('click', async () => {
    const alert = document.getElementById('smtpAlert');
    alert.className = 'alert';
    alert.style.display = 'none';
    smtpTestBtn.disabled = true;
    const orig = smtpTestBtn.textContent;
    smtpTestBtn.textContent = 'Envoi en cours…';
    try {
      await api('/admin/settings/smtp/test', { method: 'POST' });
      alert.className = 'alert alert--success';
      alert.textContent = '✓ Email de test envoyé avec succès ! Vérifiez votre boîte de réception (et les spams).';
      alert.style.display = 'block';
    } catch (ex) {
      alert.className = 'alert alert--error';
      alert.textContent = ex.message || 'Échec de l’envoi de test SMTP.';
      alert.style.display = 'block';
    } finally {
      smtpTestBtn.disabled = false;
      smtpTestBtn.textContent = orig;
    }
  });
}

const adminPathInput = document.getElementById('adminPathInput');
if (adminPathInput) {
  adminPathInput.addEventListener('input', (e) => updatePathPreview(e.target.value));
}

const adminPathForm = document.getElementById('adminPathForm');
if (adminPathForm) {
  adminPathForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('pathAlert');
    const btn = document.getElementById('adminPathSaveBtn');
    const raw = adminPathInput ? adminPathInput.value : '';
    const slug = raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
    alert.className = 'alert';
    alert.style.display = 'none';
    if (btn) btn.disabled = true;

    try {
      const data = await api('/admin/settings/admin-path', {
        method: 'POST',
        body: { admin_path: slug },
      });
      const newUrl = `${window.location.origin}/${data.admin_path}/`;
      alert.className = 'alert alert--success';
      alert.textContent = `✓ Chemin mis à jour ! Redirection vers ${newUrl}…`;
      alert.style.display = 'block';
      updatePathPreview(data.admin_path);
      setTimeout(() => { window.location.href = `/${data.admin_path}/`; }, 1500);
    } catch (ex) {
      alert.className = 'alert alert--error';
      alert.textContent = ex.message || 'Impossible de modifier le chemin.';
      alert.style.display = 'block';
      if (btn) btn.disabled = false;
    }
  });
}

// ============================================================
//  SETTINGS — change username
// ============================================================
const usernameForm = document.getElementById('usernameForm');
if (usernameForm) {
  usernameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('userAlert');
    const btn = document.getElementById('usernameSaveBtn');
    const newUsername = document.getElementById('userNew').value.trim();
    const currentPassword = document.getElementById('userCurrentPwd').value;
    alert.className = 'alert';
    alert.style.display = 'none';
    if (btn) btn.disabled = true;

    try {
      const data = await api('/admin/settings/username', {
        method: 'POST',
        body: { newUsername, currentPassword },
      });
      if (data.token) {
        token = data.token;
        localStorage.setItem('miraj_token', token);
      }
      document.getElementById('topbarUser').textContent = data.username;
      document.getElementById('userNew').value = data.username;
      document.getElementById('userCurrentPwd').value = '';
      alert.className = 'alert alert--success';
      alert.textContent = `✓ Identifiant mis à jour : ${data.username}.`;
      alert.style.display = 'block';
    } catch (ex) {
      alert.className = 'alert alert--error';
      alert.textContent = ex.message || 'Impossible de modifier l’identifiant.';
      alert.style.display = 'block';
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

// ============================================================
//  SETTINGS — change password
// ============================================================
document.getElementById('pwdForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const alert  = document.getElementById('pwdAlert');
  const newPwd = document.getElementById('pwdNew').value;
  const cnf    = document.getElementById('pwdConfirm').value;
  alert.className = 'alert'; alert.style.display = 'none';

  if (newPwd !== cnf) {
    alert.className = 'alert alert--error';
    alert.textContent = 'Les mots de passe ne correspondent pas.';
    alert.style.display = 'block';
    return;
  }
  try {
    const data = await api('/admin/change-password', {
      method: 'POST',
      body: { current: document.getElementById('pwdCurrent').value, newPassword: newPwd }
    });
    if (data.token) {
      token = data.token;
      localStorage.setItem('miraj_token', token);
    }
    alert.className   = 'alert alert--success';
    alert.textContent = '✓ Mot de passe modifié et anciennes sessions révoquées.';
    alert.style.display = 'block';
    e.target.reset();
  } catch (ex) {
    alert.className   = 'alert alert--error';
    alert.textContent = ex.message;
    alert.style.display = 'block';
  }
});

const logoutAllBtn = document.getElementById('logoutAllBtn');
if (logoutAllBtn) {
  logoutAllBtn.addEventListener('click', async () => {
    const alert = document.getElementById('pwdAlert');
    logoutAllBtn.disabled = true;
    try {
      await api('/admin/logout-all', { method: 'POST' });
      showLogin();
    } catch (ex) {
      if (alert) {
        alert.className = 'alert alert--error';
        alert.textContent = ex.message || 'Impossible de révoquer les sessions.';
        alert.style.display = 'block';
      }
      logoutAllBtn.disabled = false;
    }
  });
}

// Modales & délégation d'événements (sans inline onclick — CSP strict)
document.getElementById('detailCloseBtn').addEventListener('click', closeDetail);
document.getElementById('detailModal').addEventListener('click', (e) => {
  if (e.target.id === 'detailModal') closeDetail();
});
document.getElementById('confirmCancelBtn').addEventListener('click', () => closeConfirm(false));
document.getElementById('confirmOkBtn').addEventListener('click', () => closeConfirm(true));

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-stop-prop]')) {
    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;
    e.stopPropagation();
    const { action, type, id, read } = actionBtn.dataset;
    if (action === 'toggle-read') toggleRead(type, Number(id), Number(read));
    if (action === 'confirm-delete') confirmDelete(type, Number(id));
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, type, id, read } = el.dataset;
  if (action === 'open-contact') openContact(Number(id));
  else if (action === 'open-download') openDownload(Number(id));
  else if (action === 'modal-toggle-read') { toggleRead(type, Number(id), Number(read)); closeDetail(); }
  else if (action === 'modal-delete') { closeDetail(); confirmDelete(type, Number(id)); }
  else if (action === 'save-crm') saveCrm(type, Number(id), el);
});

async function saveCrm(type, id, btn) {
  const statusEl = document.getElementById('crmStatusSelect');
  const notesEl = document.getElementById('crmNotesInput');
  const msgEl = document.getElementById('crmSaveMsg');
  if (!statusEl || !notesEl) return;
  const status = statusEl.value;
  const notes = notesEl.value;
  btn.disabled = true;
  if (msgEl) msgEl.textContent = 'Enregistrement…';
  try {
    await api(`/admin/${type}/${id}/crm`, { method: 'PATCH', body: { status, notes } });
    const list = type === 'contacts' ? contactsData : downloadsData;
    const item = list.find(x => x.id === id);
    if (item) { item.status = status; item.notes = notes; }
    if (msgEl) { msgEl.style.color = '#15803D'; msgEl.textContent = '✓ Suivi enregistré'; }
  } catch (ex) {
    if (msgEl) { msgEl.style.color = '#B91C1C'; msgEl.textContent = ex.message || 'Erreur'; }
  } finally {
    btn.disabled = false;
  }
}

// ============================================================
//  SEO PARAMETERS (persistés via /api/admin/seo)
// ============================================================
async function loadSeoSettings() {
  try {
    const seo = await api('/admin/seo');
    if (seo.seo_title && document.getElementById('seoTitle')) document.getElementById('seoTitle').value = seo.seo_title;
    if (seo.seo_desc && document.getElementById('seoDesc')) document.getElementById('seoDesc').value = seo.seo_desc;
    if (seo.seo_canonical && document.getElementById('seoCanonical')) document.getElementById('seoCanonical').value = seo.seo_canonical;
    if (seo.seo_geo && document.getElementById('seoGeo')) document.getElementById('seoGeo').value = seo.seo_geo;
  } catch (ex) {
    console.error('Erreur chargement SEO:', ex);
  }
}

const seoForm = document.getElementById('seoForm');
if (seoForm) {
  seoForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('seoAlert');
    if (alert) alert.style.display = 'none';
    const payload = {
      seo_title: document.getElementById('seoTitle').value.trim(),
      seo_desc: document.getElementById('seoDesc').value.trim(),
      seo_canonical: document.getElementById('seoCanonical').value.trim(),
      seo_geo: document.getElementById('seoGeo').value.trim(),
    };
    try {
      await api('/admin/seo', { method: 'POST', body: payload });
      if (alert) {
        alert.className = 'alert alert--success';
        alert.textContent = '✓ Les paramètres SEO ont été enregistrés dans la base de données.';
        alert.style.display = 'block';
        setTimeout(() => { alert.style.display = 'none'; }, 5000);
      }
    } catch (ex) {
      if (alert) {
        alert.className = 'alert alert--error';
        alert.textContent = ex.message || 'Erreur lors de la sauvegarde SEO';
        alert.style.display = 'block';
      }
    }
  });
}

// ============================================================
//  SITE CONTENT CMS
// ============================================================
async function loadSiteContent() {
  try {
    const content = await api('/admin/content');
    for (const [key, val] of Object.entries(content)) {
      const field = document.getElementById(`cms_${key}`);
      if (field) field.value = val;
    }
  } catch (ex) {
    console.error('Erreur chargement contenu:', ex);
  }
}

const siteContentForm = document.getElementById('siteContentForm');
if (siteContentForm) {
  siteContentForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alert = document.getElementById('contentAlert');
    if (alert) alert.style.display = 'none';
    
    const formData = new FormData(siteContentForm);
    const payload = {};
    formData.forEach((val, key) => { payload[key] = val; });

    try {
      await api('/admin/content', {
        method: 'POST',
        body: payload
      });
      if (alert) {
        alert.className = 'alert alert--success';
        alert.textContent = '✓ Contenu du site web mis à jour et publié avec succès !';
        alert.style.display = 'block';
        setTimeout(() => { alert.style.display = 'none'; }, 5000);
      }
    } catch (ex) {
      if (alert) {
        alert.className = 'alert alert--error';
        alert.textContent = ex.message || 'Erreur lors de la mise à jour';
        alert.style.display = 'block';
      }
    }
  });
}

// ============================================================
//  STATS REFRESH (lightweight)
// ============================================================
async function updateStats() {
  try {
    const s = await api('/admin/stats');
    setBadge('badgeContacts',  s.contacts_unread);
    setBadge('badgeDownloads', s.downloads_unread);
    if (currentTab === 'dashboard') {
      document.getElementById('statContactsUnread').textContent  = s.contacts_unread;
      document.getElementById('statDownloadsUnread').textContent = s.downloads_unread;
    }
  } catch {}
}

// ============================================================
//  INIT
// ============================================================
function initApp() {
  switchTab('dashboard');
  if (statsInterval) clearInterval(statsInterval);
  statsInterval = setInterval(updateStats, 60000);
}

// ── Check if already logged in ────────────────────────────────
function decodeJwtPayload(t) {
  const b64 = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return JSON.parse(atob(padded));
}

(async () => {
  if (token) {
    try {
      await api('/admin/stats'); // verify token validity
      const u = decodeJwtPayload(token);
      showApp(u.username);
    } catch {
      showLogin();
    }
  }
})();
