const VISTAS = [
    ['tablero', 'Dashboard'],
    ['radar', 'LATAM RADAR'],
    ['detectadas', 'Detectadas'],
    ['seleccionadas', 'Seleccionadas'],
    ['grok', 'GROK RESEARCH'],
    ['material', 'Material'],
    ['editorial', 'Redacción'],
    ['publicadas', 'Publicadas'],
    ['cola', 'Cola'],
    ['errores', 'Errores'],
    ['estadisticas', 'Estadísticas']
];

const nav = document.querySelector('#nav');
const box = document.querySelector('#contenido');
let vista = 'tablero';

async function api(path, options) {
    const opts = options || {};
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (body) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    const response = await fetch(path, { method: opts.method || 'GET', headers, body, credentials: 'same-origin' });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = { error: text }; }
    if (!response.ok) throw new Error((data && data.error) || 'No se pudo completar la acción.');
    return data;
}

function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}

document.querySelector('#entrar').onclick = async () => {
    try {
        await api('/noticiaslat/api/admin/sesion', { method: 'POST', body: { token: document.querySelector('#clave').value } });
        document.querySelector('#login-error').textContent = '';
        showApp();
    } catch (error) {
        document.querySelector('#login-error').textContent = error.message;
    }
};

document.querySelector('#salir').onclick = async () => {
    await api('/noticiaslat/api/admin/sesion', { method: 'DELETE' });
    location.reload();
};

function showApp() {
    document.querySelector('#login').hidden = true;
    document.querySelector('#app').hidden = false;
    document.querySelector('#salir').hidden = false;
    nav.innerHTML = VISTAS.map(([id, label]) => `<button data-id="${id}">${label}</button>`).join('');
    nav.querySelectorAll('button').forEach((button) => {
        button.onclick = () => { vista = button.dataset.id; render(); };
    });
    render();
}

async function render() {
    nav.querySelectorAll('button').forEach((button) => button.classList.toggle('active', button.dataset.id === vista));
    box.innerHTML = '<p class="muted">Cargando…</p>';
    try {
        if (vista === 'tablero') return renderBoard();
        if (vista === 'radar') return renderRadar();
        if (vista === 'errores') return renderErrors();
        if (vista === 'estadisticas') return renderStats();
        return renderList(vista);
    } catch (error) {
        box.innerHTML = `<p class="error">${esc(error.message)}</p>`;
    }
}

async function renderBoard() {
    const data = await api('/noticiaslat/api/admin/tablero');
    const counts = data.counts || {};
    const cards = Object.entries(data.labels || {}).map(([key, label]) => `<div class="stat"><b>${counts[key] || 0}</b><small>${esc(label)}</small></div>`).join('');
    const last = data.lastRadar;
    box.innerHTML = `
        <div class="stats">${cards}</div>
        <article class="card">
            <h2>Último radar</h2>
            ${last ? `<p>${esc(last.mentions)} menciones, ${esc(last.clusters)} acontecimientos, ${esc(last.selected)} seleccionados.</p><p class="muted">${(last.avisos || []).map((item) => esc(item.source + ': ' + item.message)).join('<br>')}</p>` : '<p>Todavía no corrió.</p>'}
            <button id="ciclo">Correr LATAM RADAR</button>
            <p class="muted">Objetivo diario ${esc(data.config.objetivoDiario)}. Mínimo ${esc(data.config.puntajeMinimo)} puntos. R2 ${data.config.r2 ? 'configurado' : 'no configurado'}.</p>
        </article>`;
    document.querySelector('#ciclo').onclick = async () => {
        document.querySelector('#ciclo').disabled = true;
        await api('/noticiaslat/api/admin/radar/ciclo', { method: 'POST', body: {} });
        render();
    };
}

async function renderRadar() {
    const data = await api('/noticiaslat/api/admin/radar');
    box.innerHTML = `<article class="card"><h2>Ciclos</h2>${data.runs.map((run) => `<p><strong>${esc(run.finishedAt || run.startedAt)}</strong> — ${esc(run.mentions)} menciones, ${esc(run.selected)} seleccionadas, ${(run.avisos || []).length} avisos de fuente.</p>`).join('') || '<p>Sin ciclos.</p>'}</article>`;
}

async function renderList(name) {
    const data = await api('/noticiaslat/api/admin/noticias?vista=' + name);
    box.innerHTML = `
        <table>
            <thead><tr><th>Código</th><th>Título</th><th>País</th><th>Puntos</th><th>Estado</th></tr></thead>
            <tbody>
                ${data.noticias.map((item) => `<tr class="clickable" data-id="${esc(item.id)}"><td>${esc(item.code)}</td><td>${esc(item.title)}</td><td>${esc(item.countryName)}</td><td>${esc(item.score)}</td><td>${esc(item.stateLabel)}</td></tr>`).join('') || '<tr><td colspan="5">No hay noticias en esta vista.</td></tr>'}
            </tbody>
        </table>
        <div id="ficha"></div>`;
    box.querySelectorAll('tr.clickable').forEach((row) => {
        row.onclick = () => openNews(row.dataset.id);
    });
}

async function openNews(id) {
    const data = await api('/noticiaslat/api/admin/noticias/' + id);
    const news = data.noticia;
    const breakdown = Object.entries(news.scoreBreakdown || {}).map(([key, value]) => `<li>${esc(key)}: ${esc(value)} <span class="muted">${esc((news.scoreNotes || {})[key] || '')}</span></li>`).join('');
    document.querySelector('#ficha').innerHTML = `
        <article class="card">
            <h2>${esc(news.code)} · ${esc(news.title)}</h2>
            <p>${esc(news.stateLabel)} · ${esc(news.countryName)} · ${esc(news.score)}/100</p>
            <p>${esc(news.veracityNote)}</p>
            <ul>${breakdown}</ul>
            <p>${esc(news.selectionReason)}</p>
            <div class="body">${esc(news.article && news.article.content || '')}</div>
            <h3>Material</h3>
            ${(data.materiales || []).map((item) => `<p><strong>${esc(item.filename || 'enlace')}</strong> · ${esc(item.storage)}<br>${esc(item.description)}</p>`).join('') || '<p class="muted">Sin materiales.</p>'}
            <h3>Fuentes</h3>
            ${(data.fuentes || []).map((item) => `<p><a href="${esc(item.url)}">${esc(item.outlet || item.title)}</a></p>`).join('')}
            <label for="motivo">Motivo, si descartás o reabrís</label>
            <input id="motivo" type="text">
            <div class="row">
                <button data-accion="reintentar_extraccion">Reintentar extracción</button>
                <button data-accion="reintentar_investigacion">Reintentar investigación</button>
                <button data-accion="reprocesar">Reprocesar redacción</button>
                <button data-accion="reanudar">Reanudar</button>
                <button data-accion="aceptar_parcial">Aceptar material parcial</button>
                <button data-accion="enviar_a_grok">Enviar a Grok</button>
                <button class="ghost" data-accion="descartar">Descartar</button>
            </div>
            <p id="accion-msg"></p>
            ${(news.fallos || []).slice(-5).map((item) => `<p class="error">${esc(item.stage)}: ${esc(item.message)}</p>`).join('')}
        </article>`;
    document.querySelector('#ficha').querySelectorAll('button[data-accion]').forEach((button) => {
        button.onclick = async () => {
            const msg = document.querySelector('#accion-msg');
            try {
                const result = await api('/noticiaslat/api/admin/noticias/' + id + '/accion', {
                    method: 'POST',
                    body: { accion: button.dataset.accion, motivo: document.querySelector('#motivo').value }
                });
                msg.textContent = 'Ahora está en ' + result.noticia.stateLabel;
                await openNews(id);
            } catch (error) {
                msg.textContent = error.message;
            }
        };
    });
}

async function renderErrors() {
    const data = await api('/noticiaslat/api/admin/errores');
    box.innerHTML = `<article class="card"><h2>Errores</h2>${data.errores.map((item) => `<p><strong>${esc(item.stage)}</strong> ${esc(item.message)}</p>`).join('') || '<p>No hay errores registrados.</p>'}</article>`;
}

async function renderStats() {
    const data = await api('/noticiaslat/api/admin/estadisticas');
    box.innerHTML = `<article class="card"><h2>Por país</h2><table><tbody>${data.porPais.map((row) => `<tr><td>${esc(row.nombre)}</td><td>${esc(row.noticias)}</td><td>${esc(row.puntajeMedio)}</td></tr>`).join('')}</tbody></table></article>`;
}

api('/noticiaslat/api/admin/tablero').then(() => showApp()).catch(() => {
    document.querySelector('#app').hidden = true;
    document.querySelector('#login').hidden = false;
});
