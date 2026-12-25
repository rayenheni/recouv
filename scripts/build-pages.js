// ============================================================
//  MIRAJ Recouvrement — Cloudflare Pages static output builder
//  Copie UNIQUEMENT les fichiers publics dans dist/ (aucun code serveur)
// ============================================================

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const PUBLIC_FILES = [
  'index.html',
  'etudes-commerciales-financieres.html',
  'recouvrement-de-creances.html',
  'externalisation-relance-commerciale.html',
  'formation-conseil-juridique.html',
  'mentions-legales.html',
  'politique-de-confidentialite.html',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  'googlef2f7cc91fc6ae93d.html',
  '_headers',
  '_redirects',
];

const PUBLIC_DIRS = ['assets', 'admin'];

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

if (fs.existsSync(DIST)) fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const file of PUBLIC_FILES) {
  const src = path.join(ROOT, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Fichier public manquant : ${file}`);
  }
  fs.copyFileSync(src, path.join(DIST, file));
}

for (const dir of PUBLIC_DIRS) {
  const src = path.join(ROOT, dir);
  if (!fs.existsSync(src)) {
    throw new Error(`Dossier public manquant : ${dir}`);
  }
  copyDir(src, path.join(DIST, dir));
}

console.log('✅  Build Cloudflare Pages terminé → dist/');
