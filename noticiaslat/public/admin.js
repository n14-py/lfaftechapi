const VISTAS = [
    ['tablero', 'Dashboard'],
    ['radar', 'LATAM RADAR'],
    ['fuentes', 'Fuentes'],
    ['detectadas', 'Detectadas'],
    ['pendientes', 'Pendientes'],
    ['seleccionadas', 'Seleccionadas'],
    ['grok', 'GROK RESEARCH'],
    ['material', 'Material'],
    ['editorial', 'Redacción'],
    ['publicadas', 'Publicadas'],
    ['cola', 'Cola'],
    ['errores', 'Errores'],
    ['estadisticas', 'Estadísticas'],
    ['configuracion', 'Umbrales']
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
        if (vista === 'fuentes') return renderFeeds();
        if (vista === 'configuracion') return renderConfig();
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
    const resumen = data.resumen || {};
    const cards = Object.entries(data.labels || {}).map(([key, label]) => `<button class="stat" data-estado="${esc(key)}"><b>${counts[key] || 0}</b><small>${esc(label)}</small></button>`).join('');
    const last = data.lastRadar;
    const bands = last && last.bands ? last.bands : {};
    const resumenCards = [
        ['Fuentes', resumen.fuentes],
        ['Fuentes activas', resumen.fuentesActivas],
        ['Fuentes con error', resumen.fuentesConError],
        ['Países cubiertos', resumen.paises],
        ['Menciones del ciclo', resumen.menciones],
        ['Acontecimientos agrupados', resumen.agrupados],
        ['Pendientes de selección', resumen.pendientesPuntuacion],
        ['Seleccionados en curso', resumen.seleccionados],
        ['Enviados a Grok', resumen.enviadosGrok],
        ['Con materiales', resumen.materiales],
        ['Redactadas', resumen.redactadas],
        ['Publicadas', resumen.publicadas]
    ].map(([label, value]) => `<div class="stat"><b>${esc(value || 0)}</b><small>${esc(label)}</small></div>`).join('');
    const countries = (last && last.byCountry || []).map((row) => `<tr><td>${esc(row.nombre || row.country || 'Sin país')}</td><td>${esc(row.mentions)}</td><td>${esc(row.clusters)}</td><td>${esc(row.selected)}</td></tr>`).join('');
    const sources = (last && last.bySource || []).map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.country)}</td><td>${esc(row.mentions)}</td><td>${row.error ? `<span class="error">${esc(row.error)}</span>` : 'ok'}</td></tr>`).join('');
    box.innerHTML = `
        <div class="stats">${resumenCards}</div>
        <div class="stats">${cards}</div>
        <article class="card">
            <h2>Último radar</h2>
            ${last ? `<p>${esc(last.mentions)} menciones, ${esc(last.clusters)} acontecimientos agrupados, ${esc(last.selected)} seleccionados para Grok.</p>
            <p>Prioridad automática ${esc(bands.auto || 0)}. En evaluación ${esc(bands.evaluacion || 0)}. Bajo el umbral ${esc(bands.bajo || 0)}.</p>
            <p class="muted">${(last.avisos || []).map((item) => esc((item.source || 'fuente') + ': ' + item.message)).join('<br>')}</p>` : '<p>Todavía no corrió.</p>'}
            <button id="ciclo">Correr LATAM RADAR</button>
            <p class="muted">Objetivo diario ${esc(data.config.objetivoDiario)}, solo si alcanzan el umbral. Selección automática desde ${esc(data.config.puntajeAutomatico)}. Evaluación desde ${esc(data.config.puntajeEvaluacion)}. Muy alta desde ${esc(data.config.puntajeMuyAlto)}. R2 ${data.config.r2 ? 'configurado' : 'no configurado'}.</p>
            ${countries ? `<h3>Por país</h3><table><thead><tr><th>País</th><th>Menciones</th><th>Agrupados</th><th>Seleccionados</th></tr></thead><tbody>${countries}</tbody></table>` : ''}
            ${sources ? `<h3>Por fuente</h3><table><thead><tr><th>Fuente</th><th>País</th><th>Menciones</th><th>Resultado</th></tr></thead><tbody>${sources}</tbody></table>` : ''}
        </article>`;
    box.querySelectorAll('button[data-estado]').forEach((button) => {
        button.onclick = () => { vista = 'estado:' + button.dataset.estado; render(); };
    });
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
    const params = new URLSearchParams();
    if (name.indexOf('estado:') === 0) params.set('estado', name.slice(7));
    else params.set('vista', name);
    const data = await api('/noticiaslat/api/admin/noticias?' + params.toString());
    box.innerHTML = `
        <table>
            <thead><tr><th>Código</th><th>Título</th><th>País</th><th>Puntos</th><th>Banda</th><th>Estado</th></tr></thead>
            <tbody>
                ${data.noticias.map((item) => `<tr class="clickable" data-id="${esc(item.id)}"><td>${esc(item.code)}</td><td>${esc(item.title)}</td><td>${esc(item.countryName)}</td><td>${esc(item.score)}</td><td>${esc(item.priority || item.selectionBand || '')}</td><td>${esc(item.stateLabel)}</td></tr>`).join('') || '<tr><td colspan="6">No hay noticias en esta vista.</td></tr>'}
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
                <button data-accion="seleccionar">Seleccionar para Grok</button>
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

async function renderFeeds() {
    const data = await api('/noticiaslat/api/admin/fuentes');
    const resumen = data.resumen || {};
    box.innerHTML = `
        <article class="card">
            <h2>Fuentes</h2>
            <p>${esc(resumen.fuentes || 0)} configuradas, ${esc(resumen.activas || 0)} activas, ${esc(resumen.conError || 0)} con error, ${esc(resumen.paises || 0)} países.</p>
            <p class="muted">Una fuente caída no frena al resto. Después de fallos seguidos queda en pausa y se puede probar de nuevo.</p>
            <div class="row">
                <input id="f-nombre" type="text" placeholder="Nombre" style="max-width:180px">
                <input id="f-pais" type="text" placeholder="País (ar)" style="max-width:100px">
                <input id="f-url" type="url" placeholder="URL del RSS" style="max-width:320px">
                <select id="f-metodo"><option value="rss">RSS</option><option value="json">JSON</option><option value="unavailable">Sin consulta</option></select>
                <button id="f-crear">Agregar</button>
            </div>
        </article>
        <table>
            <thead><tr><th>Medio</th><th>País</th><th>Método</th><th>Activa</th><th>Última consulta</th><th>Resultado</th><th></th></tr></thead>
            <tbody>
                ${(data.fuentes || []).map((item) => `<tr data-id="${esc(item.id)}">
                    <td><strong>${esc(item.name)}</strong><br><span class="muted">${esc(item.url || item.note || '')}</span></td>
                    <td>${esc(item.countryName)}</td>
                    <td>${esc(item.method)}</td>
                    <td>${item.active ? 'sí' : 'no'}</td>
                    <td>${esc(item.lastQueryAt || '—')}<br><span class="muted">${esc(item.lastCount || 0)} menciones</span></td>
                    <td>${item.lastError ? `<span class="error">${esc(item.lastStatus)} ${esc(item.lastError)}</span>` : esc(item.lastStatus || 'sin consultar')}</td>
                    <td>
                        <button data-probar="${esc(item.id)}">Probar</button>
                        <button class="ghost" data-toggle="${esc(item.id)}" data-active="${item.active ? '1' : '0'}">${item.active ? 'Pausar' : 'Activar'}</button>
                    </td>
                </tr>`).join('')}
            </tbody>
        </table>
        <p id="fuente-msg"></p>`;
    document.querySelector('#f-crear').onclick = async () => {
        const msg = document.querySelector('#fuente-msg');
        try {
            await api('/noticiaslat/api/admin/fuentes', {
                method: 'POST',
                body: {
                    name: document.querySelector('#f-nombre').value,
                    country: document.querySelector('#f-pais').value,
                    url: document.querySelector('#f-url').value,
                    method: document.querySelector('#f-metodo').value
                }
            });
            renderFeeds();
        } catch (error) {
            msg.textContent = error.message;
        }
    };
    box.querySelectorAll('button[data-probar]').forEach((button) => {
        button.onclick = async () => {
            const msg = document.querySelector('#fuente-msg');
            button.disabled = true;
            try {
                const result = await api('/noticiaslat/api/admin/fuentes/' + button.dataset.probar + '/probar', { method: 'POST', body: {} });
                msg.textContent = result.error ? result.error : ('Respondió con ' + result.menciones + ' menciones.');
                renderFeeds();
            } catch (error) {
                msg.textContent = error.message;
                button.disabled = false;
            }
        };
    });
    box.querySelectorAll('button[data-toggle]').forEach((button) => {
        button.onclick = async () => {
            await api('/noticiaslat/api/admin/fuentes/' + button.dataset.toggle, {
                method: 'PATCH',
                body: { active: button.dataset.active !== '1' }
            });
            renderFeeds();
        };
    });
}

async function renderConfig() {
    const data = await api('/noticiaslat/api/admin/configuracion');
    const config = data.config;
    box.innerHTML = `
        <article class="card">
            <h2>Umbrales de selección</h2>
            <p class="muted">No se completa el cupo diario si no hay acontecimientos que lleguen al umbral automático. Entre el umbral de evaluación y el automático quedan a la espera de una decisión en este panel.</p>
            <label for="c-objetivo">Objetivo diario</label>
            <input id="c-objetivo" type="number" value="${esc(config.objetivoDiario)}">
            <label for="c-auto">Selección automática (0 a 100)</label>
            <input id="c-auto" type="number" value="${esc(config.puntajeAutomatico)}">
            <label for="c-revision">Evaluación editorial, sin enviar a Grok</label>
            <input id="c-revision" type="number" value="${esc(config.puntajeEvaluacion)}">
            <label for="c-alta">Prioridad muy alta</label>
            <input id="c-alta" type="number" value="${esc(config.puntajeMuyAlto)}">
            <label for="c-concu">Consultas simultáneas a fuentes</label>
            <input id="c-concu" type="number" value="${esc(config.concurrencia)}">
            <p><button id="c-guardar">Guardar</button></p>
            <p id="c-msg"></p>
        </article>`;
    document.querySelector('#c-guardar').onclick = async () => {
        const msg = document.querySelector('#c-msg');
        try {
            await api('/noticiaslat/api/admin/configuracion', {
                method: 'PUT',
                body: {
                    dailyTarget: Number(document.querySelector('#c-objetivo').value),
                    autoSelectMin: Number(document.querySelector('#c-auto').value),
                    reviewMin: Number(document.querySelector('#c-revision').value),
                    veryHighMin: Number(document.querySelector('#c-alta').value),
                    fetchConcurrency: Number(document.querySelector('#c-concu').value)
                }
            });
            msg.textContent = 'Umbrales guardados.';
        } catch (error) {
            msg.textContent = error.message;
        }
    };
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
