# Déploiement sur Cloudflare Pages + Base de données gratuite Cloudflare D1

Ce projet est prêt pour **Cloudflare Pages** (hébergement statique mondial gratuit + bande passante illimitée) avec **Cloudflare Pages Functions** (`/api/*`) et **Cloudflare D1** (base SQLite serverless gratuite : 5 Go de stockage, 5 M de lectures/jour, 100 k écritures/jour).

## 1. Pousser le code sur GitHub
```bash
git add .
git commit -m "Admin redesign, 4 service pages, Cloudflare Pages + D1 setup"
git push origin main
```

## 2. Créer la base de données gratuite Cloudflare D1
Depuis le tableau de bord Cloudflare (**Storage & Databases → D1 SQL Database → Create**), nommez-la `miraj-db` (ou via CLI) :

```bash
npx wrangler login
npx wrangler d1 create miraj-db
```

1. Copiez le `database_id` affiché et remplacez `REPLACE_WITH_YOUR_D1_DATABASE_ID` dans [wrangler.toml](wrangler.toml).
2. Appliquez le schéma initial et les contenus par défaut :
```bash
npx wrangler d1 execute miraj-db --remote --file=migrations/0001_init.sql
```
*(Si votre base D1 existait déjà avant cette mise à jour, exécutez également la migration CRM & sessions :)*
```bash
npx wrangler d1 execute miraj-db --remote --file=migrations/0002_crm_and_sessions.sql
```

## 3. Connecter GitHub à Cloudflare Pages
Dans Cloudflare (**Workers & Pages → Create → Pages → Connect to Git**) :
- Sélectionnez le dépôt `rayenheni/recouv` (branche `main`).
- **Framework preset :** `None`
- **Build command :** `npm run build`
- **Build output directory :** `dist`

*(Seuls les fichiers publics sont copiés dans `dist/`. Le dossier `server/`, `migrations/`, `functions/`, `audit-seo-miraj.md` et les fichiers internes ne sont jamais exposés.)*

## 4. Lier la base D1 & ajouter les variables d'environnement
Dans votre projet Pages (**Settings → Bindings → Add → D1 Database**) :
- **Variable name :** `DB`
- **D1 Database :** `miraj-db`

Dans **Settings → Variables and Secrets** (en mode **Encrypt** pour les secrets) :
| Variable | Exemple / Règle |
|---|---|
| `NODE_ENV` | `production` |
| `JWT_SECRET` | Chaîne aléatoire ≥ 32 caractères (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `ADMIN_USERNAME` | `admin` (ou identifiant personnalisé) |
| `ADMIN_PASSWORD` | Mot de passe fort ≥ 10 car. (majuscule, minuscule, chiffre) |
| `ALLOWED_ORIGINS` | `https://mirajrecovery.com,https://www.mirajrecovery.com` |

Relancez un déploiement (**Deployments → Retry deployment**) pour activer les bindings et variables.

## 5. Lier votre nom de domaine personnalisé
Dans votre projet Pages (**Custom domains → Set up a custom domain**) :
1. Ajoutez `mirajrecovery.com` puis `www.mirajrecovery.com`.
2. Si votre domaine est déjà sur Cloudflare DNS, les enregistrements CNAME sont créés automatiquement.
3. Sinon, chez votre registrar (ex. OVH, Namecheap, etc.), ajoutez le domaine dans Cloudflare et remplacez les serveurs DNS (nameservers).
4. Activez **SSL/TLS → Full (Strict)** et **Always Use HTTPS**.

## 6. Configurer Gmail SMTP & accusés de réception automatiques
1. Connectez-vous à l'espace Admin → **Paramètres → Notifications Email (SMTP / Gmail)**.
2. Cliquez sur **« Pré-remplir Gmail SMTP »** (`smtp.gmail.com`, port `465`, SSL/TLS, accusé de réception activé).
3. Sur le compte Google : activez la **validation en 2 étapes**, puis créez un **mot de passe d'application** (16 caractères) sur `https://myaccount.google.com/apppasswords`.
4. Renseignez :
   - **Identifiant SMTP** : votre adresse Gmail (ex. `votre.compte@gmail.com` ou Google Workspace `info@miraj-recouv.com`).
   - **Mot de passe SMTP** : les 16 caractères du mot de passe d'application (chiffré AES-256-GCM en base D1 ; les espaces sont retirés automatiquement).
   - **Expéditeur (From)** : la même adresse Gmail (Gmail réécrit toujours `From` avec le compte authentifié ou un alias Send-As vérifié).
   - **Destinataire (To)** : l'adresse où vous souhaitez recevoir les alertes.
5. Enregistrez puis cliquez sur **« Envoyer un email de test »**.

*(Note : le port 25 est bloqué par Cloudflare Workers — utilisez impérativement le port **465 SSL/TLS**. Si vous utilisez **Google Workspace** avec `mirajrecovery.com`, ajoutez dans Cloudflare DNS les enregistrements **SPF** `v=spf1 include:_spf.google.com ~all`, **DKIM** fourni par Google Admin, et **DMARC** `_dmarc` `v=DMARC1; p=quarantine; rua=mailto:info@miraj-recouv.com`.)*

## 7. Protection anti-spam Cloudflare Turnstile (optionnel)
1. Dans Cloudflare Dashboard → **Turnstile → Add widget** : choisissez le mode **Managed** et ajoutez `mirajrecovery.com` (et `localhost` pour les tests locaux).
2. Copiez la **Site Key** et la **Secret Key** dans **Admin → Paramètres → Cloudflare Turnstile** (la clé secrète est chiffrée AES-256-GCM et n'est jamais exposée publiquement).
3. Alternative via variables d'environnement Pages : `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, et `TURNSTILE_HOSTNAMES` (ex. `mirajrecovery.com,www.mirajrecovery.com`).

## 8. Statistiques sans cookies (Cloudflare Web Analytics)
Dans Cloudflare Dashboard → **Analytics & Logs → Web Analytics → Add a site**, sélectionnez `mirajrecovery.com` : aucune bannière cookies n'est requise (100% respectueux de la confidentialité).

## 9. Vérifications post-déploiement
- `https://mirajrecovery.com/api/health` → `{ "status": "ok", "runtime": "cloudflare-pages-d1" }`
- `https://mirajrecovery.com/admin` → connectez-vous avec `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
- `https://mirajrecovery.com/sitemap.xml` → contient les 7 pages (accueil, 4 services, 2 légales).
- `https://mirajrecovery.com/server/server.js` → HTTP 404.
