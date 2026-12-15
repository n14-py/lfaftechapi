process.env.NL2_WORKER = '0';
process.env.NL2_GROK_TOKEN = 'token-grok-prueba';
process.env.NL2_ADMIN_TOKEN = 'token-admin-prueba';
process.env.ADMIN_API_KEY = 'token-admin-prueba';
process.env.NL2_SESSION_SECRET = 'secreto-de-prueba-nl2';
process.env.NL2_MIN_IMAGES = '1';
process.env.NL2_MIN_VIDEOS = '1';
process.env.NL2_MIN_SCORE = '45';
process.env.NL2_AUTO_EDITORIAL = '1';
process.env.NL2_REQUIRE_R2 = '1';
process.env.NOTICIAS_LAT_PIPELINE = 'v2';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

const { clusterMentions } = require('../noticiaslat/cluster');
const { scoreEvent } = require('../noticiaslat/score');
const { decideCircuit } = require('../noticiaslat/feeds');
const { canTransition } = require('../noticiaslat/states');
const { extractArticle } = require('../noticiaslat/html');
const { validateMetadata, normalizeZipPath } = require('../noticiaslat/metadata');
const { buildPackage } = require('../noticiaslat/tts');
const { validateEditorial } = require('../noticiaslat/editorial');
const { legacyEditorialEnabled } = require('../noticiaslat/mode');
const { words } = require('../noticiaslat/text');
const { extractZip } = require('../noticiaslat/zip');

const DESC = 'Fotografía de una avenida de Asunción con agua acumulada sobre la calzada y vehículos avanzando despacio después de las lluvias intensas.';

function floodMentions() {
    const now = new Date();
    return [
        {
            kind: 'article', platform: 'rss', country: 'py',
            title: 'Fuertes lluvias provocan inundaciones en distintos sectores de Asunción',
            url: 'https://www.abc.com.py/nota-inundacion',
            outlet: 'ABC Color',
            publishedAt: now,
            summary: 'Las lluvias dejaron agua acumulada en varias avenidas de Asunción y demoras para circular durante la mañana.',
            image: 'https://example.com/portada.jpg'
        },
        {
            kind: 'article', platform: 'gdelt', country: 'py',
            title: 'Inundaciones en Asunción dejan calles anegadas tras intensas lluvias',
            url: 'https://www.ultimahora.com/nota-inundacion',
            outlet: 'Última Hora',
            publishedAt: now,
            summary: 'Medios locales describen calles anegadas en Asunción después de las precipitaciones de la madrugada.'
        },
        {
            kind: 'article', platform: 'rss', country: 'py',
            title: 'Lluvias causan inundaciones en varios barrios de Asunción',
            url: 'https://www.lanacion.com.py/nota-inundacion',
            outlet: 'La Nación',
            publishedAt: now,
            summary: 'Vecinos de Asunción reportan acumulación de agua en barrios y avenidas luego de las lluvias.'
        },
        {
            kind: 'signal', platform: 'trends', country: 'py',
            title: 'inundaciones Asunción',
            publishedAt: now,
            summary: ''
        },
        {
            kind: 'article', platform: 'rss', country: 'ar',
            title: 'Messi anota un doblete en la final del Mundial',
            url: 'https://www.example.com/messi-final',
            outlet: 'Diario Deportivo',
            publishedAt: now,
            summary: 'Messi convirtió dos goles en la final y el estadio cerró la noche con el equipo campeón.'
        }
    ];
}

function testDomain() {
    const clusters = clusterMentions(floodMentions());
    assert.strictEqual(clusters.length, 2, `se esperaban 2 acontecimientos y hubo ${clusters.length}`);
    const flood = clusters.find((item) => /asuncion|inund/i.test(item.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
    assert.ok(flood);
    assert.strictEqual(flood.country, 'py');
    assert.strictEqual(flood.mentions.filter((item) => item.kind !== 'signal' && item.url).length >= 3, true);

    const scored = scoreEvent({ mentions: flood.mentions, now: new Date(), configured: { trends: true, youtube: false, x: false, tiktok: false } });
    const sum = Object.values(scored.breakdown).reduce((total, value) => total + value, 0);
    assert.strictEqual(sum, scored.total);
    assert.ok(scored.total >= 70, `puntaje ${scored.total} ${JSON.stringify(scored.breakdown)}`);
    assert.strictEqual(scored.band, 'auto');
    assert.ok(scored.notes.difusionRedes.includes('no están configurados'));
    assert.strictEqual(scored.breakdown.tendenciaBusqueda > 0, true);
    const messiOnly = scoreEvent({
        mentions: floodMentions().filter((item) => /Messi/.test(item.title)),
        now: new Date(),
        configured: { trends: true }
    });
    assert.ok(messiOnly.total < 55, `Messi no debía acercarse al umbral: ${messiOnly.total}`);
    assert.strictEqual(messiOnly.band, 'bajo');
    const quake = scoreEvent({
        mentions: [{
            kind: 'article', platform: 'rss', country: 'cl',
            title: 'Terremoto de magnitud 7 se siente en el norte de Chile',
            url: 'https://www.emol.com/terremoto',
            outlet: 'Emol',
            publishedAt: new Date(),
            summary: 'Un sismo fuerte se sintió en varias ciudades del norte de Chile durante la madrugada y las autoridades comenzaron a revisar daños.'
        }],
        now: new Date(),
        configured: {}
    });
    assert.ok(quake.total >= 55 && quake.total < 70, `el sismo de una sola fuente debía quedar en evaluación: ${quake.total}`);
    assert.strictEqual(quake.band, 'evaluacion');
    const repeated = scoreEvent({
        mentions: [
            { kind: 'article', title: 'Una portada repetida en el mismo medio sobre la lluvia', url: 'https://www.infobae.com/a', outlet: 'Infobae', country: 'ar', publishedAt: new Date(), summary: 'La misma nota del mismo medio repetida en otra sección no debe sumar como otro medio.' },
            { kind: 'article', title: 'Una portada repetida en el mismo medio sobre la lluvia', url: 'https://www.infobae.com/b', outlet: 'infobae.com', country: 'ar', publishedAt: new Date(), summary: 'Otra URL del mismo medio sigue siendo una sola fuente periodística y no multiplica el puntaje.' }
        ],
        now: new Date(),
        configured: {}
    });
    assert.ok(repeated.notes.fuentesPeriodisticas.startsWith('1 medio'), repeated.notes.fuentesPeriodisticas);
    assert.strictEqual(decideCircuit(1, 404, { circuitFailures: 3, circuitCooldownMs: 1000 }), 0);
    assert.ok(decideCircuit(2, 404, { circuitFailures: 3, circuitCooldownMs: 1000 }) >= 1000);

    assert.strictEqual(canTransition('PENDING_GROK', 'GROK_WORKING'), true);
    assert.strictEqual(canTransition('PUBLISHED', 'GROK_WORKING'), false);
    assert.strictEqual(canTransition('TTS_READY', 'PENDING_GROK'), true);
    assert.throws(() => normalizeZipPath('../secreto.txt'), /no permitida/);
    assert.throws(() => normalizeZipPath('/etc/passwd'), /no permitida/);

    const html = `<html><head>
        <meta property="og:title" content="Fuertes lluvias provocan inundaciones en distintos sectores de Asunción">
        <meta property="og:image" content="https://example.com/portada.jpg">
        <meta property="og:site_name" content="ABC Color">
        <meta property="article:published_time" content="2026-12-15T10:00:00Z">
        </head><body><article>
        <p>Las lluvias de esta madrugada dejaron agua acumulada en varias avenidas de Asunción y demoraron el tránsito durante la mañana en distintos barrios.</p>
        <p>Los medios coinciden en que las calles principales quedaron con agua sobre la calzada y que los vehículos avanzaron con dificultad hasta media mañana.</p>
        <p>No hay en estos artículos un parte oficial con evacuados. La redacción solo puede sostener lo que los tres medios describen sobre la circulación.</p>
        <p class="related">Leé también otra nota recomendada que no pertenece al cuerpo y tiene que salir del texto limpio de la extracción.</p>
        </article><aside class="newsletter"><p>Suscribite al newsletter para recibir alertas y publicidad del medio en tu correo cada mañana.</p></aside>
        </body></html>`;
    const extracted = extractArticle(html, 'https://www.abc.com.py/nota-inundacion');
    assert.ok(extracted.content.length >= 400, extracted.content);
    assert.strictEqual(extracted.content.includes('Leé también'), false);
    assert.strictEqual(extracted.content.includes('Suscribite'), false);
    assert.strictEqual(extracted.outlet, 'ABC Color');
    assert.strictEqual(extracted.image, 'https://example.com/portada.jpg');

    const badMeta = validateMetadata({ version: 1, news_id: 'NL2-2026-000001', research_agent: 'grok', investigation_status: 'completed', assets: [{ filename: '../x.jpg', type: 'image', description: DESC, rights_status: 'pending_verification' }] }, 'NL2-2026-000001');
    assert.strictEqual(badMeta.ok, false);
    const shortMeta = validateMetadata({ version: 1, news_id: 'NL2-2026-000001', research_agent: 'grok', investigation_status: 'completed', assets: [{ filename: 'fotos/foto1.jpg', type: 'image', description: 'lluvia', rights_status: 'pending_verification' }] }, 'NL2-2026-000001');
    assert.strictEqual(shortMeta.ok, false);

    const verdict = validateEditorial({
        titulo: 'Fuertes lluvias provocan inundaciones en distintos sectores de Asunción',
        cuerpo: 'Nota corta.',
        narracion: 'Nota corta.'
    }, { originalTitle: 'Fuertes lluvias provocan inundaciones en distintos sectores de Asunción', corpus: '', assets: [] });
    assert.strictEqual(verdict.ok, false);

    const pack = buildPackage({
        code: 'NL2-2026-000009',
        title: 'Título',
        narration: 'Primera frase del relato. Segunda frase del relato.',
        country: 'py',
        category: 'clima',
        assets: [{ type: 'image', filename: 'fotos/foto1.jpg', description: DESC, rightsStatus: 'pending_verification', publicUrl: 'https://cdn.example/foto1.jpg', r2Key: 'noticias-lat/2026/NL2-2026-000009/original/foto1.jpg' }]
    });
    assert.strictEqual(pack.version, 1);
    assert.strictEqual(pack.escenas.length, 1);
    assert.strictEqual(pack.escenas[0].url.includes('foto1.jpg'), true);
    assert.strictEqual(pack.duracion_objetivo_seg, 180);
    assert.ok(pack.escenas[0].fragmento_narracion);

    assert.strictEqual(legacyEditorialEnabled(), false);
    process.env.NOTICIAS_LAT_PIPELINE = 'legacy';
    assert.strictEqual(legacyEditorialEnabled(), true);
    process.env.NOTICIAS_LAT_PIPELINE = 'v2';

    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.ok(server.includes("app.use('/noticiaslat', noticiaslat.router)"));
    assert.ok(server.includes("app.use('/api', apiRoutes)"));
    assert.ok(server.includes('legacyEditorialEnabled()'));
    assert.ok(server.includes('syncShortsController.startShortsWorker()'));
    const sync = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'syncController.js'), 'utf8');
    assert.ok(sync.includes('legacyEditorialEnabled()'));
    assert.ok(sync.includes('_startLongVideoDispatcher()'));
    const gemini = fs.readFileSync(path.join(__dirname, '..', 'utils', 'geminiClient.js'), 'utf8');
    assert.ok(gemini.includes('exports.completarConReintentos'));
    assert.ok(gemini.includes('exports.generateArticleContent'));

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl2-zip-'));
    const badZip = path.join(dir, 'malo.zip');
    const py = spawnSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("../secreto.txt","no"); z.close()', badZip]);
    assert.strictEqual(py.status, 0, py.stderr && py.stderr.toString());
    return assert.rejects(extractZip(badZip, path.join(dir, 'out')), /no permitida|rechaz/);
}

function sentenceBank() {
    const sentence = 'La redacción confirma lo que ya está en el artículo original y describe el agua acumulada en las avenidas sin agregar cifras nuevas.';
    let body = '';
    while (words(body).length < 430) body = `${body} ${sentence}`.trim();
    assert.ok(words(body).length >= 280 && words(body).length <= 760, `palabras ${words(body).length}`);
    return body;
}

function writeZip(dest, code) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nl2-src-'));
    fs.mkdirSync(path.join(root, 'fotos'));
    fs.mkdirSync(path.join(root, 'videos'));
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    const mp4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(32)]);
    fs.writeFileSync(path.join(root, 'fotos', 'foto1.jpg'), jpeg);
    fs.writeFileSync(path.join(root, 'videos', 'video1.mp4'), mp4);
    fs.writeFileSync(path.join(root, 'metadata.json'), JSON.stringify({
        version: 1,
        news_id: code,
        research_agent: 'grok',
        investigation_status: 'completed',
        event_summary: 'Los medios describen agua acumulada en avenidas de Asunción. No hay un parte con evacuados.',
        confirmed: ['Calles con agua acumulada en Asunción.'],
        unconfirmed: [],
        assets: [
            { filename: 'fotos/foto1.jpg', type: 'image', description: DESC, source_url: 'https://www.abc.com.py/nota-inundacion', source_name: 'ABC Color', published_at: null, location: 'Asunción, Paraguay', location_verified: false, rights_status: 'pending_verification', illustrative: false, archive: false },
            { filename: 'videos/video1.mp4', type: 'video', description: 'Grabación que muestra vehículos circulando despacio por una calle de Asunción con agua sobre la calzada después de las lluvias.', source_url: 'https://www.abc.com.py/nota-inundacion', source_name: 'ABC Color', published_at: null, location: 'Asunción, Paraguay', location_verified: false, rights_status: 'pending_verification', illustrative: false, archive: false }
        ]
    }));
    fs.writeFileSync(path.join(root, 'investigacion.json'), JSON.stringify({ notas: ['Coinciden tres medios. No hay cifra oficial.'] }));
    const script = `
import os, sys, zipfile
root, dest = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for current, dirs, files in os.walk(root):
        for name in files:
            full = os.path.join(current, name)
            archive.write(full, os.path.relpath(full, root))
`;
    const result = spawnSync('python3', ['-c', script, root, dest]);
    assert.strictEqual(result.status, 0, result.stderr && result.stderr.toString());
    return dest;
}

async function memoryUri() {
    if (process.env.MONGODB_URI_TEST) return { uri: process.env.MONGODB_URI_TEST, async stop() {} };
    try {
        const { MongoMemoryServer } = require('mongodb-memory-server');
        const server = await MongoMemoryServer.create();
        return { uri: server.getUri(), async stop() { await server.stop(); } };
    } catch (error) {
        console.log(`Integración HTTP de Noticias.lat 2.0 omitida: ${error.message}`);
        return null;
    }
}

async function testHttp() {
    const mongo = await memoryUri();
    if (!mongo) return;
    const mongoose = require('mongoose');
    await mongoose.connect(mongo.uri);
    const { applyMentions } = require('../noticiaslat/radar');
    const { tick } = require('../noticiaslat/pipeline');
    const { setFetchForTests, setImageForTests } = require('../noticiaslat/extract');
    const { setCompletarForTests } = require('../noticiaslat/editorial');
    const { setSummaryForTests } = require('../noticiaslat/publish');
    const { setStoreForTests } = require('../noticiaslat/r2');
    const { Event } = require('../noticiaslat/models');
    const Article = require('../models/article');
    const noticiaslat = require('../noticiaslat');

    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    setImageForTests(async () => ({ data: jpeg, headers: { 'content-type': 'image/jpeg' } }));
    setStoreForTests(async ({ key }) => ({ key, url: `https://cdn.test/${key}`, storage: 'r2' }));
    setFetchForTests(async () => `<html><head>
        <meta property="og:title" content="Fuertes lluvias provocan inundaciones en distintos sectores de Asunción">
        <meta property="og:image" content="https://example.com/portada.jpg">
        <meta property="og:site_name" content="ABC Color">
        <meta property="article:published_time" content="2026-12-15T10:00:00Z">
        </head><body><article>
        <p>Las lluvias de esta madrugada dejaron agua acumulada en varias avenidas de Asunción y demoraron el tránsito durante la mañana en distintos barrios.</p>
        <p>Los medios coinciden en que las calles principales quedaron con agua sobre la calzada y que los vehículos avanzaron con dificultad hasta media mañana.</p>
        <p>No hay en estos artículos un parte oficial con evacuados. La redacción solo puede sostener lo que los tres medios describen sobre la circulación.</p>
        <p class="related">Leé también otra nota recomendada que no pertenece al cuerpo y tiene que salir del texto limpio de la extracción.</p>
        </article></body></html>`);
    const narracion = sentenceBank();
    let editorialCalls = 0;
    setCompletarForTests(async () => {
        editorialCalls += 1;
        return JSON.stringify({
            titulo: 'El agua frena el tránsito en varias avenidas de Asunción',
            cuerpo: narracion,
            narracion
        });
    });
    setSummaryForTests(async () => 'Las lluvias dejaron agua acumulada en avenidas de Asunción.');

    const ingested = await applyMentions(floodMentions(), { configured: { trends: true } });
    assert.strictEqual(ingested.selected, 1, JSON.stringify(ingested));
    await tick();
    assert.strictEqual(editorialCalls, 0);
    assert.strictEqual(await Article.countDocuments(), 0);
    const ready = await Event.findOne({ state: 'PENDING_GROK' });
    assert.ok(ready, 'la inundación no quedó pendiente para Grok');
    assert.ok(ready.article.content.length >= 400);
    assert.strictEqual(ready.article.content.includes('Leé también'), false);
    assert.strictEqual(ready.article.outlet, 'ABC Color');
    const messi = await Event.findOne({ title: /Messi/ });
    assert.strictEqual(messi.state, 'PENDING_SELECTION');

    const app = express();
    app.use('/noticiaslat', express.json({ limit: '2mb' }));
    app.use('/noticiaslat', noticiaslat.router);
    const server = await new Promise((resolve) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const jar = {};
    async function call(urlPath, options) {
        const opts = options || {};
        const headers = Object.assign({}, opts.headers || {});
        const cookie = Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ');
        if (cookie) headers.cookie = cookie;
        let body = opts.body;
        if (body && !(body instanceof FormData) && !Buffer.isBuffer(body)) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        const response = await fetch(base + urlPath, { method: opts.method || 'GET', headers, body });
        const setCookie = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
        setCookie.forEach((raw) => {
            const pair = raw.split(';')[0];
            const eq = pair.indexOf('=');
            jar[pair.slice(0, eq)] = pair.slice(eq + 1);
        });
        const text = await response.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (error) { data = text; }
        return { status: response.status, data, text };
    }

    const salud = await call('/noticiaslat/api/salud');
    assert.strictEqual(salud.status, 200);
    assert.strictEqual(salud.data.pipeline, 'v2');
    assert.strictEqual(salud.data.grokConfigurado, true);
    assert.strictEqual(JSON.stringify(salud.data).includes('token-grok'), false);
    const page = await call('/noticiaslat/');
    assert.strictEqual(page.status, 200);
    assert.ok(page.text.includes('Investigación audiovisual'));
    const denied = await call('/noticiaslat/api/grok/noticias');
    assert.strictEqual(denied.status, 401);
    const login = await call('/noticiaslat/api/grok/sesion', { method: 'POST', body: { token: 'token-grok-prueba' } });
    assert.strictEqual(login.status, 200, JSON.stringify(login.data));
    const list = await call('/noticiaslat/api/grok/noticias');
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.data.noticias.length, 1);
    const id = list.data.noticias[0].id;
    const detail = await call('/noticiaslat/api/grok/noticias/' + id);
    assert.ok(detail.data.noticia.article.content.includes('avenidas de Asunción'));
    assert.ok(detail.data.fuentes.length >= 3);
    const claim = await call('/noticiaslat/api/grok/noticias/' + id + '/reclamar', { method: 'POST', body: {} });
    assert.strictEqual(claim.status, 200, JSON.stringify(claim.data));
    const again = await call('/noticiaslat/api/grok/noticias/' + id + '/reclamar', { method: 'POST', body: {} });
    assert.strictEqual(again.status, 409);

    const zipPath = writeZip(path.join(os.tmpdir(), `nl2-${ready.code}.zip`), ready.code);
    const form = new FormData();
    form.append('archivo', new Blob([fs.readFileSync(zipPath)]), 'noticia.zip');
    const uploaded = await call('/noticiaslat/api/grok/noticias/' + id + '/material', { method: 'POST', body: form });
    assert.strictEqual(uploaded.status, 200, JSON.stringify(uploaded.data));
    assert.strictEqual(uploaded.data.materiales, 2);

    await tick();
    assert.strictEqual(editorialCalls, 1);
    const finished = await Event.findById(id);
    assert.strictEqual(finished.state, 'TTS_READY', `${finished.state} ${(finished.fallos || []).map((item) => item.message).join(' | ')}`);
    const article = await Article.findById(finished.articleId);
    assert.ok(article);
    assert.strictEqual(article.titulo, 'El agua frena el tránsito en varias avenidas de Asunción');
    assert.strictEqual(article.sitio, 'noticias.lat');
    assert.strictEqual(article.pais, 'py');
    assert.strictEqual(article.nl2Codigo, ready.code);
    assert.strictEqual(article.videoProcessingStatus, 'tts_ready');
    assert.strictEqual(article.articuloGenerado.includes('Fuentes'), false);
    assert.ok(article.imagen.startsWith('https://cdn.test/noticias-lat/'));
    const before = await Article.countDocuments();
    await tick();
    assert.strictEqual(await Article.countDocuments(), before);

    const adminLogin = await call('/noticiaslat/api/admin/sesion', { method: 'POST', body: { token: 'token-admin-prueba' } });
    assert.strictEqual(adminLogin.status, 200);
    const pack = await call('/noticiaslat/api/produccion/' + ready.code);
    assert.strictEqual(pack.status, 200, JSON.stringify(pack.data));
    assert.strictEqual(pack.data.article_id, String(article._id));
    assert.strictEqual(pack.data.escenas.length, 2);
    assert.ok(pack.data.escenas.every((scene) => scene.fragmento_narracion && scene.r2_key));
    const board = await call('/noticiaslat/api/admin/tablero');
    assert.strictEqual(board.status, 200);
    assert.ok(board.data.counts.TTS_READY >= 1);
    const discarded = await call('/noticiaslat/api/admin/noticias/' + messi._id + '/accion', {
        method: 'POST',
        body: { accion: 'descartar', motivo: 'No entra en la edición de hoy.' }
    });
    assert.strictEqual(discarded.status, 200, JSON.stringify(discarded.data));
    assert.strictEqual(discarded.data.noticia.state, 'DISCARDED');

    server.close();
    await mongoose.disconnect();
    await mongo.stop();
}

testDomain()
    .then(() => testHttp())
    .then(() => console.log('Noticias.lat 2.0: pruebas listas.'))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
