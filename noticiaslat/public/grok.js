const login = document.querySelector('#login');
const app = document.querySelector('#app');
const lista = document.querySelector('#lista');
const detalle = document.querySelector('#detalle');

async function api(path, options) {
    const opts = options || {};
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (body && !(body instanceof FormData)) {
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
    return String(value || '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}

document.querySelector('#entrar').onclick = async () => {
    try {
        await api('/noticiaslat/api/grok/sesion', { method: 'POST', body: { token: document.querySelector('#token').value } });
        document.querySelector('#login-error').textContent = '';
        showApp();
    } catch (error) {
        document.querySelector('#login-error').textContent = error.message;
    }
};

document.querySelector('#salir').onclick = async () => {
    await api('/noticiaslat/api/grok/sesion', { method: 'DELETE' });
    app.hidden = true;
    login.hidden = false;
    document.querySelector('#salir').hidden = true;
};

async function showApp() {
    login.hidden = true;
    app.hidden = false;
    document.querySelector('#salir').hidden = false;
    await refresh();
}

async function refresh() {
    const board = await api('/noticiaslat/api/grok/tablero');
    document.querySelector('#n-pendientes').textContent = board.pendientes;
    document.querySelector('#n-curso').textContent = board.enInvestigacion;
    document.querySelector('#n-listas').textContent = board.materialesRecibidos;
    document.querySelector('#n-errores').textContent = board.errores;
    const pending = await api('/noticiaslat/api/grok/noticias?estado=PENDING_GROK');
    const mine = await api('/noticiaslat/api/grok/noticias?estado=GROK_WORKING');
    const rows = pending.noticias.concat(mine.noticias);
    lista.innerHTML = rows.map((item) => `
        <article class="item" data-id="${esc(item.id)}">
            <div class="chip">${esc(item.code)}</div>
            <h3>${esc(item.title)}</h3>
            <div class="muted">${esc(item.countryName)} · ${esc(item.category)} · ${esc(item.score)}/100</div>
            <div>${esc(item.stateLabel)}</div>
        </article>
    `).join('') || '<p class="muted">No hay noticias pendientes.</p>';
    lista.querySelectorAll('.item').forEach((node) => {
        node.onclick = () => openNews(node.dataset.id);
    });
}

async function openNews(id) {
    const data = await api('/noticiaslat/api/grok/noticias/' + id);
    const news = data.noticia;
    const article = news.article || {};
    lista.querySelectorAll('.item').forEach((node) => node.classList.toggle('active', node.dataset.id === String(news.id)));
    detalle.innerHTML = `
        <article class="card">
            <div class="chip">${esc(news.code)} · ${esc(news.stateLabel)}</div>
            <h2>${esc(news.title)}</h2>
            <p>${esc(news.countryName)} · ${esc(news.category)} · Puntuación ${esc(news.score)}/100</p>
            <p>${esc(news.summary)}</p>
            <p class="muted">${esc(news.selectionReason)}</p>
            <div class="row">
                ${news.state === 'PENDING_GROK' ? '<button id="reclamar">Reclamar e investigar</button>' : ''}
                ${news.state === 'GROK_WORKING' ? '<button class="ghost" id="liberar">Liberar</button>' : ''}
            </div>
        </article>
        <article class="card">
            <h2>Artículo original</h2>
            <p><strong>${esc(article.title || news.title)}</strong></p>
            <p class="muted">${esc(article.outlet || '')} · ${esc(article.publishedAt || '')}</p>
            ${article.url ? `<p><a href="${esc(article.url)}" target="_blank" rel="noreferrer">Abrir la fuente</a></p>` : ''}
            ${article.imageUrl ? `<p><img alt="Imagen principal" src="${esc(article.imageUrl)}" style="max-width:100%; border-radius:12px"></p>` : ''}
            <div class="body">${esc(article.content || 'Todavía no hay cuerpo extraído.')}</div>
            ${(news.limitations || []).map((item) => `<p class="error">${esc(item.detail)}</p>`).join('')}
        </article>
        <article class="card">
            <h2>Fuentes</h2>
            ${data.fuentes.map((item) => `<p><a href="${esc(item.url)}" target="_blank" rel="noreferrer">${esc(item.medio || item.titulo)}</a><br><span class="muted">${esc(item.titulo)}</span></p>`).join('') || '<p class="muted">Sin fuentes.</p>'}
        </article>
        <article class="card">
            <h2>Carpeta de materiales</h2>
            <p class="muted">Un solo ZIP con metadata.json, fotos/ y videos/. Cada archivo lleva su descripción en el JSON.</p>
            ${news.state === 'GROK_WORKING' || news.state === 'MATERIAL_UPLOADING' ? `
                <label for="zip">ZIP</label>
                <input id="zip" type="file" accept=".zip,application/zip">
                <p><button id="subir">Enviar carpeta</button></p>
                <p id="subida"></p>
            ` : `<p>${data.materiales.length} material(es) guardados.</p>`}
        </article>
    `;
    const claim = document.querySelector('#reclamar');
    if (claim) claim.onclick = async () => {
        await api('/noticiaslat/api/grok/noticias/' + news.id + '/reclamar', { method: 'POST', body: {} });
        await refresh();
        await openNews(news.id);
    };
    const release = document.querySelector('#liberar');
    if (release) release.onclick = async () => {
        await api('/noticiaslat/api/grok/noticias/' + news.id + '/liberar', { method: 'POST', body: {} });
        await refresh();
        await openNews(news.id);
    };
    const send = document.querySelector('#subir');
    if (send) send.onclick = async () => {
        const file = document.querySelector('#zip').files[0];
        const note = document.querySelector('#subida');
        if (!file) { note.textContent = 'Elegí el ZIP.'; return; }
        const form = new FormData();
        form.append('archivo', file, file.name);
        note.textContent = 'Enviando…';
        try {
            const result = await api('/noticiaslat/api/grok/noticias/' + news.id + '/material', { method: 'POST', body: form });
            note.textContent = `Listo. Estado ${result.estado}. Materiales: ${result.materiales}.`;
            await refresh();
        } catch (error) {
            note.textContent = error.message;
        }
    };
}

showApp().catch(() => {
    app.hidden = true;
    login.hidden = false;
});
