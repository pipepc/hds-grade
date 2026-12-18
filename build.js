// Genera public/data.json y public/details/ a partir de Discogs
const fs = require('fs');

const TOKEN = process.env.DISCOGS_TOKEN;
if (!TOKEN) throw new Error('Falta DISCOGS_TOKEN');
// Identificadores de Discogs que no deben aparecer en la web
const BLACKLIST = new Set(require('./blacklist.json').map(Number));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(route, params = {}) {
  const url = new URL('https://api.discogs.com' + route);
  url.search = new URLSearchParams(params);
  for (let i = 0; i < 3; i++) {
    await sleep(1100); // máximo 60 peticiones por minuto
    const res = await fetch(url, { headers: {
      Authorization: `Discogs token=${TOKEN}`,
      'User-Agent': 'HeroesWeb/1.0'
    } });
    if (res.status === 429) { await sleep(60000); continue; }
    if (!res.ok) throw new Error(`Discogs: error ${res.status}`);
    return res.json();
  }
  throw new Error('Discogs: demasiadas peticiones');
}

// Escribe la tabla en el HTML para que los buscadores la lean sin ejecutar JavaScript
function seo(list) {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const rows = [...list].sort((a, b) => (b.info?.price ?? -1) - (a.info?.price ?? -1)).map(r => `<tr><td></td><td>${esc(r.title)}</td><td>${r.year ?? ''}</td><td>${esc(r.format)}</td><td>${esc(r.country)}</td><td>${r.info?.have ?? ''}</td><td>${r.info?.price != null ? r.info.price.toFixed(2).replace('.', ',') + ' €' : 'Sin stock'}</td></tr>`).join('');
  let html = fs.readFileSync('public/index.html', 'utf8')
    .replace(/<tbody id="rows">[\s\S]*?<\/tbody>/, () => `<tbody id="rows">${rows}</tbody>`);

  // Analytics (GoatCounter): solo se añade si GOATCOUNTER_CODE está definido
  html = html.replace(/<!-- analytics -->[\s\S]*?<!-- \/analytics -->\s*/, '');
  const gc = (process.env.GOATCOUNTER_CODE || '').trim();
  if (/^[a-z0-9-]+$/i.test(gc)) {
    html = html.replace('</head>', () => `<!-- analytics -->
  <script data-goatcounter="https://${gc}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
<!-- /analytics -->
</head>`);
  } else if (gc) console.warn('GOATCOUNTER_CODE no es válido (solo letras, números y guiones); se omite.');

  const url = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  if (url !== '/') {
    const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Héroes del Silencio: índice de valoración de sus discos', url, inLanguage: 'es', dateModified: new Date().toISOString(), about: { '@type': 'MusicGroup', name: 'Héroes del Silencio' } };
    html = html.replace('</head>', () => `  <link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${url}og.png">
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>`);
    fs.writeFileSync('public/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url}</loc><lastmod>${new Date().toISOString()}</lastmod></url></urlset>`);
  }
  fs.writeFileSync('public/index.html', html);
}

async function main() {
    const list = [];
    let page = 1, pages = 1;
    do {
      const data = await api('/database/search', { type: 'release', artist: 'Héroes Del Silencio', per_page: 100, page });
      pages = data.pagination.pages;
      for (const r of data.results) {
        if (BLACKLIST.has(r.id)) continue;
        if (!/h[eé]roes del silencio/i.test(r.title)) continue;
        list.push({
          id: r.id, title: r.title.replace(/^.*? - /, ''), year: Number(r.year) || null,
          format: (r.format || []).join(', '), country: r.country || '', catno: r.catno || '',
          thumb: r.thumb,
          info: null
        });
      }
    } while (++page <= pages);
    fs.mkdirSync('public/details', { recursive: true });

    let failed = 0;
    for (const [n, r] of list.entries()) {
      try {
        const d = await api(`/releases/${r.id}`, { curr_abbr: 'EUR' });
        r.info = {
          rating: d.community?.rating?.average || 0,
          votes: d.community?.rating?.count || 0,
          price: d.lowest_price ?? null,
          have: d.community?.have ?? null
        };
        const detail = {
          ...r.info,
          forSale: d.num_for_sale || 0,
          released: d.released_formatted || d.released,
          images: (d.images || []).map(i => [i.uri, i.uri150]),
          tracks: (d.tracklist || []).map(t => [t.position, t.title, t.duration]),
          ids: (d.identifiers || []).map(i => [i.type, i.value]),
          notes: d.notes,
          url: d.uri
        };
        fs.writeFileSync(`public/details/${r.id}.json`, JSON.stringify(detail));
      } catch (e) { failed++; console.warn(r.id, e.message); }
      if (n % 50 === 0) console.log(`${n + 1} de ${list.length}`);
    }
    // Si falla demasiado, no se publica y sigue en línea la versión anterior
    if (!list.length || failed > list.length / 10) throw new Error(`Fallaron ${failed} ediciones`);
    fs.writeFileSync('public/data.json', JSON.stringify({ updated: Date.now(), releases: list }));
    seo(list);
}

main().catch(e => { console.error(e.message); process.exit(1); });
