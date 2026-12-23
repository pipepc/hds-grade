const PER_PAGE = 50;
const $ = id => document.getElementById(id);

let releases = [], page = 0, sort = { key: 'price', dir: -1 };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => n == null ? 'Sin stock' : n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });

async function load() {
  try {
    const res = await fetch('data.json');
    if (!res.ok) throw new Error('Los datos aún no están disponibles. Recarga la página en unos minutos.');
    const data = await res.json();
    releases = data.releases;
    $('status').textContent = `${releases.length} ediciones. Actualizado el ${new Date(data.updated).toLocaleString('es-ES')}.`;
    render();
  } catch (e) {
    $('status').textContent = e.message;
  }
}

// Nota ponderada: un 5 con un solo voto no debe ganar a un 4,7 con cien
function score(r, mean) {
  const i = r.info;
  return i?.votes ? (i.votes * i.rating + 5 * mean) / (i.votes + 5) : null;
}

function filtered() {
  const q = $('q').value.toLowerCase(), f = $('format').value;
  const rated = releases.filter(r => r.info?.votes);
  const mean = rated.reduce((s, r) => s + r.info.rating, 0) / (rated.length || 1);
  const value = r => sort.key === 'score' ? score(r, mean)
    : sort.key === 'price' || sort.key === 'have' ? r.info?.[sort.key] ?? null : r[sort.key];
  return releases
    .filter(r => `${r.title} ${r.country} ${r.catno}`.toLowerCase().includes(q) && r.format.includes(f))
    .sort((a, b) => {
      const x = value(a), y = value(b);
      if (x == null || y == null) return (x == null) - (y == null); // vacíos al final
      return sort.dir * (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y);
    });
}

function render() {
  const all = filtered();
  const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
  page = Math.min(page, pages - 1);
  $('rows').innerHTML = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(r => `
    <tr>
      <td>${r.thumb ? `<a href="${esc(r.path)}/"><img class="cover" loading="lazy" src="${esc(r.thumb)}" alt="Portada de ${esc(r.title)}"></a>` : ''}</td>
      <td><a href="${esc(r.path)}/">${esc(r.title)}</a><br><small>${esc(r.catno)}</small></td>
      <td>${r.year ?? '—'}</td><td>${esc(r.format)}</td><td>${esc(r.country)}</td>
      <td>${r.info?.have?.toLocaleString('es-ES') ?? '—'}</td>
      <td>${r.info ? money(r.info.price) : '…'}</td>
    </tr>`).join('');
  $('page').textContent = `Página ${page + 1} de ${pages}`;
  $('prev').disabled = page === 0;
  $('next').disabled = page >= pages - 1;
  document.querySelectorAll('[data-sort]').forEach(b => {
    const on = b.dataset.sort === sort.key;
    b.setAttribute('aria-pressed', on);
    if (b.closest('th')) b.textContent = b.textContent.replace(/ [▲▼]$/, '') + (on ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
  });
}

document.querySelector('main').onclick = e => {
  const key = e.target.dataset.sort;
  if (!key) return;
  sort = { key, dir: sort.key === key ? -sort.dir : ['score', 'have', 'price'].includes(key) ? -1 : 1 };
  page = 0; render();
};
$('q').oninput = $('format').onchange = () => { page = 0; render(); };
$('reset').onclick = () => {
  $('q').value = ''; $('format').value = '';
  sort = { key: 'price', dir: -1 };
  page = 0; render();
};
$('prev').onclick = () => { page--; render(); };
$('next').onclick = () => { page++; render(); };

// La tabla ya viene escrita en el HTML; solo se vuelve a pintar cuando llegan los datos
load();
