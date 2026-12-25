// ============================================================
//  MIRAJ Recouvrement — Cloudflare Pages Dynamic Admin Path Middleware
//  Lit admin_path depuis D1 uniquement quand nécessaire (0 requête sur pages publiques)
// ============================================================

const ADMIN_PATH_RE = /^[a-z0-9][a-z0-9_-]{2,39}$/;

const PUBLIC_PATHS = new Set([
  '/',
  '/index.html',
  '/etudes-commerciales-financieres',
  '/recouvrement-de-creances',
  '/externalisation-relance-commerciale',
  '/formation-conseil-juridique',
  '/mentions-legales',
  '/politique-de-confidentialite',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/favicon.ico',
]);

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const p = url.pathname;

  // Servir le fichier Google Search Console directement en HTTP 200
  // (évite la redirection 308 automatique de Cloudflare Pages sur .html)
  if (p === '/googlef2f7cc91fc6ae93d.html') {
    return new Response('google-site-verification: googlef2f7cc91fc6ae93d.html', {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  // Adapter dynamiquement le domaine dans sitemap.xml et robots.txt
  // (évite l'erreur Google Search Console "URL non autorisée" sur recouv.pages.dev)
  if (p === '/sitemap.xml' || p === '/robots.txt') {
    const assetRes = await env.ASSETS.fetch(request);
    if (!assetRes.ok) return assetRes;
    const host = url.hostname.toLowerCase();
    const isAllowedHost =
      host === 'recouv.pages.dev' ||
      host.endsWith('.recouv.pages.dev') ||
      host === 'mirajrecovery.com' ||
      host === 'www.mirajrecovery.com';
    let text = await assetRes.text();
    if (isAllowedHost && url.origin !== 'https://mirajrecovery.com') {
      text = text.replaceAll('https://mirajrecovery.com', url.origin);
    }
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': p === '/sitemap.xml' ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  // Fast-path : aucune requête D1 sur l'API, les assets statiques et les pages publiques connues
  if (
    p.startsWith('/api/') ||
    p.startsWith('/assets/') ||
    PUBLIC_PATHS.has(p)
  ) {
    return next();
  }

  let slug = 'admin';
  if (env.DB) {
    try {
      const row = await env.DB.prepare('SELECT value FROM site_content WHERE key = ?').bind('admin_path').first();
      if (row && typeof row.value === 'string' && ADMIN_PATH_RE.test(row.value)) {
        slug = row.value;
      }
    } catch {
      slug = 'admin';
    }
  }

  const base = '/' + slug;

  // Redirection vers slash final pour conserver les chemins relatifs (admin.css, admin.js)
  if (p === base) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: base + '/',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  // Servir l'espace admin depuis /admin/* via env.ASSETS
  if (p.startsWith(base + '/')) {
    const sub = p.slice(base.length);
    const assetPath = (sub === '/admin.css' || sub === '/admin.js')
      ? '/admin' + sub
      : '/admin/index.html';
    const assetUrl = new URL(assetPath, url.origin);
    const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
    const headers = new Headers(assetRes.headers);
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    if (assetPath === '/admin/index.html') {
      headers.set('Cache-Control', 'no-store');
    }
    return new Response(assetRes.body, {
      status: assetRes.status,
      headers,
    });
  }

  // Bloquer /admin si le client l'a déplacé vers un autre chemin
  if (slug !== 'admin' && (p === '/admin' || p.startsWith('/admin/'))) {
    return new Response('Not found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  return next();
}
