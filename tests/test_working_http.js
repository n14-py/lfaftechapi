const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');

async function memoryUri() {
    if (process.env.MONGODB_URI_TEST) return { uri: process.env.MONGODB_URI_TEST, stop() {} };
    try {
        const { MongoMemoryServer } = require('mongodb-memory-server');
        const server = await MongoMemoryServer.create();
        return { uri: server.getUri(), async stop() { await server.stop(); } };
    } catch (error) {
        console.log(`Integración HTTP omitida: ${error.message}`);
        return null;
    }
}

async function run() {
    const mongo = await memoryUri();
    if (!mongo) return;
    const mongoose = require('mongoose');
    await mongoose.connect(mongo.uri);
    const working = require('../working');
    const { setRedactorForTests } = require('../working/services/production');
    setRedactorForTests(async ({ titulo, cuerpo }) => ({
        titulo: `Versión de Noticias LAT: ${titulo}`,
        cuerpo: `La redacción de Noticias LAT cuenta el caso.\n\n${cuerpo}\n\nFuentes\n1. No debe publicarse.\n\nImágenes\n1. No debe publicarse.\n\nVideos\n1. No debe publicarse.`,
        resumen: 'Resumen de la versión publicada.'
    }));
    const { setGeneratorForTests } = require('../working/services/ai');
    const Article = require('../models/article');
    setGeneratorForTests(async () => JSON.stringify({
        hechosConfirmados: ['El puente de Asunción quedó cortado el martes.'],
        afirmacionesNoVerificadas: ['Un testimonio habla de demoras, sin parte oficial.'],
        contradicciones: [],
        informacionFaltante: ['Falta el comunicado municipal.'],
        entidades: { fechas: ['martes'], nombres: [], lugares: ['Asunción'], cifras: [] },
        resumen: 'Un puente de Asunción quedó cortado y el tránsito fue desviado.',
        tituloPropuesto: 'Cortan un puente en Asunción y desvían el tránsito',
        noticiaOriginal: 'El puente de prueba quedó cortado el martes según la única fuente cargada en el expediente. La redacción no agrega heridos ni cifras que no estén en ese material. El tránsito fue desviado por calles laterales mientras el municipio no emitió un parte.',
        guionNarracion: 'El puente sigue cortado y el tránsito fue desviado.',
        imagenesRecomendadas: [],
        fragmentosRecomendados: [],
        materialIrrelevante: [],
        instruccionesProduccion: 'Usar solamente la fotografía marcada como autorizada.',
        alertasFuentes: ['Hay una sola fuente.']
    }));

    const app = express();
    app.use('/working', express.json({ limit: '2mb' }));
    app.use('/working', working.router);
    const server = await new Promise((resolve) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    process.env.WORKING_PUBLIC_BASE_URL = base;
    let cookie = '';

    async function call(urlPath, options) {
        const opts = options || {};
        const headers = Object.assign({ 'x-working-request': '1' }, opts.headers || {});
        if (cookie) headers.cookie = cookie;
        let body = opts.body;
        if (body && !(body instanceof FormData) && typeof body !== 'string') {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        const response = await fetch(base + urlPath, { method: opts.method || 'GET', headers, body });
        const setCookie = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
        const rawCookie = setCookie[0] || response.headers.get('set-cookie') || '';
        const match = /nlw_session=([^;]+)/.exec(rawCookie);
        if (match) cookie = `nlw_session=${match[1]}`;
        const text = await response.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (error) { data = text; }
        return { status: response.status, data, text, type: response.headers.get('content-type') || '' };
    }

    const page = await call('/working/');
    assert.strictEqual(page.status, 200);
    assert.strictEqual(page.text.includes('Noticias LAT Working'), true);
    const script = await call('/working/estaticos/app.js');
    assert.strictEqual(script.status, 200);
    assert.strictEqual(script.text.includes('>Enviar<'), true);
    assert.strictEqual(script.text.includes('Sin sonido, solo de apoyo'), true);
    assert.strictEqual(script.text.includes('Reproducir completo, con su audio'), true);
    assert.strictEqual(script.text.includes('id="run-ai"'), false);

    const denied = await call('/working/api/tablero');
    assert.strictEqual(denied.status, 401);
    const badLogin = await call('/working/api/sesion', { method: 'POST', body: { password: 'no' } });
    assert.strictEqual(badLogin.status, 401);
    const login = await call('/working/api/sesion', { method: 'POST', body: { password: 'clave-de-prueba-working' } });
    assert.strictEqual(login.status, 200, JSON.stringify(login.data));

    const created = await call('/working/api/investigaciones', {
        method: 'POST',
        body: {
            titulo: 'Puente cortado en Asunción',
            pais: 'paraguay',
            ciudad: 'Asunción',
            categoria: 'sociedad',
            prioridad: 'alta',
            etiquetas: ['puente', 'transito'],
            textoRecopilado: 'El puente de prueba quedó cortado el martes. Los vecinos describen desvíos, pero no hay un parte oficial con heridos ni con una cifra de vehículos.',
            observaciones: 'Falta el comunicado.'
        }
    });
    assert.strictEqual(created.status, 201, JSON.stringify(created.data));
    const id = created.data.investigacion._id;
    const code = created.data.investigacion.codigo;
    assert.strictEqual(/^NL-WRK-\d{4}-\d{6}$/.test(code), true);

    const pasted = 'El puente de prueba quedó cortado el martes.\n\nSegundo párrafo pegado por el editor, con el testimonio de una vecina que vio el desvío y nada más.';
    const saved = await call(`/working/api/investigaciones/${id}`, {
        method: 'PATCH',
        body: { textoRecopilado: pasted, autoguardado: true }
    });
    assert.strictEqual(saved.status, 200);
    assert.strictEqual(saved.data.investigacion.textoRecopilado, pasted);

    const sourceA = await call(`/working/api/investigaciones/${id}/fuentes`, {
        method: 'POST',
        body: { medio: 'Diario de prueba', url: 'https://ejemplo.com/puente', titulo: 'Cortan el puente', fragmento: 'El tránsito fue desviado.', tipo: 'medio', marca: 'principal', verificacion: 'verificada' }
    });
    const sourceB = await call(`/working/api/investigaciones/${id}/fuentes`, {
        method: 'POST',
        body: { medio: 'Radio local', url: 'https://ejemplo.com/radio', fragmento: 'Una vecina habló de demoras.', tipo: 'otro', marca: 'secundaria', verificacion: 'pendiente' }
    });
    assert.strictEqual(sourceA.status, 201);
    assert.strictEqual(sourceB.status, 201);

    const blocked = await call('/working/api/metadatos', { method: 'POST', body: { url: 'http://169.254.169.254/latest/meta-data' } });
    assert.strictEqual(blocked.status, 400);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const imageForm = new FormData();
    imageForm.append('archivos', new Blob([png], { type: 'image/png' }), 'puente.png');
    const image = await call(`/working/api/investigaciones/${id}/archivos`, { method: 'POST', body: imageForm });
    assert.strictEqual(image.status, 201, JSON.stringify(image.data));
    const imageId = image.data.archivos[0].archivo._id;
    const rights = await call(`/working/api/archivos/${imageId}`, { method: 'PATCH', body: { derechos: 'autorizado', descripcion: 'Foto propia del puente', autor: 'Redacción', procedencia: 'Archivo propio' } });
    assert.strictEqual(rights.status, 200);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nlw-http-'));
    const videoPath = path.join(dir, 'toma.mp4');
    const made = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', videoPath], { encoding: 'utf8' });
    assert.strictEqual(made.status, 0, made.stderr);
    const videoForm = new FormData();
    videoForm.append('archivos', new Blob([fs.readFileSync(videoPath)], { type: 'video/mp4' }), 'toma.mp4');
    const video = await call(`/working/api/investigaciones/${id}/archivos`, { method: 'POST', body: videoForm });
    assert.strictEqual(video.status, 201, JSON.stringify(video.data));
    const videoId = video.data.archivos[0].archivo._id;
    const link = await call(`/working/api/investigaciones/${id}/enlaces`, {
        method: 'POST',
        body: { tipo: 'video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', descripcion: 'Referencia, no descargar', autor: 'Canal ajeno' }
    });
    assert.strictEqual(link.status, 201);
    assert.strictEqual(link.data.archivo.rutaRelativa, '');
    assert.strictEqual(link.data.archivo.derechos, 'solo_referencia');

    const clip = await call(`/working/api/archivos/${videoId}/fragmentos`, {
        method: 'POST',
        body: { inicio: 0.2, fin: 1.1, descripcion: 'Toma del corte', prioridad: 'alta', autorizacion: 'autorizado' }
    });
    assert.strictEqual(clip.status, 201);

    const originalHash = require('crypto').createHash('sha256').update(fs.readFileSync(videoPath)).digest('hex');
    const edit = await call(`/working/api/archivos/${videoId}/editar`, {
        method: 'POST',
        body: { inicio: 0.2, fin: 1.2, zoom: 1, aspecto: '16:9', rotacion: 0, silenciar: true }
    });
    assert.strictEqual(edit.status, 202, JSON.stringify(edit.data));
    let job = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const current = await call(`/working/api/trabajos/${edit.data.trabajo._id}`);
        job = current.data;
        if (job.estado === 'listo' || job.estado === 'error') break;
    }
    assert.strictEqual(job.estado, 'listo', job && job.error);
    const dossierBeforeAi = await call(`/working/api/investigaciones/${id}`);
    const storedVideo = dossierBeforeAi.data.archivos.find((item) => String(item._id) === String(videoId));
    assert.strictEqual(storedVideo.sha256, originalHash);
    assert.ok(dossierBeforeAi.data.archivos.some((item) => item.esDerivado));

    const ai = await call(`/working/api/investigaciones/${id}/ia`, { method: 'POST', body: {} });
    assert.strictEqual(ai.status, 200, JSON.stringify(ai.data));
    assert.strictEqual(ai.data.resultado.hechosConfirmados.length > 0, true);
    const afterAi = await call(`/working/api/investigaciones/${id}`);
    assert.strictEqual(afterAi.data.investigacion.textoRecopilado, pasted);
    assert.notStrictEqual(afterAi.data.ia.resultado.noticiaOriginal, pasted);

    const packageRes = await call(`/working/api/investigaciones/${id}/paquete`);
    assert.strictEqual(packageRes.data.fuentes.length, 2);
    assert.strictEqual(packageRes.data.textoRecopilado, pasted);
    assert.ok(packageRes.data.imagenes.length >= 1);
    assert.ok(packageRes.data.videos.length >= 2);

    const described = await call(`/working/api/archivos/${videoId}`, { method: 'PATCH', body: { descripcion: 'Toma del corte de tránsito' } });
    assert.strictEqual(described.status, 200);
    const sent = await call(`/working/api/investigaciones/${id}/produccion`, { method: 'POST', body: {} });
    assert.strictEqual(sent.status, 201, JSON.stringify(sent.data));
    assert.ok(sent.data.articleId);
    const article = await Article.findById(sent.data.articleId).lean();
    assert.strictEqual(article.videoProcessingStatus, 'pending');
    assert.strictEqual(article.sitio, 'noticias.lat');
    assert.strictEqual(article.categoria, 'general');
    assert.strictEqual(article.pais, 'py');
    assert.strictEqual(article.titulo, 'Versión de Noticias LAT: Puente cortado en Asunción');
    assert.strictEqual(article.prioridadCola, 1);
    assert.strictEqual(article.articuloGenerado.includes('La redacción de Noticias LAT cuenta el caso.'), true);
    assert.strictEqual(article.articuloGenerado.includes(pasted), true);
    assert.strictEqual(article.articuloGenerado.includes('Diario de prueba'), false);
    assert.strictEqual(article.articuloGenerado.includes('Imágenes'), false);
    assert.strictEqual(article.articuloGenerado.includes('Videos'), false);
    assert.strictEqual(article.articuloGenerado.includes('Toma del corte'), false);
    assert.strictEqual(article.descripcion.includes('Diario de prueba'), false);
    assert.strictEqual(article.aiSummary, 'Resumen de la versión publicada.');
    assert.strictEqual(article.articuloGenerado.trim().startsWith('{'), false);
    const { catalogoParaArticulo } = require('../working/services/materialEscenas');
    const { integrarMaterial } = require('../utils/materialEscenas');
    const catalogo = await catalogoParaArticulo(article._id, article.imagen);
    const foto = catalogo.find((item) => item.tipo === 'imagen' && !item.referencia);
    const toma = catalogo.find((item) => item.tipo === 'video' && !item.referencia);
    const referencia = catalogo.find((item) => item.referencia);
    assert.ok(foto && foto.url.includes('/uploads/working-public/'), JSON.stringify(catalogo));
    assert.ok(toma && toma.url.endsWith('.mp4'), JSON.stringify(catalogo));
    assert.ok(referencia && referencia.url.includes('youtube.com'));
    assert.strictEqual(catalogo.filter((item) => item.tipo === 'video' && !item.referencia).length, 1);
    const armado = integrarMaterial({
        scenes: [{ type: 'body', image_url: article.imagen, text: 'El puente sigue cortado y el tránsito fue desviado por las calles laterales de la zona.' }]
    }, catalogo, article.imagen);
    assert.ok(armado.scenes.some((escena) => escena.video_url === toma.url && escena.type === 'body' && escena.image_url));
    assert.strictEqual(armado.scenes.some((escena) => String(escena.video_url || '').includes('youtube.com')), false);
    const apiArticle = await Article.create({
        titulo: 'Noticia de la API',
        descripcion: 'Llegó por la API y no debe pasar adelante de la carga manual.',
        imagen: 'https://example.com/api.jpg',
        sitio: 'noticias.lat',
        categoria: 'general',
        articuloGenerado: 'Texto de una noticia automática que ya estaba en la cola.',
        enlaceOriginal: 'https://example.com/api-vieja',
        telegramPosted: false,
        videoProcessingStatus: 'pending'
    });
    await Article.updateOne({ _id: apiArticle._id }, { $set: { createdAt: new Date('2020-01-01T00:00:00.000Z') } });
    const ordered = await Article.find({ videoProcessingStatus: 'pending', telegramPosted: false }).sort({ prioridadCola: -1, createdAt: 1 }).lean();
    assert.strictEqual(String(ordered[0]._id), String(article._id));
    const duplicate = await call(`/working/api/investigaciones/${id}/produccion`, { method: 'POST', body: {} });
    assert.strictEqual(duplicate.status, 409);

    article.videoProcessingStatus = 'processing';
    await Article.updateOne({ _id: article._id }, { $set: { videoProcessingStatus: 'processing' } });
    let refreshed = await call('/working/api/produccion/actualizar', { method: 'POST', body: {} });
    assert.strictEqual(refreshed.status, 200);
    let production = await call(`/working/api/investigaciones/${id}/produccion`);
    assert.strictEqual(production.data.activa.estado, 'procesando');
    await Article.updateOne({ _id: article._id }, { $set: { videoProcessingStatus: 'failed' } });
    await call('/working/api/produccion/actualizar', { method: 'POST', body: {} });
    production = await call(`/working/api/investigaciones/${id}/produccion`);
    assert.strictEqual(production.data.activa.estado, 'error_generacion');
    await Article.updateOne({ _id: article._id }, { $set: { videoProcessingStatus: 'complete', youtubeId: 'abcdefghijk', videoUrl: 'https://cdn.ejemplo.com/video.mp4' } });
    await call('/working/api/produccion/actualizar', { method: 'POST', body: {} });
    production = await call(`/working/api/investigaciones/${id}/produccion`);
    assert.strictEqual(production.data.activa.estado, 'publicado');
    assert.strictEqual(production.data.activa.youtubeId, 'abcdefghijk');
    const finalDossier = await call(`/working/api/investigaciones/${id}`);
    assert.strictEqual(finalDossier.data.investigacion.textoRecopilado, pasted);
    assert.ok(finalDossier.data.youtube.some((item) => item.videoId === 'abcdefghijk'));
    assert.strictEqual(finalDossier.data.youtube.find((item) => item.videoId === 'abcdefghijk').ingresosEstimados, null);

    const manual = await call(`/working/api/investigaciones/${id}/youtube`, { method: 'POST', body: { videoId: 'https://youtu.be/jNQXAC9IVRw' } });
    assert.strictEqual(manual.status, 201);
    assert.strictEqual(manual.data.ingresosEstimados, null);
    assert.strictEqual(manual.data.vistas, null);

    const board = await call('/working/api/tablero');
    assert.strictEqual(board.status, 200);
    assert.ok(board.data.totales.investigaciones >= 1);
    assert.strictEqual(typeof board.data.totales.investigaciones, 'number');
    const profit = await call('/working/api/rentabilidad');
    assert.strictEqual(profit.status, 200);
    const own = profit.data.items.find((item) => item.codigo === code);
    assert.ok(own);
    assert.strictEqual(own.ingresosEstimados, null);

    const health = await call('/working/api/salud');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(JSON.stringify(health.data).includes('client_secret'), false);
    assert.strictEqual(JSON.stringify(health.data).includes('refresh_token'), false);

    const backup = await call('/working/api/respaldo', { method: 'POST', body: {} });
    assert.strictEqual(backup.status, 201);
    const exported = await call(`/working/api/investigaciones/${id}/exportar`);
    assert.strictEqual(exported.data.investigacion.textoRecopilado, pasted);
    assert.ok(exported.data.producciones.length >= 1);

    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
}

module.exports = { run };
