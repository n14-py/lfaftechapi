const API = '/working/api';
const state = { actor: null, catalogo: null, editor: null, generation: 0 };

const EDITORIAL = new Set(['borrador', 'pendiente_revision', 'aprobada', 'lista_produccion', 'rechazada', 'cancelado']);
const TABS = [
    ['enviar', 'Enviar'],
    ['informacion', 'Información'],
    ['texto', 'Texto recopilado'],
    ['fuentes', 'Fuentes'],
    ['imagenes', 'Imágenes'],
    ['videos', 'Videos'],
    ['audios', 'Audios'],
    ['produccion', 'Producción'],
    ['estadisticas', 'Estadísticas'],
    ['historial', 'Historial']
];

function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

function num(value) {
    if (value == null || Number.isNaN(Number(value))) return '—';
    return new Intl.NumberFormat('es-PY').format(value);
}

function money(value) {
    if (value == null || Number.isNaN(Number(value))) return '—';
    return new Intl.NumberFormat('es-PY', { style: 'currency', currency: 'USD' }).format(value);
}

function when(value) {
    if (!value) return 'Sin registro';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Sin registro';
    return date.toLocaleString('es-PY', { dateStyle: 'medium', timeStyle: 'short' });
}

function dayValue(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
}

function nombre(list, id) {
    const item = ((state.catalogo && state.catalogo[list]) || []).find((entry) => entry.id === id);
    return item ? item.nombre : (id || '—');
}

function tone(estado) {
    if (['publicado', 'aprobada', 'lista_produccion', 'video_generado'].includes(estado)) return 'ok';
    if (['error_generacion', 'rechazada', 'cancelado'].includes(estado)) return 'bad';
    if (['procesando', 'en_cola', 'enviada'].includes(estado)) return 'live';
    if (estado === 'pendiente_revision') return 'warn';
    return '';
}

function pill(estado) {
    return `<span class="pill ${tone(estado)}">${esc(nombre('estados', estado))}</span>`;
}

function toast(message, kind) {
    const host = document.getElementById('toasts');
    while (host.children.length >= 3) host.firstElementChild.remove();
    const node = document.createElement('div');
    node.className = `toast ${kind || ''}`;
    node.textContent = message;
    host.appendChild(node);
    setTimeout(() => node.remove(), 4600);
}

async function api(path, options) {
    const opts = options || {};
    const headers = Object.assign({ 'x-working-request': '1' }, opts.headers || {});
    let body = opts.body;
    if (body && !(body instanceof FormData) && typeof body !== 'string') {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    const response = await fetch(API + path, {
        method: opts.method || 'GET',
        headers,
        body,
        credentials: 'same-origin'
    });
    if (response.status === 204) return { ok: true, status: 204, data: null };
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = { error: text || 'Respuesta ilegible' }; }
    return { ok: response.ok, status: response.status, data };
}

function parseHash() {
    const raw = (location.hash || '#/').replace(/^#/, '') || '/';
    const [path, query] = raw.split('?');
    return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(query || '') };
}

function go(path) {
    const next = path.startsWith('#') ? path : `#${path}`;
    if ((location.hash || '#/') === next) {
        if (state.actor) route();
        return;
    }
    location.hash = next;
}

async function boot() {
    const session = await api('/sesion');
    if (!session.ok || !session.data || !session.data.autenticado) return renderLogin();
    state.actor = session.data;
    const catalogo = await api('/catalogo');
    state.catalogo = catalogo.data || {};
    renderShell();
    await route();
    refreshBell();
    setInterval(refreshBell, 60000);
}

function renderLogin() {
    document.getElementById('app').innerHTML = `
        <section class="login">
            <div class="login-copy">
                <p class="kicker">Noticias LAT</p>
                <h1>Sala de redacción</h1>
                <hr class="rule">
                <p class="lede">El expediente queda guardado aparte. La redacción, las fuentes y el material no se mezclan con la cola automática de noticias.</p>
            </div>
            <form class="login-form" id="login-form">
                <p class="kicker">Working</p>
                <h2>Entrar</h2>
                <label class="field"><span>Correo, si ya tenés usuario</span><input name="email" type="email" autocomplete="username" placeholder="Vacío para el administrador"></label>
                <label class="field"><span>Clave</span><input name="password" type="password" autocomplete="current-password" required></label>
                <p class="note" id="login-error"></p>
                <button class="btn-primary" type="submit">Entrar al panel</button>
            </form>
        </section>`;
    document.getElementById('login-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = new FormData(event.target);
        const result = await api('/sesion', {
            method: 'POST',
            body: { email: form.get('email'), password: form.get('password') }
        });
        if (!result.ok) {
            document.getElementById('login-error').textContent = (result.data && result.data.error) || 'No se pudo entrar.';
            return;
        }
        await boot();
    });
}

function navLink(href, label, adminOnly) {
    if (adminOnly && state.actor.rol !== 'admin') return '';
    return `<a href="${href}">${label}</a>`;
}

function renderShell() {
    document.getElementById('app').innerHTML = `
        <div class="shell">
            <aside class="sidebar" id="sidebar">
                <div class="brand"><div class="brand-mark">NL</div><div><small>Noticias LAT</small><strong>Working</strong></div></div>
                <div class="nav-label">Operación</div>
                <nav class="nav">
                    ${navLink('#/', 'Tablero', true)}
                    ${navLink('#/investigaciones', 'Investigaciones')}
                    ${navLink('#/investigaciones/nueva', 'Nueva investigación')}
                    ${navLink('#/cola', 'Cola de producción')}
                    ${navLink('#/calendario', 'Calendario')}
                </nav>
                <div class="nav-label">Material</div>
                <nav class="nav">
                    ${navLink('#/biblioteca', 'Biblioteca')}
                    ${navLink('#/rentabilidad', 'Rentabilidad', true)}
                </nav>
                <div class="nav-label">Control</div>
                <nav class="nav">
                    ${navLink('#/errores', 'Errores', true)}
                    ${navLink('#/duplicados', 'Duplicados', true)}
                    ${navLink('#/actividad', 'Actividad', true)}
                    ${navLink('#/notificaciones', 'Notificaciones')}
                    ${navLink('#/ajustes', 'Respaldo y permisos', true)}
                </nav>
            </aside>
            <div class="main">
                <header class="topbar">
                    <button class="icon-btn menu" id="nav-toggle" type="button" aria-label="Abrir menú">Menú</button>
                    <form class="search" id="search-form"><input name="q" placeholder="Buscar en expedientes, fuentes y archivos" aria-label="Buscador"></form>
                    <a class="icon-btn bell" id="bell" href="#/notificaciones">Avisos <i id="bell-count"></i></a>
                    <span class="who">${esc(state.actor.nombre)}</span>
                    <button class="btn-quiet" id="logout" type="button">Salir</button>
                </header>
                <div class="view" id="view"></div>
            </div>
        </div>`;
    document.getElementById('nav-toggle').onclick = () => document.getElementById('sidebar').classList.toggle('open');
    document.querySelectorAll('.nav a').forEach((link) => link.addEventListener('click', () => {
        document.getElementById('sidebar').classList.remove('open');
    }));
    document.getElementById('search-form').addEventListener('submit', (event) => {
        event.preventDefault();
        go(`/buscar?q=${encodeURIComponent(new FormData(event.target).get('q') || '')}`);
    });
    document.getElementById('logout').onclick = async () => {
        await api('/sesion', { method: 'DELETE' });
        state.actor = null;
        state.editor = null;
        renderLogin();
    };
}

function markNav() {
    const current = location.hash || '#/';
    const links = [...document.querySelectorAll('.nav a')];
    const matches = links.filter((link) => {
        const href = link.getAttribute('href');
        if (href === '#/') return current === '#/' || current === '#';
        return current === href || current.startsWith(`${href}/`) || current.startsWith(`${href}?`);
    }).sort((a, b) => b.getAttribute('href').length - a.getAttribute('href').length);
    links.forEach((link) => link.classList.toggle('active', matches[0] === link));
}

async function route() {
    if (!state.actor) return;
    state.generation += 1;
    const generation = state.generation;
    if (state.editor) await persist(false);
    state.editor = null;
    const { parts, query } = parseHash();
    markNav();
    const view = document.getElementById('view');
    if (!view) return;
    if (!parts.length) {
        if (state.actor.rol !== 'admin') return viewList(new URLSearchParams(), generation);
        return viewDashboard(generation);
    }
    if (parts[0] === 'investigaciones' && parts[1] === 'nueva') return openEditor(null, parts[2] || 'enviar');
    if (parts[0] === 'investigaciones' && parts[1]) return openEditor(parts[1], parts[2] || 'enviar');
    if (parts[0] === 'investigaciones') return viewList(query, generation);
    if (parts[0] === 'biblioteca') return viewLibrary(query, generation);
    if (parts[0] === 'calendario') return viewCalendar(query, generation);
    if (parts[0] === 'cola') return viewQueue(generation);
    if (parts[0] === 'errores') return viewErrors(generation);
    if (parts[0] === 'actividad') return viewActivity(generation);
    if (parts[0] === 'notificaciones') return viewNotifications(generation);
    if (parts[0] === 'rentabilidad') return viewProfit(query, generation);
    if (parts[0] === 'duplicados') return viewDuplicates(generation);
    if (parts[0] === 'ajustes') return viewSettings(generation);
    if (parts[0] === 'buscar') return viewSearch(query, generation);
    view.innerHTML = '<p class="empty">Esa sección no existe.</p>';
}

function alive(generation) { return generation === state.generation; }

async function viewDashboard(generation) {
    const view = document.getElementById('view');
    view.innerHTML = '<p class="muted">Cargando el tablero…</p>';
    const res = await api('/tablero');
    if (!alive(generation)) return;
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    const t = res.data.totales;
    const cards = [
        ['Investigaciones', t.investigaciones, 'Sin archivadas'],
        ['Pendientes', t.pendientes, 'Pendientes de revisión'],
        ['En proceso', t.enProceso, 'Enviadas, en cola o procesando'],
        ['Aprobadas', t.aprobadas, 'Aprobadas o listas'],
        ['Rechazadas', t.rechazadas, ''],
        ['Enviadas a producción', t.enviadas, 'Expedientes enviados al menos una vez'],
        ['Videos generados', t.videosGenerados, ''],
        ['Videos publicados', t.videosPublicados, ''],
        ['Videos con error', t.videosFallidos, ''],
        ['Visualizaciones', num(t.visualizaciones), 'Solo videos relacionados'],
        ['Ingresos estimados', money(t.ingresosEstimados), 'No incluye un canal entero'],
        ['Últimos 7 días', money(t.ingresos7), res.data.coberturaIngresos === 'sin_datos' ? 'Sin serie diaria' : 'Estimado'],
        ['Últimos 28 días', money(t.ingresos28), res.data.coberturaIngresos === 'sin_datos' ? 'Sin serie diaria' : `${res.data.diasConDatos || 0} días con datos`],
        ['Promedio por video', money(t.ingresoPromedioPorVideo), 'Solo videos con ingreso informado']
    ];
    const act = res.data.actividad;
    view.innerHTML = `
        <p class="kicker">Centro de operaciones</p>
        <h1>Hoy en la mesa</h1>
        <hr class="rule">
        <section class="stats">${cards.map(([label, value, note]) => `<article class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><em>${esc(note)}</em></article>`).join('')}</section>
        <div class="split">
            <div>
                <section class="panel"><h2>Visualizaciones</h2>${chart(res.data.serie, 'visualizaciones')}</section>
                <section class="panel" style="margin-top:18px"><h2>Ingresos estimados</h2>${chart(res.data.serie, 'ingresosEstimados')}</section>
                <section class="panel" style="margin-top:18px"><h2>Por país</h2>${bars(res.data.porPais)}</section>
                <section class="panel" style="margin-top:18px"><h2>Por categoría</h2>${bars(res.data.porCategoria)}</section>
                <section class="panel" style="margin-top:18px"><h2>Por canal</h2>${bars(res.data.porCanal, 'nombre')}</section>
            </div>
            <aside class="panel">
                <h2>Actividad reciente</h2>
                <div class="activity">
                    ${activityItem('Última investigación', act.ultimaInvestigacion)}
                    ${activityItem('Último envío a producción', act.ultimaEnviada)}
                    ${activityItem('Último video generado', act.ultimoVideoGenerado)}
                    ${activityItem('Último video publicado', act.ultimoPublicado)}
                    ${activityItem('Último error', act.ultimoError)}
                </div>
            </aside>
        </div>`;
}

function activityItem(label, item) {
    if (!item) return `<article><small>${esc(label)}</small><p class="muted">Sin registro.</p></article>`;
    const href = item.id ? `#/investigaciones/${item.id}` : '#/errores';
    return `<article><small>${esc(label)}</small><a href="${href}">${esc(item.codigo || '')} ${esc(item.titulo || '')}</a><small>${esc(when(item.fecha))}${item.detalle ? ` · ${esc(item.detalle)}` : ''}</small></article>`;
}

function chart(series, key) {
    const rows = (series || []).filter((item) => item[key] != null);
    if (!rows.length) return '<p class="empty">Todavía no hay una serie diaria. Aparece cuando se sincroniza un video de YouTube.</p>';
    const values = rows.map((item) => Number(item[key]) || 0);
    const max = Math.max(...values, 0.0001);
    const width = 640;
    const height = 180;
    const pad = 18;
    const step = rows.length > 1 ? (width - pad * 2) / (rows.length - 1) : 0;
    const points = rows.map((item, index) => {
        const x = pad + index * step;
        const y = height - pad - ((Number(item[key]) || 0) / max) * (height - pad * 2);
        return `${x},${y}`;
    }).join(' ');
    return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img"><polyline fill="none" stroke="#c6a36a" stroke-width="2" points="${points}"></polyline><text x="${pad}" y="14">${esc(rows[0].fecha)}</text><text x="${width - 90}" y="14">${esc(rows[rows.length - 1].fecha)}</text></svg>`;
}

function bars(rows, labelKey) {
    const list = rows || [];
    if (!list.length) return '<p class="empty">Sin datos atribuibles.</p>';
    const max = Math.max(...list.map((item) => item.ingresosEstimados || item.visualizaciones || item.investigaciones || 0), 1);
    return `<div class="bars">${list.slice(0, 12).map((item) => {
        const amount = item.ingresosEstimados || item.visualizaciones || item.investigaciones || 0;
        const width = Math.round((amount / max) * 100);
        const label = item[labelKey || 'nombre'] || item.nombre;
        return `<div class="bar-row"><span>${esc(label)}</span><div class="bar-track"><span style="width:${width}%"></span></div><strong>${item.ingresosEstimados != null ? esc(money(item.ingresosEstimados)) : esc(num(item.visualizaciones != null ? item.visualizaciones : item.investigaciones))}</strong></div>`;
    }).join('')}</div>`;
}

async function viewList(query, generation) {
    const view = document.getElementById('view');
    const params = new URLSearchParams(query);
    const res = await api(`/investigaciones?${params.toString()}`);
    if (!alive(generation)) return;
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    const options = (list, selected) => [`<option value="">Todos</option>`].concat(list.map((item) => `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.nombre)}</option>`)).join('');
    view.innerHTML = `
        <div class="page-head"><div><p class="kicker">Expedientes</p><h1>Investigaciones</h1></div><a class="btn-primary" href="#/investigaciones/nueva">Nueva investigación</a></div>
        <form class="filters" id="filters">
            <input name="q" value="${esc(query.get('q') || '')}" placeholder="Título, código o texto">
            <select name="pais">${options(state.catalogo.paises, query.get('pais'))}</select>
            <select name="categoria">${options(state.catalogo.categorias, query.get('categoria'))}</select>
            <select name="estado">${options(state.catalogo.estados, query.get('estado'))}</select>
            <select name="orden">
                <option value="recientes" ${query.get('orden') === 'recientes' ? 'selected' : ''}>Más recientes</option>
                <option value="prioridad" ${query.get('orden') === 'prioridad' ? 'selected' : ''}>Prioridad</option>
                <option value="acontecimiento" ${query.get('orden') === 'acontecimiento' ? 'selected' : ''}>Fecha del hecho</option>
                <option value="antiguas" ${query.get('orden') === 'antiguas' ? 'selected' : ''}>Más antiguas</option>
            </select>
            <input type="date" name="desde" value="${esc(query.get('desde') || '')}">
            <input type="date" name="hasta" value="${esc(query.get('hasta') || '')}">
            <label class="note"><input type="checkbox" name="archivadas" ${query.get('archivadas') === '1' ? 'checked' : ''}> Archivadas</label>
            <button class="btn" type="submit">Filtrar</button>
        </form>
        <div class="table-wrap"><table>
            <thead><tr><th>Código</th><th>Título</th><th>País</th><th>Categoría</th><th>Estado</th><th>Prioridad</th><th></th></tr></thead>
            <tbody>${res.data.items.length ? res.data.items.map((item) => `<tr>
                <td class="codigo">${esc(item.codigo)}</td>
                <td><a href="#/investigaciones/${item._id}">${esc(item.titulo)}</a>${item.alertasDuplicado && item.alertasDuplicado.length ? '<div class="faint">Posible duplicado</div>' : ''}</td>
                <td>${esc(nombre('paises', item.pais))}</td>
                <td>${esc(nombre('categorias', item.categoria))}</td>
                <td>${pill(item.estado)}</td>
                <td>${esc(nombre('prioridades', item.prioridad))}</td>
                <td><button class="btn-quiet" type="button" data-vista="${item._id}">Vista rápida</button></td>
            </tr>`).join('') : '<tr><td colspan="7">No hay investigaciones con esos filtros.</td></tr>'}</tbody>
        </table></div>
        <p class="note">${res.data.total} en total · página ${res.data.pagina} de ${res.data.paginas}</p>
        <div id="quick"></div>`;
    document.getElementById('filters').addEventListener('submit', (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        const next = new URLSearchParams();
        for (const [key, value] of data.entries()) {
            if (key === 'archivadas') next.set('archivadas', '1');
            else if (value) next.set(key, value);
        }
        go(`/investigaciones?${next.toString()}`);
    });
    view.querySelectorAll('[data-vista]').forEach((button) => button.addEventListener('click', async () => {
        const result = await api(`/investigaciones/${button.dataset.vista}/vista`);
        const box = document.getElementById('quick');
        if (!result.ok) { box.innerHTML = `<p class="empty">${esc(result.data.error)}</p>`; return; }
        const item = result.data;
        box.innerHTML = `<section class="panel"><p class="codigo">${esc(item.codigo)}</p><h2>${esc(item.titulo)}</h2><p>${pill(item.estado)} ${esc(nombre('paises', item.pais))} · ${esc(nombre('categorias', item.categoria))}</p><p>${esc(item.extracto || 'Sin texto todavía.')}</p><p class="note">${item.fuentes} fuentes · ${item.archivos} archivos</p><a class="btn" href="#/investigaciones/${item.id}">Abrir expediente</a></section>`;
    }));
}

async function openEditor(id, tab) {
    const view = document.getElementById('view');
    view.innerHTML = `
        <div class="editor" id="editor">
            <header class="editor-head">
                <div><p class="kicker" id="editor-code">Expediente</p><h1 id="editor-title">Investigación</h1></div>
            </header>
            <div id="dup"></div>
            <div class="tabs" id="tabs"></div>
            <div class="sheet" id="panel"></div>
        </div>
        <div class="savebar" id="savebar"></div>`;
    state.editor = { dossier: emptyDossier(), tab: TABS.some(([key]) => key === tab) ? tab : 'enviar', timer: null, dirty: false };
    const editor = document.getElementById('editor');
    editor.addEventListener('input', (event) => {
        if (event.target.matches('[data-field]')) scheduleSave();
    });
    editor.addEventListener('dragover', (event) => { event.preventDefault(); editor.classList.add('dropping'); });
    editor.addEventListener('dragleave', () => editor.classList.remove('dropping'));
    editor.addEventListener('drop', async (event) => {
        event.preventDefault();
        editor.classList.remove('dropping');
        const files = [...(event.dataTransfer.files || [])];
        if (files.length) await uploadFiles(files);
    });
    if (id) {
        const res = await api(`/investigaciones/${id}`);
        if (!state.editor) return;
        if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; state.editor = null; return; }
        state.editor.dossier = res.data;
    }
    paintEditor();
}

function emptyDossier() {
    return {
        investigacion: { titulo: '', pais: '', ciudad: '', categoria: '', prioridad: 'normal', estado: 'borrador', etiquetas: [], observaciones: '', textoRecopilado: '', notas: [], alertasDuplicado: [] },
        fuentes: [], archivos: [], fragmentos: [], ia: null, produccion: null, youtube: []
    };
}

function paintEditor() {
    if (!state.editor) return;
    const inv = state.editor.dossier.investigacion;
    document.getElementById('editor-code').textContent = inv.codigo || 'Se asigna al guardar';
    document.getElementById('editor-title').textContent = inv.titulo || 'Nueva investigación';
    const alerts = inv.alertasDuplicado || [];
    document.getElementById('dup').innerHTML = alerts.length ? `<div class="alert">Posible duplicado: ${alerts.map((item) => `<a href="#/investigaciones/${item.id}">${esc(item.codigo)}</a> ${esc(item.motivo)}`).join(' · ')}</div>` : '';
    document.getElementById('tabs').innerHTML = TABS.map(([key, label]) => `<button type="button" data-tab="${key}" class="${key === state.editor.tab ? 'active' : ''}">${label}</button>`).join('');
    document.getElementById('tabs').querySelectorAll('button').forEach((button) => {
        button.onclick = () => {
            capture();
            state.editor.tab = button.dataset.tab;
            const currentId = state.editor.dossier.investigacion._id;
            if (currentId) history.replaceState(null, '', `#/investigaciones/${currentId}/${button.dataset.tab}`);
            paintEditor();
        };
    });
    document.getElementById('panel').innerHTML = panelHtml();
    paintSavebar();
    bindPanel();
}

function paintSavebar() {
    const inv = state.editor.dossier.investigacion;
    const locked = !EDITORIAL.has(inv.estado || 'borrador');
    document.getElementById('savebar').innerHTML = `
        <span class="status" id="save-status">${state.editor.dirty ? 'Sin guardar' : (inv._id ? 'Guardado' : 'Borrador sin guardar')}</span>
        ${pill(inv.estado || 'borrador')}
        <button class="btn-primary" type="button" id="save-now">Guardar</button>
        <button class="btn" type="button" id="duplicate" ${inv._id ? '' : 'disabled'}>Duplicar</button>
        <button class="btn" type="button" id="archive" ${inv._id ? '' : 'disabled'}>${inv.archivada ? 'Desarchivar' : 'Archivar'}</button>
        <button class="btn-danger" type="button" id="remove" ${inv._id ? '' : 'disabled'}>Eliminar</button>`;
    document.getElementById('save-now').onclick = () => persist(true);
    document.getElementById('duplicate').onclick = async () => {
        await persist(true);
        const res = await api(`/investigaciones/${inv._id}/duplicar`, { method: 'POST', body: {} });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast('Expediente duplicado');
        go(`/investigaciones/${res.data.investigacion._id}`);
    };
    document.getElementById('archive').onclick = async () => {
        const res = await api(`/investigaciones/${inv._id}/archivar`, { method: 'POST', body: {} });
        if (!res.ok) return toast(res.data.error, 'bad');
        state.editor.dossier.investigacion.archivada = res.data.archivada;
        toast(res.data.archivada ? 'Archivada' : 'Volvió a la mesa');
        paintSavebar();
    };
    document.getElementById('remove').onclick = () => confirmText(`Eliminar ${inv.codigo}`, `Escribí ${inv.codigo} para confirmar. El expediente sale de la mesa y no se borra el historial de un plumazo.`, inv.codigo, async () => {
        const res = await api(`/investigaciones/${inv._id}`, { method: 'DELETE', body: { confirmar: inv.codigo } });
        if (!res.ok) return toast(res.data.error, 'bad');
        state.editor = null;
        toast('Expediente eliminado');
        go('/investigaciones');
    });
    if (locked) document.getElementById('save-status').textContent += ' · el estado lo lleva producción';
}

function selectOptions(list, selected, empty) {
    const head = empty ? `<option value="">${esc(empty)}</option>` : '';
    return head + list.map((item) => `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.nombre)}</option>`).join('');
}

function panelHtml() {
    const tab = state.editor.tab;
    if (tab === 'enviar') return sendSheet();
    if (tab === 'informacion') return infoPanel();
    if (tab === 'texto') return textPanel();
    if (tab === 'fuentes') return sourcesPanel();
    if (tab === 'imagenes') return mediaPanel('imagen');
    if (tab === 'videos') return mediaPanel('video');
    if (tab === 'audios') return mediaPanel('audio');
    if (tab === 'produccion') return productionPanel();
    if (tab === 'estadisticas') return statsPanel();
    if (tab === 'historial') return '<div id="history-box"><p class="muted">Cargando historial…</p></div>';
    return '';
}

function req() { return '<i class="req">*</i>'; }

function sendSheet() {
    const inv = state.editor.dossier.investigacion;
    const fuentes = state.editor.dossier.fuentes || [];
    const archivos = state.editor.dossier.archivos || [];
    const imagenes = archivos.filter((item) => item.tipo === 'imagen' && !item.esDerivado);
    const videos = archivos.filter((item) => item.tipo === 'video' && !item.esDerivado);
    const audios = archivos.filter((item) => item.tipo === 'audio' && !item.esDerivado);
    const enviada = Boolean(state.editor.dossier.produccion);
    const fuenteCards = fuentes.map((source) => `<article class="source-card" data-source="${source._id}">
        <div class="grid-2">
            <label class="field"><span>Medio ${req()}</span><input data-s="medio" value="${esc(source.medio || '')}"></label>
            <label class="field"><span>URL</span><input data-s="url" value="${esc(source.url || '')}"></label>
            <label class="field wide"><span>Fragmento</span><textarea data-s="fragmento" rows="2">${esc(source.fragmento || '')}</textarea></label>
        </div>
    </article>`).join('');
    return `<p class="note">Los campos con ${req()} son obligatorios. Enviar guarda la noticia cruda y la pone primera en la misma cola que las noticias de la API. Este botón no le pide otro JSON a la IA.</p>
        <label class="field"><span>Título de la noticia original ${req()}</span><input data-field="titulo" value="${esc(inv.titulo || '')}"></label>
        <label class="field"><span>Cuerpo de la noticia original ${req()}</span><textarea class="manuscript" data-field="textoRecopilado" style="min-height:280px">${esc(inv.textoRecopilado || '')}</textarea></label>
        <div class="row-actions"><button class="btn" type="button" id="paste-text">Pegar desde el portapapeles</button></div>
        <h3>Fuente ${req()}</h3>
        <div class="cards">${fuenteCards || '<p class="empty">Todavía no hay fuentes.</p>'}</div>
        <form class="grid-2" id="quick-source">
            <label class="field"><span>Medio o plataforma</span><input name="medio" placeholder="Nombre del medio"></label>
            <label class="field"><span>URL original</span><input name="url" placeholder="https://"></label>
            <div class="field"><button class="btn" type="submit">Agregar fuente</button></div>
        </form>
        <h3>Imágenes ${req()}</h3>
        <p class="note">Cada imagen lleva su descripción. El guion la pone en la escena donde el relato llega a lo que esa descripción muestra.</p>
        <div class="row-actions"><label class="btn">Subir imágenes<input id="image-input" type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif"></label></div>
        <div class="cards">${imagenes.map((item) => miniMedia(item)).join('') || '<p class="empty">No hay imágenes.</p>'}</div>
        <h3>Videos ${req()}</h3>
        <p class="note">Cada video lleva su descripción: eso le dice al guion en qué momento entra. Si la descripción dice que se reproduce completo o que se escucha, sale con su audio. Si es material de apoyo, acompaña en silencio mientras narra el locutor. Los botones de abajo fuerzan una de las dos.</p>
        <div class="row-actions"><label class="btn">Subir videos<input id="video-input" type="file" hidden multiple accept="video/mp4,video/webm,video/quicktime"></label></div>
        <div class="cards">${videos.map((item) => miniMedia(item)).join('') || '<p class="empty">No hay videos.</p>'}</div>
        <h3>Audios</h3>
        <p class="note">Opcional. Si hay un audio, también lleva descripción.</p>
        <div class="row-actions"><label class="btn">Subir audios<input id="audio-input" type="file" hidden multiple accept="audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/mp4,.mp3,.wav,.ogg,.flac,.m4a"></label></div>
        <div class="cards">${audios.map((item) => miniMedia(item)).join('') || '<p class="empty">No hay audios.</p>'}</div>
        <div class="row-actions" style="margin-top:18px">
            ${enviada ? '<p class="note">Esta noticia ya está en la cola. El estado se sigue en Producción.</p>' : '<button class="btn-primary" type="button" id="send-prod">Enviar</button>'}
        </div>`;
}

function miniMedia(item) {
    const mute = item.tipo === 'video' ? `<label class="note"><input data-sin-sonido type="checkbox" ${item.sinSonido ? 'checked' : ''}> Sin sonido, solo de apoyo</label>
        <label class="note"><input data-completo type="checkbox" ${item.reproducirCompleto ? 'checked' : ''}> Reproducir completo, con su audio</label>` : '';
    return `<article class="card" data-asset="${item._id}">
        <p><strong>${esc(item.nombreOriginal || item.urlExterna || item.tipo)}</strong></p>
        <label class="field"><span>Descripción ${req()}</span><textarea data-m="descripcion" rows="2" placeholder="Qué se ve y en qué momento de la nota va">${esc(item.descripcion || '')}</textarea></label>
        ${mute}
        ${item.reproducirCompleto ? '<p class="note">Se reproduce completo, con el audio original.</p>' : ''}
        ${item.sinSonido ? '<p class="note">Marcado sin sonido, como apoyo.</p>' : ''}
    </article>`;
}

function infoPanel() {
    const inv = state.editor.dossier.investigacion;
    const estado = EDITORIAL.has(inv.estado || 'borrador')
        ? `<label class="field"><span>Estado editorial</span><select data-field="estado">${selectOptions(state.catalogo.estados.filter((item) => EDITORIAL.has(item.id)), inv.estado || 'borrador')}</select></label>`
        : `<p class="note">Estado actual: ${esc(nombre('estados', inv.estado))}. Lo actualiza el seguimiento de producción.</p>`;
    const notes = (inv.notas || []).map((note) => `<article class="card"><p>${esc(note.texto)}</p><small class="faint">${esc(note.autor || '')} · ${esc(when(note.creadoEn))}</small></article>`).join('');
    return `<div class="grid-2">
        <label class="field wide"><span>Título de referencia</span><input data-field="titulo" value="${esc(inv.titulo || '')}"></label>
        <label class="field"><span>País</span><select data-field="pais">${selectOptions(state.catalogo.paises, inv.pais, 'Elegir')}</select></label>
        <label class="field"><span>Ciudad o ubicación</span><input data-field="ciudad" value="${esc(inv.ciudad || '')}"></label>
        <label class="field"><span>Categoría</span><select data-field="categoria">${selectOptions(state.catalogo.categorias, inv.categoria, 'Elegir')}</select></label>
        <label class="field"><span>Prioridad</span><select data-field="prioridad">${selectOptions(state.catalogo.prioridades, inv.prioridad || 'normal')}</select></label>
        <label class="field"><span>Fecha del acontecimiento</span><input data-field="fechaAcontecimiento" type="date" value="${esc(dayValue(inv.fechaAcontecimiento))}"></label>
        <label class="field"><span>Fecha de publicación de la fuente</span><input data-field="fechaPublicacionFuente" type="date" value="${esc(dayValue(inv.fechaPublicacionFuente))}"></label>
        <label class="field wide"><span>Etiquetas</span><input data-field="etiquetas" value="${esc((inv.etiquetas || []).join(', '))}" placeholder="Separadas por coma"></label>
        <label class="field wide"><span>Observaciones internas</span><textarea data-field="observaciones" rows="4">${esc(inv.observaciones || '')}</textarea></label>
        <div class="field wide">${estado}</div>
    </div>
    <h3 style="margin-top:22px">Notas internas</h3>
    <div class="cards">${notes || '<p class="empty">No hay notas.</p>'}</div>
    <form id="note-form" class="field" style="margin-top:12px"><span>Agregar nota</span><textarea name="texto" rows="3"></textarea><button class="btn" type="submit">Agregar nota</button></form>`;
}

function textPanel() {
    const text = state.editor.dossier.investigacion.textoRecopilado || '';
    return `<p class="note">Este texto es el material de investigación. La IA puede proponer otra versión, pero no lo reemplaza.</p>
        <div class="row-actions"><button class="btn" type="button" id="paste-text">Pegar desde el portapapeles</button></div>
        <label class="field"><span>Texto recopilado</span><textarea class="manuscript" data-field="textoRecopilado">${esc(text)}</textarea></label>`;
}

function sourcesPanel() {
    const cards = state.editor.dossier.fuentes.map((source) => `<article class="source-card" data-source="${source._id}">
        <div class="grid-2">
            <label class="field"><span>Medio o plataforma</span><input data-s="medio" value="${esc(source.medio || '')}"></label>
            <label class="field"><span>URL</span><input data-s="url" value="${esc(source.url || '')}"></label>
            <label class="field"><span>Título</span><input data-s="titulo" value="${esc(source.titulo || '')}"></label>
            <label class="field"><span>Autor</span><input data-s="autor" value="${esc(source.autor || '')}"></label>
            <label class="field"><span>Fecha de publicación</span><input data-s="fechaPublicacion" type="date" value="${esc(dayValue(source.fechaPublicacion))}"></label>
            <label class="field"><span>Tipo</span><select data-s="tipo">${selectOptions(state.catalogo.tiposFuente, source.tipo || 'otro')}</select></label>
            <label class="field"><span>Marca</span><select data-s="marca">${selectOptions(state.catalogo.marcasFuente, source.marca || 'secundaria')}</select></label>
            <label class="field"><span>Verificación</span><select data-s="verificacion">
                ${['pendiente', 'sin_verificar', 'verificada', 'descartada'].map((id) => `<option value="${id}" ${source.verificacion === id ? 'selected' : ''}>${esc(id.replace('_', ' '))}</option>`).join('')}
            </select></label>
            <label class="field wide"><span>Texto o fragmento</span><textarea data-s="fragmento" rows="4">${esc(source.fragmento || '')}</textarea></label>
            <label class="field wide"><span>Observaciones</span><textarea data-s="observaciones" rows="2">${esc(source.observaciones || '')}</textarea></label>
        </div>
        <div class="row-actions">
            <button class="btn" type="button" data-read>Leer URL</button>
            <button class="btn-primary" type="button" data-save-source>Guardar fuente</button>
            <button class="btn-danger" type="button" data-delete-source>Quitar</button>
        </div>
    </article>`).join('');
    return `<div class="row-actions"><button class="btn-primary" type="button" id="add-source">+ Agregar fuente</button></div>
        <p class="note">Pegá una URL y, si la página publica metadatos, se completan los campos vacíos. Si no se puede leer, cargalos a mano. No se descarga el sitio entero.</p>
        <div class="cards">${cards || '<p class="empty">Todavía no hay fuentes.</p>'}</div>`;
}

function mediaPanel(tipo) {
    const items = state.editor.dossier.archivos.filter((item) => item.tipo === tipo);
    const clips = state.editor.dossier.fragmentos || [];
    const accept = tipo === 'imagen'
        ? 'image/jpeg,image/png,image/webp,image/gif'
        : tipo === 'audio'
            ? 'audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/mp4,.mp3,.wav,.ogg,.flac,.m4a'
            : 'video/mp4,video/webm,video/quicktime';
    const drop = tipo === 'imagen'
        ? 'Soltá imágenes, pegá una captura o elegí archivos.'
        : tipo === 'audio'
            ? 'Soltá audios propios. Cada uno necesita una descripción.'
            : 'Soltá videos propios. Un enlace de TikTok, Facebook o YouTube queda como referencia: no se descarga.';
    return `<div class="drop" id="drop-zone">${drop}</div>
        <div class="row-actions">
            <label class="btn">Subir desde el equipo<input id="file-input" type="file" hidden multiple accept="${accept}"></label>
            ${tipo === 'imagen' ? '<button class="btn" type="button" id="paste-image">Pegar imagen</button>' : ''}
        </div>
        ${tipo === 'audio' ? '' : `<form class="grid-2" id="link-form">
            <label class="field wide"><span>${tipo === 'imagen' ? 'URL de la imagen' : 'Enlace del video'}</span><input name="url" placeholder="https://"></label>
            ${tipo === 'video' ? `<label class="field"><span>Plataforma</span><select name="plataforma">${selectOptions(state.catalogo.plataformas, 'otra')}</select></label>` : ''}
            <label class="field"><span>Autor o cuenta</span><input name="autor"></label>
            <label class="field"><span>Descripción</span><input name="descripcion"></label>
            <div class="field"><button class="btn" type="submit">Agregar enlace</button></div>
        </form>`}
        <div class="${tipo === 'video' ? 'media-stack' : 'media-grid'}">${items.map((item) => mediaCard(item, clips)).join('') || '<p class="empty">No hay material en esta pestaña.</p>'}</div>`;
}

function mediaCard(item, clips) {
    const thumb = item.miniaturaRelativa ? ` style="background-image:url('/working/api/archivos/${item._id}/miniatura')"` : '';
    const ownClips = clips.filter((clip) => String(clip.archivoId) === String(item._id));
    const player = item.tipo === 'video' && item.rutaRelativa ? `<div class="stage" data-aspect="16:9" data-video="${item._id}"><video src="/working/api/archivos/${item._id}/contenido" ${item.sinSonido ? 'muted' : ''} preload="metadata"></video></div>
        <input class="timeline" data-playhead type="range" min="0" max="1" step="0.1" value="0">
        <div class="grid-3">
            <label class="field"><span>Inicio</span><input data-in type="number" min="0" step="0.1" value="0"></label>
            <label class="field"><span>Fin</span><input data-out type="number" min="0" step="0.1" value="0"></label>
            <label class="field"><span>Zoom</span><input data-zoom type="number" min="1" max="3" step="0.1" value="1"></label>
            <label class="field"><span>Eje horizontal</span><input data-panx type="number" min="-1" max="1" step="0.1" value="0"></label>
            <label class="field"><span>Eje vertical</span><input data-pany type="number" min="-1" max="1" step="0.1" value="0"></label>
            <label class="field"><span>Formato</span><select data-aspect>${(state.catalogo.aspectos || []).map((id) => `<option value="${id}">${id}</option>`).join('')}</select></label>
        </div>
        <div class="row-actions">
            <button class="btn" type="button" data-play>Reproducir / pausa</button>
            <button class="btn" type="button" data-mark-in>Marcar inicio</button>
            <button class="btn" type="button" data-mark-out>Marcar fin</button>
            <button class="btn" type="button" data-rotate>Girar</button>
            <label class="note"><input data-mute data-sin-sonido type="checkbox" ${item.sinSonido ? 'checked' : ''}> Sin sonido, solo de apoyo</label>
            <label class="note"><input data-completo type="checkbox" ${item.reproducirCompleto ? 'checked' : ''}> Reproducir completo, con su audio</label>
            <button class="btn-primary" type="button" data-render>Guardar versión editada</button>
            <button class="btn" type="button" data-clip>Guardar fragmento</button>
        </div>
        <p class="note">La vista previa es orientativa. El archivo original no se modifica: la versión editada es una copia.</p>` : (item.tipo === 'video' ? '<p class="note">Este enlace quedó como referencia. Para recortarlo, subí una copia obtenida de forma legal.</p>' : '');
    return `<article class="media-card" data-asset="${item._id}">
        <div class="thumb${item.tipo === 'video' ? '' : ''}"${thumb}></div>
        <p><strong>${esc(item.nombreOriginal || item.urlExterna || 'Material')}</strong></p>
        <p class="note">${esc(item.notaDescarga || '')} ${item.esDerivado ? 'Copia editada.' : ''}</p>
        ${player}
        ${item.tipo === 'audio' && item.rutaRelativa ? `<audio controls preload="metadata" src="/working/api/archivos/${item._id}/contenido"></audio>` : ''}
        <label class="field"><span>Descripción</span><textarea data-m="descripcion" rows="2">${esc(item.descripcion || '')}</textarea></label>
        <label class="field"><span>Procedencia</span><input data-m="procedencia" value="${esc(item.procedencia || '')}"></label>
        <label class="field"><span>Autor o propietario</span><input data-m="autor" value="${esc(item.autor || '')}"></label>
        <label class="field"><span>Permiso o licencia</span><input data-m="licencia" value="${esc(item.licencia || '')}"></label>
        <label class="field"><span>Derechos</span><select data-m="derechos">${selectOptions(state.catalogo.derechos, item.derechos || 'pendiente')}</select></label>
        <label class="field"><span>Ubicación</span><input data-m="ubicacion" value="${esc(item.ubicacion || '')}"></label>
        <label class="field"><span>Fecha</span><input data-m="fechaCaptura" type="date" value="${esc(dayValue(item.fechaCaptura))}"></label>
        <div class="row-actions">
            <button class="btn" type="button" data-up>Subir orden</button>
            <button class="btn" type="button" data-down>Bajar orden</button>
            <button class="btn-primary" type="button" data-save-media>Guardar datos</button>
            <button class="btn-danger" type="button" data-delete-media>Quitar</button>
        </div>
        ${ownClips.length ? `<div class="cards">${ownClips.map((clip) => `<p class="note">${esc(clip.inicio)}s–${esc(clip.fin)}s · ${esc(clip.descripcion || 'Sin descripción')} · ${esc(nombre('derechos', clip.autorizacion))}<button class="btn-quiet" data-del-clip="${clip._id}" type="button">Quitar</button></p>`).join('')}</div>` : ''}
    </article>`;
}

function aiPanel() {
    const run = state.editor.dossier.ia;
    const result = run && run.resultado;
    if (!result) {
        return `<p class="note">La noticia cruda entra en la cola actual. El guion de escenas lo arma ese sistema, no un segundo análisis de este panel. El texto que pegaste no se reescribe.</p>`;
    }
    const list = (items) => items && items.length ? `<ul>${items.map((item) => `<li>${esc(typeof item === 'string' ? item : `${item.id || ''} ${item.motivo || ''}`)}</li>`).join('')}</ul>` : '<p class="faint">Nada marcado en esta lista.</p>';
    return `<p class="note">Este resultado quedó de un intento anterior. Enviar ya no le pide otro JSON a la IA. ${esc(when(run.createdAt))}</p>
        <section class="panel"><h3>Hechos confirmados</h3>${list(result.hechosConfirmados)}</section>
        <section class="panel"><h3>Afirmaciones no verificadas</h3>${list(result.afirmacionesNoVerificadas)}</section>
        <section class="panel"><h3>Contradicciones</h3>${list(result.contradicciones)}</section>
        <section class="panel"><h3>Información faltante</h3>${list(result.informacionFaltante)}</section>
        <section class="panel"><h3>Entidades</h3>
            <p>Fechas: ${esc((result.entidades.fechas || []).join(', ') || '—')}</p>
            <p>Nombres: ${esc((result.entidades.nombres || []).join(', ') || '—')}</p>
            <p>Lugares: ${esc((result.entidades.lugares || []).join(', ') || '—')}</p>
            <p>Cifras: ${esc((result.entidades.cifras || []).join(', ') || '—')}</p>
        </section>
        <section class="panel"><h3>Resumen</h3><p>${esc(result.resumen || '—')}</p></section>
        <section class="panel"><h3>Título propuesto</h3><p>${esc(result.tituloPropuesto || '—')}</p><p class="note">No reemplaza el título de referencia.</p></section>
        <section class="panel"><h3>Noticia original</h3><p style="white-space:pre-wrap">${esc(result.noticiaOriginal || '—')}</p></section>
        <section class="panel"><h3>Guion</h3><p style="white-space:pre-wrap">${esc(result.guionNarracion || '—')}</p></section>
        <section class="panel"><h3>Imágenes recomendadas</h3>${list(result.imagenesRecomendadas)}</section>
        <section class="panel"><h3>Fragmentos recomendados</h3>${list(result.fragmentosRecomendados)}</section>
        <section class="panel"><h3>Material irrelevante</h3>${list(result.materialIrrelevante)}</section>
        <section class="panel"><h3>Instrucciones para producción</h3><p style="white-space:pre-wrap">${esc(result.instruccionesProduccion || '—')}</p></section>
        <section class="panel"><h3>Alertas de fuentes</h3>${list(result.alertasFuentes)}</section>`;
}

function productionPanel() {
    const prod = state.editor.dossier.produccion;
    const steps = ['borrador', 'pendiente_revision', 'aprobada', 'lista_produccion', 'enviada', 'en_cola', 'procesando', 'video_generado', 'publicado'];
    const current = (state.editor.dossier.investigacion.estado) || 'borrador';
    const index = steps.indexOf(current);
    const timeline = steps.map((step, position) => `<div class="step ${current === 'error_generacion' && step === 'video_generado' ? 'bad' : ''} ${index >= position ? 'on' : ''}"><i></i><b>${esc(nombre('estados', step))}</b></div>`).join('');
    const detail = prod ? `<section class="panel">
        <p>${pill(prod.estado)} Intento ${esc(prod.intento)}</p>
        <p>Artículo: <span class="codigo">${esc(prod.articleId || '—')}</span></p>
        <p>Enviado: ${esc(when(prod.enviadoEn))}</p>
        <p>Generado: ${esc(prod.generadoEn ? when(prod.generadoEn) : '')}</p>
        <p>Publicado: ${esc(prod.publicadoEn ? when(prod.publicadoEn) : '')}</p>
        <p>YouTube: ${prod.youtubeId ? `<a href="https://www.youtube.com/watch?v=${esc(prod.youtubeId)}" target="_blank" rel="noreferrer">${esc(prod.youtubeId)}</a>` : '—'}</p>
        <p>Archivo generado: ${esc(prod.rutaArchivo || '—')}</p>
        ${prod.error ? `<p class="alert">${esc(prod.error)}</p>` : ''}
        <p class="note">${esc(prod.detalle || '')}</p>
        <pre class="json">${esc(JSON.stringify(prod.respuesta || {}, null, 2))}</pre>
    </section>` : '<p class="empty">Todavía no se envió a producción.</p>';
    const canReprocess = prod && !['preparando', 'enviada', 'en_cola', 'procesando'].includes(prod.estado);
    return `<div class="timeline-list">${timeline}</div>
        ${current === 'error_generacion' ? '<p class="alert">La generación falló. El motivo está en la ficha de abajo.</p>' : ''}
        <p class="note">${prod ? 'La noticia cruda ya está en la cola del sistema actual, con prioridad máxima. Acá se ve si arma el guion, si un bot la toma y si el video sale. El texto pegado no se reescribe.' : 'Todavía no se envió. El botón Enviar, en la primera pestaña, pone la noticia cruda primera en la cola. Este panel no le pide otro JSON a la IA.'}</p>
        <div class="row-actions">
            ${canReprocess ? '<button class="btn" type="button" id="reprocess">Reprocesar</button>' : ''}
            <button class="btn" type="button" id="refresh-prod">Actualizar estado</button>
        </div>
        ${detail}`;
}

function statsPanel() {
    const links = state.editor.dossier.youtube || [];
    const cards = links.map((link) => `<article class="card">
        <p><a href="${esc(link.url || `https://www.youtube.com/watch?v=${link.videoId}`)}" target="_blank" rel="noreferrer">${esc(link.tituloPublicado || link.videoId)}</a></p>
        <p class="note">${esc(link.canalNombre || 'Canal sin identificar')} · ${link.manual ? 'Asociación manual' : 'Detectado por el bot'}</p>
        <p>Vistas ${esc(num(link.vistas))} · Me gusta ${esc(num(link.meGusta))} · Comentarios ${esc(num(link.comentarios))}</p>
        <p>Ingresos estimados ${esc(money(link.ingresosEstimados))} · RPM ${link.rpm == null ? '—' : esc(Number(link.rpm).toFixed(2))}</p>
        <p>Ingresos finalizados: ${link.ingresosFinalizados == null ? 'no disponibles en esta API' : esc(money(link.ingresosFinalizados))}</p>
        <p>Duración media ${esc(num(link.duracionMediaSeg))} s · CTR ${link.ctrImpresiones == null ? '—' : esc(link.ctrImpresiones)} · CPM ${link.cpm == null ? '—' : esc(link.cpm)}</p>
        <p class="note">Actualizado: ${esc(link.ultimaActualizacion ? when(link.ultimaActualizacion) : 'nunca')} ${link.errorSincronizacion ? `· ${esc(link.errorSincronizacion)}` : ''}</p>
        <div class="row-actions"><button class="btn" type="button" data-sync="${link._id}">Sincronizar</button><button class="btn-danger" type="button" data-unlink="${link._id}">Quitar</button></div>
    </article>`).join('');
    const channels = (state.catalogo.canales || []).map((item) => `<option value="${item.indice}">${esc(item.nombre)}</option>`).join('');
    return `<p class="note">Los ingresos son los del video relacionado, nunca el total de un canal. Si faltan credenciales, la ficha queda vacía y no se inventan cifras.</p>
        <form id="yt-form" class="grid-2">
            <label class="field"><span>URL o ID de YouTube</span><input name="videoId" required></label>
            <label class="field"><span>Canal, si lo sabés</span><select name="canalIndice"><option value="">Detectar</option>${channels}</select></label>
            <div class="field"><button class="btn-primary" type="submit">Asociar video</button></div>
        </form>
        <div class="cards">${cards || '<p class="empty">No hay videos de YouTube asociados.</p>'}</div>`;
}

function bindPanel() {
    const tab = state.editor.tab;
    if (tab === 'enviar') bindSendSheet();
    if (tab === 'texto' || tab === 'enviar') {
        const button = document.getElementById('paste-text');
        if (button) button.onclick = pasteText;
    }
    if (tab === 'informacion') {
        const form = document.getElementById('note-form');
        if (form) form.onsubmit = async (event) => {
            event.preventDefault();
            const id = await ensureId();
            if (!id) return;
            const res = await api(`/investigaciones/${id}/notas`, { method: 'POST', body: { texto: new FormData(form).get('texto') } });
            if (!res.ok) return toast(res.data.error, 'bad');
            await reloadDossier();
        };
    }
    if (tab === 'fuentes') bindSources();
    if (tab === 'imagenes' || tab === 'videos' || tab === 'audios') bindMedia();
    if (tab === 'produccion') bindProduction();
    if (tab === 'estadisticas') bindYoutube();
    if (tab === 'historial') loadHistory();
}

function bindSources() {
    const add = document.getElementById('add-source');
    if (add) add.onclick = async () => {
        const id = await ensureId();
        if (!id) return;
        const res = await api(`/investigaciones/${id}/fuentes`, { method: 'POST', body: { marca: 'secundaria', tipo: 'otro', verificacion: 'pendiente' } });
        if (!res.ok) return toast(res.data.error, 'bad');
        state.editor.dossier.fuentes.push(res.data);
        paintEditor();
    };
    document.querySelectorAll('[data-source]').forEach((card) => {
        card.querySelector('[data-save-source]').onclick = async () => {
            const body = sourceBody(card);
            const res = await api(`/fuentes/${card.dataset.source}`, { method: 'PATCH', body });
            if (!res.ok) return toast(res.data.error, 'bad');
            replaceById(state.editor.dossier.fuentes, res.data);
            toast('Fuente guardada');
        };
        card.querySelector('[data-delete-source]').onclick = async () => {
            const res = await api(`/fuentes/${card.dataset.source}`, { method: 'DELETE' });
            if (!res.ok) return toast(res.data.error, 'bad');
            state.editor.dossier.fuentes = state.editor.dossier.fuentes.filter((item) => item._id !== card.dataset.source);
            paintEditor();
        };
        card.querySelector('[data-read]').onclick = async () => {
            const url = card.querySelector('[data-s="url"]').value;
            const res = await api('/metadatos', { method: 'POST', body: { url } });
            if (!res.ok) return toast(res.data.error, 'bad');
            if (!res.data.obtenido) return toast(res.data.motivo || 'Completá los campos a mano.');
            fillIfEmpty(card, 'titulo', res.data.titulo);
            fillIfEmpty(card, 'fragmento', res.data.descripcion);
            fillIfEmpty(card, 'medio', res.data.sitio);
            fillIfEmpty(card, 'autor', res.data.autor);
            if (res.data.fechaPublicacion) fillIfEmpty(card, 'fechaPublicacion', String(res.data.fechaPublicacion).slice(0, 10));
            toast('Se leyeron los metadatos públicos.');
        };
    });
}

function bindSendSheet() {
    const form = document.getElementById('quick-source');
    if (form) form.onsubmit = async (event) => {
        event.preventDefault();
        await flushDescriptions();
        const created = await addQuickSource(form);
        if (created) await reloadDossier();
    };
    const image = document.getElementById('image-input');
    if (image) image.onchange = () => uploadFiles([...image.files]);
    const video = document.getElementById('video-input');
    if (video) video.onchange = () => uploadFiles([...video.files]);
    const audio = document.getElementById('audio-input');
    if (audio) audio.onchange = () => uploadFiles([...audio.files]);
    document.querySelectorAll('[data-sin-sonido]').forEach((box) => {
        box.onchange = () => setUsoVideo(box.closest('[data-asset]').dataset.asset, box.checked ? 'apoyo' : 'auto');
    });
    document.querySelectorAll('[data-completo]').forEach((box) => {
        box.onchange = () => setUsoVideo(box.closest('[data-asset]').dataset.asset, box.checked ? 'completo' : 'auto');
    });
    const send = document.getElementById('send-prod');
    if (send) send.onclick = () => enviarCrudo();
}

async function addQuickSource(form) {
    const id = await ensureId();
    if (!id) return null;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!String(data.medio || '').trim() && !String(data.url || '').trim()) return null;
    const primera = state.editor.dossier.fuentes.length === 0;
    const res = await api(`/investigaciones/${id}/fuentes`, {
        method: 'POST',
        body: {
            medio: data.medio,
            url: data.url,
            marca: primera ? 'principal' : 'secundaria',
            tipo: 'medio',
            verificacion: 'pendiente'
        }
    });
    if (!res.ok) {
        toast(res.data.error, 'bad');
        return null;
    }
    state.editor.dossier.fuentes.push(res.data);
    form.reset();
    return res.data;
}

async function flushDescriptions() {
    const jobs = [];
    document.querySelectorAll('#panel [data-asset]').forEach((card) => {
        const descripcion = card.querySelector('[data-m="descripcion"]');
        if (!descripcion) return;
        jobs.push(api(`/archivos/${card.dataset.asset}`, { method: 'PATCH', body: { descripcion: descripcion.value } }).then((res) => {
            if (!res.ok) return;
            const item = state.editor.dossier.archivos.find((entry) => String(entry._id) === String(card.dataset.asset));
            if (item) item.descripcion = descripcion.value;
        }));
    });
    document.querySelectorAll('#panel [data-source]').forEach((card) => {
        const body = sourceBody(card);
        jobs.push(api(`/fuentes/${card.dataset.source}`, { method: 'PATCH', body }).then((res) => {
            if (res.ok) replaceById(state.editor.dossier.fuentes, res.data);
        }));
    });
    await Promise.all(jobs);
}

function faltantesLocales() {
    const inv = state.editor.dossier.investigacion;
    const faltan = [];
    if (!(inv.titulo || '').trim()) faltan.push('el título original');
    if ((inv.textoRecopilado || '').trim().length < 40) faltan.push('el cuerpo original');
    const fuentes = (state.editor.dossier.fuentes || []).filter((item) => item.marca !== 'descartada' && (item.medio || item.url));
    if (!fuentes.length) faltan.push('una fuente');
    const vivos = (state.editor.dossier.archivos || []).filter((item) => !item.eliminadoEn);
    const imagenes = vivos.filter((item) => item.tipo === 'imagen');
    const videos = vivos.filter((item) => item.tipo === 'video');
    const audios = vivos.filter((item) => item.tipo === 'audio');
    if (!imagenes.length) faltan.push('una imagen');
    const videosPropios = videos.filter((item) => !item.esDerivado);
    if (!videosPropios.length) faltan.push('un video');
    if (imagenes.some((item) => !(item.descripcion || '').trim())) faltan.push('la descripción de cada imagen');
    if (videosPropios.some((item) => !(item.descripcion || '').trim())) faltan.push('la descripción de cada video');
    if (audios.filter((item) => !item.esDerivado).some((item) => !(item.descripcion || '').trim())) faltan.push('la descripción de cada audio');
    return faltan;
}

async function enviarCrudo() {
    const form = document.getElementById('quick-source');
    if (form) await addQuickSource(form);
    await flushDescriptions();
    const saved = await persist(true);
    if (!saved.ok || !state.editor.dossier.investigacion._id) return;
    const faltan = faltantesLocales();
    if (faltan.length) return toast(`Falta ${faltan.join(', ')}.`, 'bad');
    sendProduction(false);
}

async function setUsoVideo(assetId, modo) {
    const card = document.querySelector(`[data-asset="${assetId}"]`);
    const descripcion = card && card.querySelector('[data-m="descripcion"]');
    const apoyo = modo === 'apoyo';
    const completo = modo === 'completo';
    const body = { sinSonido: apoyo, reproducirCompleto: completo };
    if (descripcion) body.descripcion = descripcion.value;
    const res = await api(`/archivos/${assetId}`, { method: 'PATCH', body });
    if (!res.ok) return toast(res.data.error, 'bad');
    const item = state.editor.dossier.archivos.find((entry) => String(entry._id) === String(assetId));
    if (item) {
        item.sinSonido = apoyo;
        item.reproducirCompleto = completo;
    }
    if (card) {
        card.querySelectorAll('[data-sin-sonido]').forEach((box) => { box.checked = apoyo; });
        card.querySelectorAll('[data-completo]').forEach((box) => { box.checked = completo; });
    }
    const video = document.querySelector(`[data-asset="${assetId}"] video`);
    if (video) video.muted = apoyo;
    if (completo) return toast('Se va a reproducir completo, con el audio original.');
    if (!apoyo) return toast('El guion decide por la descripción.');
    toast('Sin sonido. El archivo original queda igual.');
    if (!item || !item.rutaRelativa || !(item.duracionSeg > 0.4)) return;
    const fin = Math.min(item.duracionSeg - 0.05, 1800);
    const job = await api(`/archivos/${assetId}/editar`, {
        method: 'POST',
        body: { inicio: 0, fin, silenciar: true, aspecto: '16:9', zoom: 1 }
    });
    if (!job.ok) return toast(job.data.error, 'bad');
    toast('Se está guardando una copia muda.');
}

function sourceBody(card) {
    const body = {};
    card.querySelectorAll('[data-s]').forEach((input) => { body[input.dataset.s] = input.value; });
    return body;
}

function fillIfEmpty(card, key, value) {
    if (!value) return;
    const input = card.querySelector(`[data-s="${key}"]`);
    if (input && !input.value) input.value = value;
}

function bindMedia() {
    const input = document.getElementById('file-input');
    if (input) input.onchange = () => uploadFiles([...input.files]);
    const paste = document.getElementById('paste-image');
    if (paste) paste.onclick = pasteImage;
    const linkForm = document.getElementById('link-form');
    if (linkForm) linkForm.onsubmit = async (event) => {
        event.preventDefault();
        const id = await ensureId();
        if (!id) return;
        const data = Object.fromEntries(new FormData(linkForm).entries());
        data.tipo = state.editor.tab === 'imagenes' ? 'imagen' : 'video';
        const res = await api(`/investigaciones/${id}/enlaces`, { method: 'POST', body: data });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast(res.data.archivo && res.data.archivo.notaDescarga ? res.data.archivo.notaDescarga : 'Enlace agregado');
        await reloadDossier();
    };
    document.querySelectorAll('[data-asset]').forEach((card) => {
        card.querySelector('[data-save-media]').onclick = () => saveMedia(card);
        card.querySelector('[data-delete-media]').onclick = async () => {
            const res = await api(`/archivos/${card.dataset.asset}`, { method: 'DELETE' });
            if (!res.ok) return toast(res.data.error, 'bad');
            await reloadDossier();
        };
        const up = card.querySelector('[data-up]');
        const down = card.querySelector('[data-down]');
        if (up) up.onclick = () => moveAsset(card.dataset.asset, -1);
        if (down) down.onclick = () => moveAsset(card.dataset.asset, 1);
        bindPlayer(card);
        const mute = card.querySelector('[data-sin-sonido]');
        if (mute) mute.onchange = () => setUsoVideo(card.dataset.asset, mute.checked ? 'apoyo' : 'auto');
        const completo = card.querySelector('[data-completo]');
        if (completo) completo.onchange = () => setUsoVideo(card.dataset.asset, completo.checked ? 'completo' : 'auto');
        card.querySelectorAll('[data-del-clip]').forEach((button) => {
            button.onclick = async () => {
                const res = await api(`/fragmentos/${button.dataset.delClip}`, { method: 'DELETE' });
                if (!res.ok) return toast(res.data.error, 'bad');
                await reloadDossier();
            };
        });
    });
}

function bindPlayer(card) {
    const video = card.querySelector('video');
    if (!video) return;
    const playhead = card.querySelector('[data-playhead]');
    const start = card.querySelector('[data-in]');
    const end = card.querySelector('[data-out]');
    const zoom = card.querySelector('[data-zoom]');
    const panX = card.querySelector('[data-panx]');
    const panY = card.querySelector('[data-pany]');
    const aspect = card.querySelector('[data-aspect]');
    const stage = card.querySelector('.stage');
    let rotation = 0;
    const preview = () => {
        video.style.transform = `translate(${Number(panX.value) * 8}%, ${Number(panY.value) * 8}%) scale(${zoom.value}) rotate(${rotation}deg)`;
        stage.dataset.aspect = aspect.value;
    };
    video.addEventListener('loadedmetadata', () => {
        playhead.max = String(video.duration || 0);
        if (!Number(end.value)) end.value = String(Math.min(video.duration || 0, 15).toFixed(1));
    });
    video.addEventListener('timeupdate', () => { playhead.value = String(video.currentTime || 0); });
    playhead.addEventListener('input', () => { video.currentTime = Number(playhead.value); });
    [zoom, panX, panY, aspect].forEach((input) => input.addEventListener('input', preview));
    card.querySelector('[data-play]').onclick = () => { if (video.paused) video.play(); else video.pause(); };
    card.querySelector('[data-mark-in]').onclick = () => { start.value = video.currentTime.toFixed(1); };
    card.querySelector('[data-mark-out]').onclick = () => { end.value = video.currentTime.toFixed(1); };
    card.querySelector('[data-rotate]').onclick = () => { rotation = (rotation + 90) % 360; card.dataset.rotation = String(rotation); preview(); };
    card.querySelector('[data-render]').onclick = () => renderEdit(card, rotation);
    card.querySelector('[data-clip]').onclick = () => saveClip(card);
}

async function renderEdit(card, rotation) {
    const body = {
        inicio: Number(card.querySelector('[data-in]').value),
        fin: Number(card.querySelector('[data-out]').value),
        zoom: Number(card.querySelector('[data-zoom]').value),
        panX: Number(card.querySelector('[data-panx]').value),
        panY: Number(card.querySelector('[data-pany]').value),
        aspecto: card.querySelector('[data-aspect]').value,
        rotacion: Number(card.dataset.rotation || rotation || 0),
        silenciar: card.querySelector('[data-mute]').checked,
        recorte: card.querySelector('[data-aspect]').value === '9:16' ? 'vertical' : 'horizontal'
    };
    const res = await api(`/archivos/${card.dataset.asset}/editar`, { method: 'POST', body });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast('La copia se está procesando. El original sigue igual.');
    const jobId = res.data.trabajo._id;
    for (let attempt = 0; attempt < 80; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const job = await api(`/trabajos/${jobId}`);
        if (!job.ok) return toast(job.data.error, 'bad');
        if (job.data.estado === 'listo') {
            toast('Versión editada lista');
            return reloadDossier();
        }
        if (job.data.estado === 'error') return toast(job.data.error, 'bad');
    }
    toast('La edición sigue en curso. Volvé a abrir la pestaña en un momento.');
}

async function saveClip(card) {
    const body = {
        inicio: Number(card.querySelector('[data-in]').value),
        fin: Number(card.querySelector('[data-out]').value),
        descripcion: card.querySelector('[data-m="descripcion"]').value,
        prioridad: 'normal',
        autorizacion: card.querySelector('[data-m="derechos"]').value
    };
    const res = await api(`/archivos/${card.dataset.asset}/fragmentos`, { method: 'POST', body });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast('Fragmento guardado');
    await reloadDossier();
}

async function saveMedia(card) {
    const body = {};
    card.querySelectorAll('[data-m]').forEach((input) => { body[input.dataset.m] = input.value; });
    const res = await api(`/archivos/${card.dataset.asset}`, { method: 'PATCH', body });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast('Datos del material guardados');
}

async function moveAsset(id, direction) {
    const items = state.editor.dossier.archivos.filter((item) => item.tipo === (state.editor.tab === 'imagenes' ? 'imagen' : 'video'));
    const index = items.findIndex((item) => String(item._id) === String(id));
    const next = index + direction;
    if (index < 0 || next < 0 || next >= items.length) return;
    const order = items.map((item) => item._id);
    const [moved] = order.splice(index, 1);
    order.splice(next, 0, moved);
    const investigationId = state.editor.dossier.investigacion._id;
    const res = await api(`/investigaciones/${investigationId}/archivos/orden`, { method: 'POST', body: { ids: order } });
    if (!res.ok) return toast(res.data.error, 'bad');
    await reloadDossier();
}

async function uploadFiles(files) {
    if (!files || !files.length) return;
    await flushDescriptions();
    const id = await ensureId();
    if (!id) return;
    const form = new FormData();
    files.forEach((file) => form.append('archivos', file, file.name));
    const origen = state.editor.tab === 'imagenes' ? '' : '';
    const res = await api(`/investigaciones/${id}/archivos${origen}`, { method: 'POST', body: form });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast('Archivos cargados');
    await reloadDossier();
}

async function pasteImage() {
    try {
        const items = await navigator.clipboard.read();
        const images = [];
        for (const item of items) {
            const type = item.types.find((entry) => entry.startsWith('image/'));
            if (!type) continue;
            const blob = await item.getType(type);
            images.push(new File([blob], 'portapapeles.png', { type }));
        }
        if (!images.length) return toast('No hay una imagen en el portapapeles.');
        const id = await ensureId();
        const form = new FormData();
        images.forEach((file) => form.append('archivos', file, file.name));
        const res = await api(`/investigaciones/${id}/archivos?origen=portapapeles`, { method: 'POST', body: form });
        if (!res.ok) return toast(res.data.error, 'bad');
        await reloadDossier();
    } catch (error) {
        toast('El navegador no permitió leer la imagen. Probá Ctrl+V.');
    }
}

async function pasteText() {
    try {
        const text = await navigator.clipboard.readText();
        const area = document.querySelector('[data-field="textoRecopilado"]');
        if (!area) return;
        area.value = area.value ? `${area.value}\n\n${text}` : text;
        scheduleSave();
    } catch (error) {
        toast('El navegador no permitió leer el portapapeles. Usá Ctrl+V.');
    }
}

document.addEventListener('paste', async (event) => {
    if (!state.editor || !event.clipboardData) return;
    const images = [...event.clipboardData.items].filter((item) => item.type && item.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    const files = [];
    images.forEach((item, index) => {
        const file = item.getAsFile();
        if (file) files.push(new File([file], file.name || `pega-${index}.png`, { type: file.type }));
    });
    if (files.length) await uploadFiles(files);
});

async function runAi() {
    const id = await ensureId();
    if (!id) return;
    const button = document.getElementById('run-ai');
    if (button) { button.disabled = true; button.textContent = 'Leyendo el expediente…'; }
    const res = await api(`/investigaciones/${id}/ia`, { method: 'POST', body: {} });
    if (!res.ok) {
        if (button) button.disabled = false;
        return toast(res.data.error, 'bad');
    }
    toast('Análisis listo. El texto original sigue igual.');
    await reloadDossier();
}

function bindProduction() {
    const send = document.getElementById('send-prod');
    if (send) send.onclick = () => sendProduction(false);
    const again = document.getElementById('reprocess');
    if (again) again.onclick = () => sendProduction(true);
    const refresh = document.getElementById('refresh-prod');
    if (refresh) refresh.onclick = async () => {
        const res = await api('/produccion/actualizar', { method: 'POST', body: {} });
        if (!res.ok) return toast(res.data.error, 'bad');
        await reloadDossier();
        toast('Estado actualizado');
    };
}

function sendProduction(reprocess) {
    const go = async () => {
        const id = await ensureId();
        if (!id) return;
        const path = reprocess ? `/investigaciones/${id}/reprocesar` : `/investigaciones/${id}/produccion`;
        const res = await api(path, { method: 'POST', body: { confirmar: true, reproceso: reprocess } });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast(reprocess ? 'Volvió a entrar en la cola' : 'En la cola, con prioridad máxima');
        await reloadDossier();
    };
    if (!reprocess) return go();
    confirmText('Reprocesar', 'Se vuelve a mandar la misma noticia cruda a la cola. Escribí ENVIAR para confirmar.', 'ENVIAR', go);
}

function bindYoutube() {
    const form = document.getElementById('yt-form');
    if (form) form.onsubmit = async (event) => {
        event.preventDefault();
        const id = await ensureId();
        const data = Object.fromEntries(new FormData(form).entries());
        const res = await api(`/investigaciones/${id}/youtube`, { method: 'POST', body: data });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast('Video asociado. Las cifras se completan al sincronizar.');
        await reloadDossier();
    };
    document.querySelectorAll('[data-sync]').forEach((button) => {
        button.onclick = async () => {
            button.disabled = true;
            const res = await api(`/youtube/${button.dataset.sync}/sincronizar`, { method: 'POST', body: {} });
            if (!res.ok) toast(res.data.error, 'bad');
            else toast('Estadísticas actualizadas');
            await reloadDossier();
        };
    });
    document.querySelectorAll('[data-unlink]').forEach((button) => {
        button.onclick = async () => {
            const res = await api(`/youtube/${button.dataset.unlink}`, { method: 'DELETE' });
            if (!res.ok) return toast(res.data.error, 'bad');
            await reloadDossier();
        };
    });
}

async function loadHistory() {
    const id = state.editor.dossier.investigacion._id;
    const box = document.getElementById('history-box');
    if (!id) { box.innerHTML = '<p class="empty">Guardá el expediente para ver el historial.</p>'; return; }
    const res = await api(`/investigaciones/${id}/historial`);
    if (!res.ok) { box.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    box.innerHTML = res.data.items.length ? res.data.items.map((item) => `<article class="card">
        <p><strong>Versión ${item.numero}</strong> · ${esc(when(item.createdAt))} ${item.autoguardado ? '· autoguardado' : ''}</p>
        <p class="note">${esc((item.campos || []).join(', '))}</p>
        ${(item.campos || []).includes('textoRecopilado') ? `<button class="btn" type="button" data-restore="${item._id}">Restaurar ese texto</button>` : ''}
    </article>`).join('') : '<p class="empty">Todavía no hay cambios registrados.</p>';
    box.querySelectorAll('[data-restore]').forEach((button) => {
        button.onclick = async () => {
            const result = await api(`/investigaciones/${id}/restaurar`, { method: 'POST', body: { revisionId: button.dataset.restore } });
            if (!result.ok) return toast(result.data.error, 'bad');
            toast('Texto restaurado. La versión anterior sigue en el historial.');
            await reloadDossier();
        };
    });
}

function capture() {
    if (!state.editor) return;
    const inv = state.editor.dossier.investigacion;
    document.querySelectorAll('[data-field]').forEach((input) => {
        const key = input.dataset.field;
        if (key === 'etiquetas') inv.etiquetas = input.value.split(',').map((item) => item.trim()).filter(Boolean);
        else if (input.type === 'date') inv[key] = input.value || null;
        else inv[key] = input.value;
    });
}

function scheduleSave() {
    if (!state.editor) return;
    state.editor.dirty = true;
    const status = document.getElementById('save-status');
    if (status) status.textContent = 'Sin guardar';
    clearTimeout(state.editor.timer);
    state.editor.timer = setTimeout(() => persist(false), 3500);
}

async function persist(manual) {
    if (!state.editor) return { ok: false };
    capture();
    const inv = state.editor.dossier.investigacion;
    const body = {
        titulo: inv.titulo,
        pais: inv.pais,
        ciudad: inv.ciudad,
        categoria: inv.categoria,
        fechaAcontecimiento: inv.fechaAcontecimiento,
        fechaPublicacionFuente: inv.fechaPublicacionFuente,
        prioridad: inv.prioridad,
        etiquetas: inv.etiquetas,
        observaciones: inv.observaciones,
        textoRecopilado: inv.textoRecopilado,
        autoguardado: !manual
    };
    if (EDITORIAL.has(inv.estado || 'borrador')) body.estado = inv.estado || 'borrador';
    const status = document.getElementById('save-status');
    if (status) status.textContent = 'Guardando…';
    let res;
    if (!inv._id) {
        if (!manual && !inv.titulo && !inv.textoRecopilado) {
            if (status) status.textContent = 'Borrador sin guardar';
            return { ok: false };
        }
        res = await api('/investigaciones', { method: 'POST', body });
        if (!res.ok) { toast(res.data.error, 'bad'); return { ok: false }; }
        state.editor.dossier = res.data;
        history.replaceState(null, '', `#/investigaciones/${res.data.investigacion._id}/${state.editor.tab}`);
        markNav();
    } else {
        res = await api(`/investigaciones/${inv._id}`, { method: 'PATCH', body });
        if (!res.ok) { toast(res.data.error, 'bad'); return { ok: false }; }
        state.editor.dossier.investigacion = res.data.investigacion;
    }
    state.editor.dirty = false;
    if (document.getElementById('editor-code')) {
        document.getElementById('editor-code').textContent = state.editor.dossier.investigacion.codigo;
        document.getElementById('editor-title').textContent = state.editor.dossier.investigacion.titulo || 'Nueva investigación';
    }
    if (status) status.textContent = manual ? 'Guardado' : 'Autoguardado';
    const dup = document.getElementById('dup');
    if (dup) {
        const alerts = state.editor.dossier.investigacion.alertasDuplicado || [];
        dup.innerHTML = alerts.length ? `<div class="alert">Posible duplicado: ${alerts.map((item) => `<a href="#/investigaciones/${item.id}">${esc(item.codigo)}</a>`).join(' · ')}</div>` : '';
    }
    return { ok: true, id: state.editor.dossier.investigacion._id };
}

async function ensureId() {
    if (state.editor.dossier.investigacion._id) return state.editor.dossier.investigacion._id;
    const saved = await persist(true);
    return saved.ok ? saved.id : null;
}

async function reloadDossier() {
    const id = state.editor && state.editor.dossier.investigacion._id;
    if (!id) return;
    const res = await api(`/investigaciones/${id}`);
    if (!res.ok) return toast(res.data.error, 'bad');
    state.editor.dossier = res.data;
    paintEditor();
}

function replaceById(list, item) {
    const index = list.findIndex((entry) => entry._id === item._id);
    if (index >= 0) list[index] = item;
}

function confirmText(title, message, expected, action) {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog"><h2>${esc(title)}</h2><p>${esc(message)}</p><input id="confirm-input"><div class="modal-actions"><button class="btn-quiet" type="button" id="confirm-cancel">Cancelar</button><button class="btn-primary" type="button" id="confirm-ok">Confirmar</button></div></div>`;
    document.body.appendChild(back);
    const close = () => back.remove();
    back.querySelector('#confirm-cancel').onclick = close;
    back.querySelector('#confirm-ok').onclick = async () => {
        if (back.querySelector('#confirm-input').value.trim() !== expected) return toast(`Escribí ${expected}`);
        close();
        await action();
    };
}

async function viewLibrary(query, generation) {
    const res = await api(`/biblioteca?${new URLSearchParams(query).toString()}`);
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<p class="kicker">Archivo</p><h1>Biblioteca</h1>
        <form class="filters" id="lib-filters">
            <select name="tipo"><option value="">Todo</option><option value="imagen">Imágenes</option><option value="video">Videos</option><option value="audio">Audios</option></select>
            <select name="pais">${selectOptions(state.catalogo.paises, query.get('pais'), 'País')}</select>
            <select name="categoria">${selectOptions(state.catalogo.categorias, query.get('categoria'), 'Categoría')}</select>
            <select name="derechos">${selectOptions(state.catalogo.derechos, query.get('derechos'), 'Derechos')}</select>
            <input name="autor" value="${esc(query.get('autor') || '')}" placeholder="Autor">
            <input name="fuente" value="${esc(query.get('fuente') || '')}" placeholder="Fuente">
            <button class="btn" type="submit">Filtrar</button>
        </form>
        <div class="media-grid">${res.data.items.map((item) => `<a class="media-card" href="#/investigaciones/${item.investigacionId}/imagenes">
            <div class="thumb" ${item.miniaturaRelativa ? `style="background-image:url('/working/api/archivos/${item._id}/miniatura')"` : ''}></div>
            <strong>${esc(item.nombreOriginal || 'Material')}</strong>
            <p class="note">${esc(item.tipo)} · ${esc(nombre('derechos', item.derechos))} · ${esc(item.autor || 'Sin autor')}</p>
        </a>`).join('') || '<p class="empty">La biblioteca está vacía.</p>'}</div>`;
    const form = document.getElementById('lib-filters');
    form.tipo.value = query.get('tipo') || '';
    form.onsubmit = (event) => {
        event.preventDefault();
        const next = new URLSearchParams();
        for (const [key, value] of new FormData(form).entries()) if (value) next.set(key, value);
        go(`/biblioteca?${next.toString()}`);
    };
}

async function viewCalendar(query, generation) {
    const now = new Date();
    const desde = query.get('desde') || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
    const res = await api(`/calendario?desde=${desde}&campo=${query.get('campo') || 'acontecimiento'}`);
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    const start = new Date(`${desde}T00:00:00.000Z`);
    const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const cells = [];
    for (let day = 1; day <= days; day += 1) {
        const key = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), day)).toISOString().slice(0, 10);
        const items = res.data.items.filter((item) => dayValue(item.fechaAcontecimiento || item.createdAt) === key);
        cells.push(`<div class="day"><strong>${day}</strong>${items.map((item) => `<a href="#/investigaciones/${item._id}">${esc(item.codigo)}</a>`).join('')}</div>`);
    }
    view.innerHTML = `<p class="kicker">Agenda</p><h1>Calendario</h1><div class="calendar">${cells.join('')}</div>`;
}

async function viewQueue(generation) {
    const res = await api('/cola');
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<p class="kicker">Producción</p><h1>Cola</h1><div class="table-wrap"><table><thead><tr><th>Código</th><th>Título</th><th>Estado</th><th>Prioridad</th></tr></thead><tbody>${res.data.items.map((item) => `<tr><td class="codigo"><a href="#/investigaciones/${item._id}/produccion">${esc(item.codigo)}</a></td><td>${esc(item.titulo)}</td><td>${pill(item.estado)}</td><td>${esc(nombre('prioridades', item.prioridad))}</td></tr>`).join('') || '<tr><td colspan="4">La cola está vacía.</td></tr>'}</tbody></table></div>`;
}

async function viewErrors(generation) {
    const res = await api('/errores');
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    const block = (title, rows) => `<section class="panel"><h2>${title}</h2>${rows.length ? rows.map((row) => `<p><a href="#/investigaciones/${row.investigacionId || ''}">${esc(row.error || row.errorSincronizacion || row.estado)}</a> <span class="faint">${esc(when(row.updatedAt || row.ultimaActualizacion))}</span></p>`).join('') : '<p class="empty">Sin errores.</p>'}</section>`;
    view.innerHTML = `<p class="kicker">Control</p><h1>Errores</h1>${block('Producción', res.data.producciones)}${block('Edición', res.data.ediciones)}${block('YouTube', res.data.youtube)}`;
}

async function viewActivity(generation) {
    const res = await api('/actividad');
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<p class="kicker">Registro</p><h1>Actividad</h1><div class="cards">${res.data.items.map((item) => `<article class="card"><strong>${esc(item.accion)}</strong><p class="note">${esc(item.detalle || '')} · ${esc(item.actor || '')} · ${esc(when(item.createdAt))}</p></article>`).join('') || '<p class="empty">Sin movimientos.</p>'}</div>`;
}

async function viewNotifications(generation) {
    const res = await api('/notificaciones');
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<div class="page-head"><div><p class="kicker">Avisos</p><h1>Notificaciones</h1></div><button class="btn" id="read-all" type="button">Marcar leídas</button></div>
        <div class="cards">${res.data.items.map((item) => `<article class="card"><strong>${esc(item.titulo)}</strong><p>${esc(item.detalle || '')}</p><p class="note">${esc(when(item.createdAt))} ${item.leidaEn ? '· leída' : '· nueva'}</p>${item.investigacionId ? `<a href="#/investigaciones/${item.investigacionId}">Abrir</a>` : ''}</article>`).join('') || '<p class="empty">No hay notificaciones.</p>'}</div>`;
    document.getElementById('read-all').onclick = async () => {
        await api('/notificaciones/leidas', { method: 'POST', body: { todas: true } });
        refreshBell();
        go('/notificaciones');
    };
}

async function viewProfit(query, generation) {
    const orden = query.get('orden') || 'ingresos';
    const res = await api(`/rentabilidad?orden=${encodeURIComponent(orden)}`);
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    const sorts = [['ingresos', 'Más ingresos'], ['vistas', 'Más visualizaciones'], ['rpm', 'Mejor RPM'], ['reciente', 'Mejor rendimiento reciente'], ['videos', 'Más videos']];
    view.innerHTML = `<p class="kicker">Negocio</p><h1>Rentabilidad</h1>
        <div class="filters">${sorts.map(([id, label]) => `<a class="btn ${id === orden ? 'btn-primary' : ''}" href="#/rentabilidad?orden=${id}">${label}</a>`).join('')}</div>
        <div class="table-wrap"><table><thead><tr><th>Expediente</th><th>Videos</th><th>Vistas</th><th>Ingresos</th><th>RPM</th><th>7 días</th><th>28 días</th><th>Mejor canal</th></tr></thead><tbody>
        ${res.data.items.map((item) => `<tr><td><a href="#/investigaciones/${item.id}/estadisticas">${esc(item.codigo)}</a><div>${esc(item.titulo)}</div></td><td>${esc(num(item.videosPublicados))}</td><td>${esc(num(item.visualizaciones))}</td><td>${esc(money(item.ingresosEstimados))}</td><td>${item.rpm == null ? '—' : esc(Number(item.rpm).toFixed(2))}</td><td>${esc(money(item.ingresos7))}</td><td>${esc(money(item.ingresos28))}</td><td>${esc(item.mejorCanal || '—')}</td></tr>`).join('') || '<tr><td colspan="8">Todavía no hay videos con ingresos atribuibles.</td></tr>'}
        </tbody></table></div>`;
}

async function viewDuplicates(generation) {
    const res = await api('/duplicados');
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<p class="kicker">Control</p><h1>Posibles duplicados</h1>
        <div class="cards">${res.data.pares.map((pair) => `<article class="card"><a href="#/investigaciones/${pair.a._id}">${esc(pair.a.codigo)}</a> y <a href="#/investigaciones/${pair.b._id}">${esc(pair.b.codigo)}</a><p>${esc(pair.motivo)} · ${esc(pair.puntaje)}</p></article>`).join('') || '<p class="empty">No se detectaron títulos parecidos.</p>'}
        <h2>URLs repetidas</h2>${res.data.urls.map((item) => `<p>${esc(item._id)} · ${item.n} usos</p>`).join('') || '<p class="empty">No hay URLs repetidas.</p>'}</div>`;
}

async function viewSettings(generation) {
    const [health, users, backups] = await Promise.all([api('/salud'), api('/usuarios'), api('/respaldo')]);
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!health.ok) { view.innerHTML = `<p class="empty">${esc(health.data.error)}</p>`; return; }
    const h = health.data;
    view.innerHTML = `<p class="kicker">Sistema</p><h1>Respaldo y permisos</h1>
        <section class="panel"><h2>Estado real</h2>
            <p>FFmpeg: ${h.ffmpeg ? 'disponible' : 'no está instalado'}</p>
            <p>Gemini: ${h.gemini.configurado ? `${h.gemini.cuentas} cuentas` : 'sin claves GEMINI_API_KEY'}</p>
            <p>URL pública: ${h.basePublica ? 'configurada' : 'se usa el dominio de la visita, o falta WORKING_PUBLIC_BASE_URL'}</p>
            <p>YouTube: ${h.youtube.map((item) => `${esc(item.nombre)} ${item.token ? 'con token' : 'sin token'}`).join(' · ')}</p>
            <p>Telegram: ${h.telegram.configurado ? 'configurado' : `preparado, faltan ${esc(h.telegram.faltan.join(', '))}`}</p>
            <p>Correo: ${h.correo.configurado ? 'declarado, el envío SMTP queda para una próxima versión' : `preparado, faltan ${esc(h.correo.faltan.join(', '))}`}</p>
        </section>
        <section class="panel" style="margin-top:16px"><h2>Respaldo de metadatos</h2>
            <button class="btn-primary" id="backup" type="button">Crear respaldo</button>
            <div>${(backups.data.archivos || []).map((name) => `<p><a href="/working/api/respaldo?archivo=${encodeURIComponent(name)}">${esc(name)}</a></p>`).join('') || '<p class="empty">No hay respaldos.</p>'}</div>
        </section>
        <section class="panel" style="margin-top:16px"><h2>Futuros usuarios</h2>
            <p class="note">Hoy entra el administrador con la clave del servidor. Desde acá se pueden crear investigadores para más adelante.</p>
            <form id="user-form" class="grid-2">
                <label class="field"><span>Nombre</span><input name="nombre" required></label>
                <label class="field"><span>Correo</span><input name="email" type="email" required></label>
                <label class="field"><span>Clave</span><input name="password" type="password" minlength="10" required></label>
                <label class="field"><span>Rol</span><select name="rol"><option value="investigador">Investigador</option><option value="admin">Administrador</option></select></label>
                <div class="field"><button class="btn" type="submit">Crear usuario</button></div>
            </form>
            <div>${(users.data.items || []).map((user) => `<p>${esc(user.nombre)} · ${esc(user.email)} · ${esc(user.rol)} ${user.activo ? '' : '· inactivo'}</p>`).join('') || '<p class="empty">Todavía no hay usuarios creados.</p>'}</div>
        </section>`;
    document.getElementById('backup').onclick = async () => {
        const res = await api('/respaldo', { method: 'POST', body: {} });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast('Respaldo creado');
        go('/ajustes');
    };
    document.getElementById('user-form').onsubmit = async (event) => {
        event.preventDefault();
        const res = await api('/usuarios', { method: 'POST', body: Object.fromEntries(new FormData(event.target).entries()) });
        if (!res.ok) return toast(res.data.error, 'bad');
        toast('Usuario creado');
        go('/ajustes');
    };
}

async function viewSearch(query, generation) {
    const q = query.get('q') || '';
    const res = await api(`/buscar?q=${encodeURIComponent(q)}`);
    if (!alive(generation)) return;
    const view = document.getElementById('view');
    if (!res.ok) { view.innerHTML = `<p class="empty">${esc(res.data.error)}</p>`; return; }
    view.innerHTML = `<p class="kicker">Búsqueda</p><h1>${esc(q || 'Buscador')}</h1>
        <h2>Expedientes</h2>${res.data.investigaciones.map((item) => `<p><a href="#/investigaciones/${item._id}">${esc(item.codigo)} ${esc(item.titulo)}</a></p>`).join('') || '<p class="empty">Sin expedientes.</p>'}
        <h2>Fuentes</h2>${res.data.fuentes.map((item) => `<p><a href="#/investigaciones/${item.investigacionId}/fuentes">${esc(item.medio || item.titulo || item.url)}</a></p>`).join('') || '<p class="empty">Sin fuentes.</p>'}
        <h2>Archivos</h2>${res.data.archivos.map((item) => `<p><a href="#/investigaciones/${item.investigacionId}">${esc(item.nombreOriginal || item.descripcion || item.tipo)}</a></p>`).join('') || '<p class="empty">Sin archivos.</p>'}`;
}

async function refreshBell() {
    if (!state.actor) return;
    const res = await api('/notificaciones');
    const bell = document.getElementById('bell');
    const count = document.getElementById('bell-count');
    if (!bell || !res.ok) return;
    bell.classList.toggle('has', res.data.noLeidas > 0);
    if (count) count.textContent = res.data.noLeidas > 9 ? '9+' : String(res.data.noLeidas || '');
}

document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && state.editor) {
        event.preventDefault();
        persist(true);
    }
});

window.addEventListener('hashchange', () => { if (state.actor) route(); });
boot();
