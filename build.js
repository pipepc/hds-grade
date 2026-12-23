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

const DETAILS = new Map();
let CSS = ''; // style.css minificado, se incrusta en cada página para no bloquear el renderizado

const slug = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// Quita palabras repetidas y limita la longitud (los packs tienen formatos larguísimos)
const short = (t, max) => {
  const words = [...new Set(slug(t).split('-').filter(Boolean))];
  let out = '';
  for (const w of words) { if ((out + '-' + w).length > max) break; out = out ? `${out}-${w}` : w; }
  return out || slug(t).slice(0, max);
};
const RESERVED = new Set(['mapa-del-sitio', 'details', 'favicon-svg', 'sitemap-xml']);

// Ruta de cada edición: /titulo/formato/edicion/ (la edición se hace única añadiendo el id si hace falta)
function assignPaths(list) {
  const used = new Set();
  for (const r of list) {
    let title = short(r.title, 60) || 'release';
    if (RESERVED.has(title)) title = `disco-${title}`;
    const format = short(r.format, 40) || 'edicion';
    const edition = short([r.country, r.year, r.catno].filter(Boolean).join(' '), 60) || String(r.id);
    let path = `${title}/${format}/${edition}`;
    if (used.has(path)) path += `-${r.id}`;
    used.add(path);
    r.path = path;
  }
}

// Escribe la tabla en el HTML para que los buscadores la lean sin ejecutar JavaScript
function seo(list) {
  CSS = fs.readFileSync('public/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/ ?([{};:,]) ?/g, '$1').trim();
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // Las mismas 50 primeras filas que pinta app.js, para que al cargar no se desplace nada
  const PER_PAGE = 50;
  const sorted = [...list].sort((a, b) => (b.info?.price ?? -1) - (a.info?.price ?? -1));
  const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const money = n => n == null ? 'Sin stock' : n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const rows = sorted.slice(0, PER_PAGE).map(r => `
    <tr>
      <td>${r.thumb ? `<a href="${esc(r.path)}/"><img class="cover" loading="lazy" src="${esc(r.thumb)}" alt="Portada de ${esc(r.title)}"></a>` : ''}</td>
      <td><a href="${esc(r.path)}/">${esc(r.title)}</a><br><small>${esc(r.catno)}</small></td>
      <td>${r.year ?? '—'}</td><td>${esc(r.format)}</td><td>${esc(r.country)}</td>
      <td>${r.info?.have?.toLocaleString('es-ES') ?? '—'}</td>
      <td>${r.info ? money(r.info.price) : '…'}</td>
    </tr>`).join('');
  let html = fs.readFileSync('public/index.html', 'utf8')
    .replace(/<tbody id="rows">[\s\S]*?<\/tbody>/, () => `<tbody id="rows">${rows}</tbody>`)
    .replace(/<p id="status"[^>]*>[^<]*<\/p>/, () => `<p id="status" role="status">${list.length} ediciones.</p>`)
    .replace(/<span id="page">[^<]*<\/span>/, () => `<span id="page">Página 1 de ${pages}</span>`)
    .replace(/<button id="prev"[^>]*>/, '<button id="prev" disabled>')
    .replace(/<button id="next"[^>]*>/, () => `<button id="next"${pages > 1 ? '' : ' disabled'}>`);

  // Analytics (GoatCounter): solo se añade si GOATCOUNTER_CODE está definido
  html = html.replace(/<!-- analytics -->[\s\S]*?<!-- \/analytics -->\s*/, '');
  let analytics = '';
  const gc = (process.env.GOATCOUNTER_CODE || '').trim();
  if (/^[a-z0-9-]+$/i.test(gc)) {
    analytics = `<script data-goatcounter="https://${gc}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>`;
    html = html.replace('</head>', () => `<!-- analytics -->\n  ${analytics}\n<!-- /analytics -->\n</head>`);
  } else if (gc) console.warn('GOATCOUNTER_CODE no es válido (solo letras, números y guiones); se omite.');

  const url = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  if (url !== '/') {
    const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Héroes del Silencio: índice de valoración de sus discos', url, inLanguage: 'es', dateModified: new Date().toISOString(), about: { '@type': 'MusicGroup', name: 'Héroes del Silencio' } };
    html = html.replace('</head>', () => `  <link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${url}og.png">
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>`);
    const now = new Date().toISOString();
    const urls = [url, ...list.map(r => `${url}${r.path}/`)];
    fs.writeFileSync('public/sitemap.txt', urls.join('\n') + '\n');
    // sitemap.xml es un índice; cada archivo hijo (en la misma carpeta) tiene como máximo 50 direcciones
    const PER_FILE = 50;
    const files = [];
    for (let i = 0; i < urls.length; i += PER_FILE) {
      const name = `sitemap-${files.length + 1}.xml`;
      files.push(name);
      fs.writeFileSync(`public/${name}`, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.slice(i, i + PER_FILE).map(u => `  <url><loc>${u}</loc><lastmod>${now}</lastmod></url>`).join('\n')}
</urlset>
`);
    }
    for (const f of fs.readdirSync('public')) if (/^sitemap-\d+\.xml$/.test(f) && !files.includes(f)) fs.unlinkSync(`public/${f}`);
    fs.writeFileSync('public/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files.map(f => `  <sitemap><loc>${url}${f}</loc><lastmod>${now}</lastmod></sitemap>`).join('\n')}
</sitemapindex>
`);
    // Solo lo leen los buscadores si la web está en la raíz de un dominio (dominio propio)
    fs.writeFileSync('public/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${url}sitemap.xml\n`);
  }
  html = html.replace(/<link rel="stylesheet" href="style\.css">|<style id="inline-css">[\s\S]*?<\/style>/, () => `<style id="inline-css">${CSS}</style>`);
  fs.writeFileSync('public/index.html', html);
  releasePages(list, url === '/' ? '' : url, analytics, esc);
  sitemapPage(list, url === '/' ? '' : url, analytics, esc);
}

// Mapa del sitio en HTML: título y dirección de cada edición
function sitemapPage(list, siteUrl, analytics, esc) {
  const items = [...list].sort((a, b) => a.title.localeCompare(b.title, 'es') || (a.year || 0) - (b.year || 0)).map(r => {
    const full = `${siteUrl}${r.path}/`;
    return `<li><a href="../${esc(r.path)}/">Héroes del Silencio - ${esc(r.title)}</a> <small>(${esc([r.year, r.format, r.country].filter(Boolean).join(', '))}) ${siteUrl ? esc(full) : ''}</small></li>`;
  }).join('\n');
  const title = 'Mapa del sitio: todas las ediciones de Héroes del Silencio';
  fs.mkdirSync('public/mapa-del-sitio', { recursive: true });
  fs.writeFileSync('public/mapa-del-sitio/index.html', `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="Listado de todas las ediciones de Héroes del Silencio con su título y dirección.">
  ${siteUrl ? `<link rel="canonical" href="${siteUrl}mapa-del-sitio/">` : ''}
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <style>${CSS}</style>
  ${analytics}
</head>
<body>
  <header><p><a href="../">← Índice de valoración de Héroes del Silencio</a></p><h1>${title}</h1></header>
  <main><ul>
${items}
  </ul></main>
</body>
</html>
`);
}

// Una página estática por edición, para que los buscadores puedan indexarla
function releasePages(list, siteUrl, analytics, esc) {
  for (const r of list) {
    const d = DETAILS.get(r.id);
    if (!d) continue;
    const price = d.price != null ? d.price.toFixed(2).replace('.', ',') + ' €' : null;
    const formats = [...new Set(r.format.split(', ').filter(Boolean))].slice(0, 4).join(' ');
    const title = `Héroes del Silencio - ${r.title} (${[r.year, formats, r.country].filter(Boolean).join(', ')})`;
    const desc = `Toda la información acerca de ${r.title} de Héroes del Silencio`;
    const link = siteUrl ? `${siteUrl}${r.path}/` : '';
    const up = '../'.repeat(r.path.split('/').length);
    const kinds = { Vinyl: 'VinylFormat', CD: 'CDFormat', Cassette: 'CassetteFormat', DVD: 'DVDFormat', File: 'DigitalFormat' };
    const kind = r.format.split(', ').map(f => kinds[f]).find(Boolean);
    const iso = t => { const m = String(t || '').match(/^(?:(\d+):)?(\d+):(\d+)$/); return m ? `PT${m[1] ? m[1] + 'H' : ''}${+m[2]}M${+m[3]}S` : undefined; };
    const artist = { '@type': 'MusicGroup', name: 'Héroes del Silencio' };
    const ld = {
      '@context': 'https://schema.org', '@type': 'MusicRelease',
      name: r.title,
      ...(link && { url: link }),
      ...(r.year && { datePublished: String(r.year) }),
      ...(r.catno && { catalogNumber: r.catno }),
      ...(kind && { musicReleaseFormat: `https://schema.org/${kind}` }),
      byArtist: artist,
      releaseOf: { '@type': 'MusicAlbum', name: r.title, byArtist: artist },
      ...(d.tracks.length && { numTracks: d.tracks.length, track: d.tracks.map(([pos, t, dur]) => ({ '@type': 'MusicRecording', name: t, ...(iso(dur) && { duration: iso(dur) }) })) }),
      ...(d.votes && { aggregateRating: { '@type': 'AggregateRating', ratingValue: d.rating, ratingCount: d.votes, bestRating: 5, worstRating: 1 } }),
      ...(d.price != null && { offers: { '@type': 'AggregateOffer', lowPrice: d.price, priceCurrency: 'EUR', offerCount: d.forSale, availability: 'https://schema.org/InStock' } })
    };
    const tracks = d.tracks.length ? `<h2>Canciones</h2><ol>${d.tracks.map(([pos, t, dur]) => `<li>${esc(pos)} ${esc(t)} <small>${esc(dur)}</small></li>`).join('')}</ol>` : '';
    const ids = d.ids.length ? `<h2>Identificadores</h2><ul>${d.ids.map(([t, v]) => `<li>${esc(t)}: ${esc(v)}</li>`).join('')}</ul>` : '';
    const imgs = d.images || [];
    const img = imgs.length ? `<img id="photo" src="${esc(imgs[0][0])}" alt="Imagen de ${esc(r.title)}" width="320" style="max-width:100%">`
      + (imgs.length > 1 ? `<div class="thumbs">${imgs.map(([full, small], i) => `<button data-full="${esc(full)}" aria-label="Ver imagen ${i + 1}"><img src="${esc(small || full)}" alt="" loading="lazy"></button>`).join('')}</div>
    <script>document.querySelector('.thumbs').onclick=e=>{const b=e.target.closest('[data-full]');if(b)document.getElementById('photo').src=b.dataset.full}</script>` : '') : '';
    const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta name="robots" content="index, follow">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="es_ES">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  ${link ? `<link rel="canonical" href="${link}">\n  <meta property="og:url" content="${link}">\n  <meta property="og:image" content="${siteUrl}og.png">` : ''}
  <link rel="icon" href="${up}favicon.svg" type="image/svg+xml">
  <style>${CSS}</style>
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
  ${analytics}
</head>
<body>
  <header>
    <p><a href="${up}">← Índice de valoración de Héroes del Silencio</a></p>
    <h1>${esc(title)}</h1>
    ${r.catno ? `<p>Catálogo: ${esc(r.catno)}</p>` : ''}
  </header>
  <main>
    ${img}
    <p>${d.votes ? `★ ${d.rating.toFixed(2).replace('.', ',')} de 5 (${d.votes} votos). ` : 'Sin votos. '}${d.have != null ? `${d.have.toLocaleString('es-ES')} usuarios de Discogs la tienen. ` : ''}${price ? `${d.forSale} a la venta desde ${price}.` : 'Ninguna copia a la venta.'}</p>
    <p><a href="${esc(d.url)}" target="_blank" rel="noopener">Ver en Discogs</a></p>
    ${tracks}${ids}${d.notes ? `<h2>Notas</h2><p class="notes">${esc(d.notes)}</p>` : ''}
  </main>
  <footer><small>Esta aplicación usa la API de Discogs, pero no está afiliada, patrocinada ni respaldada por Discogs. Datos de <a href="https://www.discogs.com">Discogs</a>.</small></footer>
</body>
</html>`;
    fs.mkdirSync(`public/${r.path}`, { recursive: true });
    fs.writeFileSync(`public/${r.path}/index.html`, html);
  }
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
    assignPaths(list);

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
        DETAILS.set(r.id, detail);
      } catch (e) { failed++; console.warn(r.id, e.message); }
      if (n % 50 === 0) console.log(`${n + 1} de ${list.length}`);
    }
    // Si falla demasiado, no se publica y sigue en línea la versión anterior
    if (!list.length || failed > list.length / 10) throw new Error(`Fallaron ${failed} ediciones`);
    fs.writeFileSync('public/data.json', JSON.stringify({ updated: Date.now(), releases: list }));
    seo(list);
}

main().catch(e => { console.error(e.message); process.exit(1); });
