const PER_PAGE = 50;
const $ = id => document.getElementById(id);

let releases = [], page = 0, sort = { key: 'price', dir: -1 };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => n == null ? 'Sin stock' : n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Los datos aún no están disponibles. Recarga la página en unos minutos.');
  return res.json();
}

async function load() {
  try {
    const data = await getJSON('data.json');
    releases = data.releases;
    $('status').textContent = `${releases.length} ediciones. Actualizado el ${new Date(data.updated).toLocaleString('es-ES')}.`;
    render();
    openFromHash();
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
const visible = () => filtered().slice(page * PER_PAGE, (page + 1) * PER_PAGE);

function render() {
  const all = filtered();
  const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
  page = Math.min(page, pages - 1);
  const focused = document.activeElement?.dataset.id;
  $('rows').innerHTML = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(r => `
    <tr>
      <td>${r.thumb ? `<img class="cover" loading="lazy" src="${esc(r.thumb)}" alt="Portada de ${esc(r.title)}">` : ''}</td>
      <td><button data-id="${r.id}">${esc(r.title)}</button><br><small>${esc(r.catno)}</small></td>
      <td>${r.year ?? '—'}</td><td>${esc(r.format)}</td><td>${esc(r.country)}</td>
      <td>${r.info?.have?.toLocaleString('es-ES') ?? '—'}</td>
      <td>${r.info ? money(r.info.price) : '…'}</td>
    </tr>`).join('');
  if (focused) $('rows').querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
  $('page').textContent = `Página ${page + 1} de ${pages}`;
  $('prev').disabled = page === 0;
  $('next').disabled = page >= pages - 1;
  document.querySelectorAll('[data-sort]').forEach(b => {
    const on = b.dataset.sort === sort.key;
    b.setAttribute('aria-pressed', on);
    if (b.closest('th')) b.textContent = b.textContent.replace(/ [▲▼]$/, '') + (on ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
  });
}

function gallery(d, title) {
  const images = d.images || [];
  if (!images.length) return '';
  const main = `<img id="photo" src="${esc(images[0][0])}" alt="Imagen de ${esc(title)}">`;
  if (images.length === 1) return main;
  return main + `<div class="thumbs">${images.map(([full, small], i) =>
    `<button data-full="${esc(full)}" aria-label="Ver imagen ${i + 1}" aria-pressed="${!i}"><img src="${esc(small || full)}" alt="" loading="lazy"></button>`).join('')}</div>`;
}

let selected;
async function showDetail(id) {
  selected = id;
  const r = releases.find(x => x.id === id);
  if (location.hash !== `#release-${id}`) location.hash = `release-${id}`;
  // Evento de analítica; si GoatCounter no está cargado o está bloqueado, no pasa nada
  try { window.goatcounter?.count({ path: `release-${id}`, title: r.title, event: true }); } catch {}
  $('detail').hidden = false;
  $('detail').scrollTop = 0;
  document.body.classList.add('open');
  $('content').innerHTML = `<h2>${esc(r.title)}</h2><p>Cargando detalle…</p>`;
  try {
    const d = await getJSON(`details/${id}.json`);
    if (selected !== id) return;
    $('content').innerHTML = `
      <h2>${esc(r.title)}</h2>
      ${gallery(d, r.title)}
      <p>${esc(r.format)}<br>${esc(r.country)}, ${esc(d.released || r.year || 'fecha desconocida')}<br>Catálogo: ${esc(r.catno)}</p>
      <p>${d.votes ? `★ ${d.rating.toFixed(2)} con ${d.votes} votos` : 'Sin votos'}<br>
      ${d.forSale ? `${d.forSale} a la venta desde ${money(d.price)}` : 'Ninguna copia a la venta'}</p>
      <p><a href="${esc(d.url)}" target="_blank" rel="noopener">Ver en Discogs</a> · <a href="${r.path}/">Página de esta edición</a></p>
      <h3>Canciones</h3>
      <ul>${d.tracks.map(([pos, t, dur]) => `<li>${esc(pos)} ${esc(t)} <small>${esc(dur)}</small></li>`).join('')}</ul>
      ${d.ids.length ? `<h3>Identificadores</h3><ul>${d.ids.map(([t, v]) => `<li>${esc(t)}: ${esc(v)}</li>`).join('')}</ul>` : ''}
      ${d.notes ? `<h3>Notas</h3><p class="notes">${esc(d.notes)}</p>` : ''}`;
  } catch (e) {
    if (selected === id) $('content').innerHTML = `<p>${esc(e.message)}</p>`;
  }
}

$('rows').onclick = e => { const b = e.target.closest('[data-id]'); if (b) showDetail(Number(b.dataset.id)); };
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
const close = fromNav => {
  $('detail').hidden = true; selected = null; document.body.classList.remove('open');
  if (fromNav !== true && location.hash) history.replaceState(null, '', location.pathname + location.search);
};
// Enlaces directos: #release-1234567 abre el detalle, y «atrás» lo cierra
function openFromHash() {
  const id = Number(location.hash.match(/^#release-(\d+)$/)?.[1]);
  if (id && id !== selected && releases.some(r => r.id === id)) showDetail(id);
  else if (!id && selected) close(true);
}
window.onhashchange = openFromHash;
$('close').onclick = () => close();
$('content').onclick = e => {
  const b = e.target.closest('[data-full]');
  if (!b) return;
  $('photo').src = b.dataset.full;
  $('content').querySelectorAll('[data-full]').forEach(x => x.setAttribute('aria-pressed', x === b));
};
document.onkeydown = e => { if (e.key === 'Escape') close(); };

render();
load();
