// Genera public/data.json y public/details/ a partir de Discogs
const fs = require('fs');

const TOKEN = process.env.DISCOGS_TOKEN;
if (!TOKEN) throw new Error('Falta DISCOGS_TOKEN');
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

async function main() {
    const list = [];
    let page = 1, pages = 1;
    do {
      const data = await api('/database/search', { type: 'release', artist: 'Héroes Del Silencio', per_page: 100, page });
      pages = data.pagination.pages;
      for (const r of data.results) {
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
          price: d.lowest_price ?? null
        };
        const detail = {
          ...r.info,
          forSale: d.num_for_sale || 0,
          released: d.released_formatted || d.released,
          image: d.images?.[0]?.uri,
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
}

main().catch(e => { console.error(e.message); process.exit(1); });
