const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

process.env.NODE_ENV = 'test';
process.env.WORKING_POLLER = '0';
process.env.WORKING_ADMIN_PASSWORD = 'clave-de-prueba-working';
process.env.ADMIN_API_KEY = 'clave-de-prueba-working';

const domain = require('../working/domain');
const ssrf = require('../working/ssrf');
const security = require('../working/security');
const media = require('../working/mediaCheck');
const ffmpeg = require('../working/ffmpegPlan');
const { resultadoNoTocaExpediente } = domain;

async function testPure() {
    assert.strictEqual(ssrf.isPrivateAddress('127.0.0.1'), true);
    assert.strictEqual(ssrf.isPrivateAddress('10.1.2.3'), true);
    assert.strictEqual(ssrf.isPrivateAddress('192.168.1.9'), true);
    assert.strictEqual(ssrf.isPrivateAddress('172.16.0.1'), true);
    assert.strictEqual(ssrf.isPrivateAddress('169.254.169.254'), true);
    assert.strictEqual(ssrf.isPrivateAddress('8.8.8.8'), false);
    assert.strictEqual(ssrf.isPrivateAddress('::1'), true);
    assert.throws(() => ssrf.parsePublicUrl('http://127.0.0.1/secreto'), /no se puede consultar/);
    assert.throws(() => ssrf.parsePublicUrl('http://169.254.169.254/latest'), /no se puede consultar/);
    assert.throws(() => ssrf.parsePublicUrl('file:///etc/passwd'), /http o https/);
    assert.throws(() => ssrf.parsePublicUrl('http://localhost/admin'), /no se puede consultar/);
    assert.throws(() => ssrf.parsePublicUrl('http://example.com:8080/a'), /puertos 80 y 443/);
    assert.doesNotThrow(() => ssrf.parsePublicUrl('https://www.abc.com.py/nota'));

    await assert.rejects(() => ssrf.assertSafeUrl('https://example.com/nota', async () => [{ address: '10.0.0.8' }]));
    const allowed = await ssrf.assertSafeUrl('https://example.com/nota', async () => [{ address: '93.184.216.34' }]);
    assert.strictEqual(allowed.hostname, 'example.com');

    const tampered = 'aaaa.bbbb';
    assert.strictEqual(security.readSession(tampered, Date.now()), null);
    const token = security.signSession({ sub: 'admin', nombre: 'Administrador', rol: 'admin', origen: 'entorno' }, Date.now());
    const actor = security.readSession(token, Date.now());
    assert.strictEqual(actor.rol, 'admin');
    assert.strictEqual(security.readSession(token.slice(0, -2) + 'xx', Date.now()), null);
    assert.strictEqual(security.safeEqual('clave-de-prueba-working', 'clave-de-prueba-working'), true);
    assert.strictEqual(security.safeEqual('clave-de-prueba-working', 'otra'), false);

    assert.strictEqual(media.detect(Buffer.from('ID3' + 'x'.repeat(12))), 'mp3');
    const cruda = domain.noticiaCruda({
        investigacion: { titulo: 'Título original', textoRecopilado: 'Este es el cuerpo original pegado por la redacción y no es un JSON.' },
        fuentes: [{ medio: 'Diario', url: 'https://ejemplo.com/nota', fragmento: 'Dijo que sí.', marca: 'principal' }],
        archivos: [{ tipo: 'video', descripcion: 'Toma del lugar', sinSonido: true, eliminadoEn: null }]
    });
    assert.strictEqual(cruda.includes('cuerpo original pegado'), true);
    assert.strictEqual(cruda.includes('Diario'), false);
    assert.strictEqual(cruda.includes('Sin sonido'), false);
    assert.strictEqual(cruda.includes('Fuentes'), false);
    assert.strictEqual(cruda.includes('Imágenes'), false);
    assert.strictEqual(cruda.includes('Videos'), false);
    assert.strictEqual(cruda.trim().startsWith('{'), false);
    assert.deepStrictEqual(domain.listoParaEnviar({
        investigacion: { titulo: '', textoRecopilado: 'corto' },
        fuentes: [],
        archivos: []
    }).length > 0, true);

    const original = { textoRecopilado: 'TEXTO PEGADO POR EL EDITOR' };
    const patch = resultadoNoTocaExpediente();
    assert.strictEqual(original.textoRecopilado, 'TEXTO PEGADO POR EL EDITOR');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(patch, 'textoRecopilado'), false);

    const paquete = domain.buildPackage({
        investigacion: {
            codigo: 'NL-WRK-2026-000001',
            titulo: 'Puente cortado',
            pais: 'paraguay',
            ciudad: 'Asunción',
            categoria: 'sociedad',
            prioridad: 'alta',
            etiquetas: ['puente'],
            observaciones: 'Falta parte policial',
            textoRecopilado: 'El puente quedó cortado el martes.'
        },
        fuentes: [{ _id: 'f1', medio: 'Diario', url: 'https://ejemplo.com/nota', fragmento: 'Cortaron el puente', marca: 'principal', verificacion: 'verificada' }],
        archivos: [{ _id: 'a1', tipo: 'imagen', descripcion: 'Foto del puente', derechos: 'autorizado', eliminadoEn: null }],
        fragmentos: [{ _id: 'c1', archivoId: 'v1', inicio: 1, fin: 4, descripcion: 'Toma del corte', autorizacion: 'pendiente' }]
    });
    assert.strictEqual(paquete.textoRecopilado.includes('puente'), true);
    const prompt = domain.buildPrompt(paquete);
    assert.strictEqual(prompt.includes('noticia terminada'), true);
    assert.strictEqual(prompt.includes('No inventes'), true);
    assert.strictEqual(prompt.includes('https://ejemplo.com/nota'), true);
    assert.strictEqual(prompt.includes(paquete.textoRecopilado) || prompt.includes('puente quedó cortado'), true);

    const parsed = domain.parseModelJson('```json\n{"hechosConfirmados":["Hay un corte"],"noticiaOriginal":"Nota","resumen":"Resumen","tituloPropuesto":"Título","entidades":{"lugares":["Asunción"]}}\n```');
    assert.deepStrictEqual(parsed.hechosConfirmados, ['Hay un corte']);
    assert.strictEqual(parsed.entidades.lugares[0], 'Asunción');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsed, 'textoRecopilado'), false);

    const mapped = domain.mapArticleStatus({ videoProcessingStatus: 'pending', escenasJSON: { scenes: [{}] }, youtubeId: null });
    assert.strictEqual(mapped.estado, 'en_cola');
    assert.strictEqual(domain.mapArticleStatus({ videoProcessingStatus: 'complete', youtubeId: 'abcdefghijk' }).estado, 'publicado');
    assert.strictEqual(domain.mapArticleStatus({ videoProcessingStatus: 'failed' }).estado, 'error_generacion');
    assert.strictEqual(domain.categoriaBot('policiales'), 'general');
    assert.strictEqual(domain.categoriaBot('deportes'), 'deportes');
    assert.strictEqual(domain.isoPais('paraguay'), 'py');
    assert.strictEqual(domain.isoPais('internacional'), 'general');

    const fields = domain.camposArticulo({
        investigacion: { titulo: 'Referencia', categoria: 'salud', pais: 'argentina', textoRecopilado: 'original' },
        texto: { titulo: 'Título propuesto', cuerpo: 'Cuerpo enviado a producción.' },
        imagen: 'https://cdn.ejemplo.com/foto.jpg',
        enlace: 'https://ejemplo.com/nota',
        resumen: 'Bajada'
    });
    assert.strictEqual(fields.titulo, 'Título propuesto');
    assert.strictEqual(fields.articuloGenerado, 'Cuerpo enviado a producción.');
    assert.strictEqual(fields.categoria, 'salud');
    assert.strictEqual(fields.pais, 'ar');
    assert.strictEqual(fields.videoProcessingStatus, 'pending');
    assert.strictEqual(fields.prioridadCola, 1);
    assert.strictEqual(fields.sitio, 'noticias.lat');
    assert.notStrictEqual(fields.articuloGenerado, 'original');

    const summary = domain.summarizeVideos([
        { videoId: 'aaa', vistas: 1000, ingresosEstimados: 2, alcance: 'video' },
        { videoId: 'bbb', vistas: 500, ingresosEstimados: null, alcance: 'video' },
        { videoId: null, vistas: 999999, ingresosEstimados: 5000, alcance: 'canal' }
    ]);
    assert.strictEqual(summary.visualizaciones, 1500);
    assert.strictEqual(summary.ingresosEstimados, 2);
    assert.ok(summary.ingresosEstimados < 100);

    const emptyMoney = domain.summarizeVideos([{ videoId: 'ccc', vistas: null, ingresosEstimados: null, alcance: 'video' }]);
    assert.strictEqual(emptyMoney.ingresosEstimados, null);
    assert.strictEqual(emptyMoney.ingresoPromedio, null);

    const dup = domain.posibleDuplicado({ id: '1', titulo: 'Corte total del puente de Asunción' }, { id: '2', titulo: 'Corte total del puente en Asunción' });
    assert.ok(dup && dup.puntaje >= 0.62);
    assert.strictEqual(domain.posibleDuplicado({ id: '1', titulo: 'Lluvia en Lima' }, { id: '2', titulo: 'Nuevo estadio en Quito' }), null);
    assert.strictEqual(domain.youtubeIdFromInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.strictEqual(domain.youtubeIdFromInput('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.strictEqual(domain.youtubeIdFromInput('no-es-un-video'), '');
    assert.deepStrictEqual(domain.rangeSlice(100, 'bytes=0-9'), { start: 0, end: 9, length: 10 });
    assert.deepStrictEqual(domain.rangeSlice(100, 'bytes=90-'), { start: 90, end: 99, length: 10 });

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    assert.strictEqual(media.detect(png), 'png');
    assert.strictEqual(media.detect(Buffer.from('MZ')), null);
    const exe = Buffer.alloc(16);
    exe[0] = 0x4d; exe[1] = 0x5a;
    assert.strictEqual(media.detect(exe), 'exe');

    const args = ffmpeg.ffmpegArgs('/tmp/original.mp4', '/tmp/copia.mp4', {
        inicio: 0.2,
        fin: 1.4,
        zoom: '1;touch /tmp/pwn',
        panX: '$(rm -rf /)',
        aspecto: '9:16',
        rotacion: 90,
        silenciar: true
    });
    const joined = args.join(' ');
    assert.strictEqual(joined.includes('touch'), false);
    assert.strictEqual(joined.includes('$('), false);
    assert.strictEqual(joined.includes('/tmp/original.mp4'), true);
    assert.strictEqual(joined.includes('/tmp/copia.mp4'), true);
    assert.strictEqual(args.includes('-an'), true);
    assert.strictEqual(args[args.length - 1], '/tmp/copia.mp4');

    const articles = fs.readFileSync(path.join(__dirname, '..', 'routes', 'articles.js'), 'utf8');
    assert.strictEqual(articles.includes("router.post('/articles', requireAdminKey, syncController.createManualArticle);"), true);
    assert.strictEqual(articles.includes("router.post('/articles/video_complete'"), true);
    assert.strictEqual(articles.includes("router.get('/articles'"), true);
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.strictEqual(server.includes("app.use('/api', apiRoutes);"), true);
    assert.strictEqual(server.includes("app.use('/working', workingModule.router);"), true);
    const sync = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'syncController.js'), 'utf8');
    assert.strictEqual(sync.includes('exports.createManualArticle'), true);
    assert.strictEqual(sync.includes('exports.startNewsWorker'), true);
    assert.strictEqual(sync.includes('esCargaManual(fresh)'), true);

    const material = require('../utils/materialEscenas');
    const { armarDescripcionYComentario, textoNoticiaPublica, parsearCopys } = require('../utils/geminiClient');
    assert.strictEqual(material.esCargaManual({ prioridadCola: 1 }), true);
    assert.strictEqual(material.esCargaManual({}), false);
    assert.strictEqual(material.esCargaManual({ prioridadCola: null }), false);
    assert.strictEqual(material.esCargaManual({ prioridadCola: 0 }), false);
    assert.strictEqual(material.usoDesdeDescripcion('video completo de la nota, sin cortar'), 'completo');
    assert.strictEqual(material.usoDesdeDescripcion('En este video la joven confiesa todo lo que le sucedió'), 'completo');
    assert.strictEqual(material.usoDesdeDescripcion('material de apoyo del operativo'), 'fragmento');
    assert.strictEqual(material.usoDesdeDescripcion('el momento en que llega el móvil'), 'fragmento');
    assert.strictEqual(material.bloqueMaterial([]), '');
    assert.strictEqual(material.bloqueMaterial(null), '');
    const relatoJoven = material.relatoMaterial({ tipo: 'imagen', descripcion: 'Acá se ve a la joven que declaró ante la fiscalía' });
    const relatoCarcel = material.relatoMaterial({ tipo: 'imagen', descripcion: 'La imagen es del acusado cuando ya está siendo llevado a la cárcel' });
    const relatoVideo = material.relatoMaterial({ tipo: 'video', descripcion: 'En este video la joven confiesa todo lo que le sucedió' });
    for (const frase of [relatoJoven, relatoCarcel, relatoVideo]) {
        const palabras = frase.split(/\s+/).filter(Boolean).length;
        assert.ok(palabras >= 19 && palabras <= 24, frase);
        assert.strictEqual(/lugar de los hechos|material original de la cobertura/.test(frase), false);
    }
    assert.notStrictEqual(relatoJoven, relatoCarcel);
    assert.ok(relatoJoven.toLowerCase().includes('joven'));
    assert.ok(relatoVideo.toLowerCase().includes('confiesa') || relatoVideo.toLowerCase().includes('audio'));

    const noticia = 'El ministro confirmó que la ruta sigue cerrada en Encarnación después del temporal. Los vecinos esperan el informe oficial.';
    const conApéndice = `${noticia}\n\nFuentes\n1. Diario de prueba.\n\nImágenes\n1. Foto del puente.\n\nVideos\n1. Video completo de la nota.`;
    assert.strictEqual(textoNoticiaPublica(conApéndice), noticia);
    const desarrolloValido = 'El ministro de Obras confirmó que la ruta sigue cerrada en Encarnación después del temporal del domingo. Los vecinos de la zona esperan el informe oficial antes de volver a circular. El municipio dijo que el desvío sigue por calles laterales y que no hay una hora de reapertura.';
    const bien = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: 'TEXTO REAL DISTINTO QUE NO DEBE REEMPLAZAR UN DESARROLLO VALIDO DE LA NOTICIA.',
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: ['#Encarnacion', '#Paraguay', '#2026'],
        debate: 'El cierre deja a los vecinos sin una fecha clara.\n\n¿Hasta cuándo va a mantener el ministerio la ruta cerrada en Encarnación?'
    });
    assert.ok(bien.youtube_description.includes('Ruta cortada en Encarnación'));
    assert.ok(bien.youtube_description.includes('ministro de Obras'));
    assert.ok(bien.youtube_description.includes('#Encarnacion'));
    assert.ok(bien.youtube_description.includes('#2026'));
    assert.ok(bien.youtube_description.includes('NOTICIA COMPLETA Y CON MÁS DETALLES'));
    assert.strictEqual(bien.youtube_description.includes('TEXTO REAL DISTINTO'), false);
    assert.ok(bien.comentario.includes('¿Hasta cuándo va a mantener el ministerio'));
    assert.ok(bien.comentario.includes('¡Queremos conocer tu opinión!'));

    const mal = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'One line, max 90 chars.',
        desarrollo: '3-5 short paragraphs, separated by blank lines. Between 700 and 1400 characters. No bullets/hashtags.',
        hashtags: ['6-10', 'tags', '#NoticiasLAT'],
        debate: 'Devolvé únicamente el debate.\nProhibido: inventar datos.'
    });
    assert.ok(mal.youtube_description.includes('Encarnación'));
    assert.ok(mal.youtube_description.includes(noticia.slice(0, 40)));
    assert.strictEqual(/max 90/i.test(mal.youtube_description), false);
    assert.strictEqual(mal.youtube_description.includes('1400 characters'), false);
    assert.strictEqual(mal.youtube_description.includes('No bullets'), false);
    assert.strictEqual(mal.youtube_description.includes('#610'), false);
    assert.strictEqual(mal.youtube_description.includes('#tags'), false);
    const soloNumero = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: ['#610'],
        debate: '¿Hasta cuándo va a mantener el ministerio la ruta cerrada en Encarnación?'
    });
    assert.strictEqual(soloNumero.youtube_description.includes('#610'), false);
    const reglaHashtag = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: 'Entre 6 y 10 hashtags en una sola línea, sin repetir.',
        debate: '¿Hasta cuándo va a mantener el ministerio la ruta cerrada en Encarnación?'
    });
    assert.strictEqual(reglaHashtag.youtube_description.includes('#Entre'), false);
    assert.strictEqual(reglaHashtag.youtube_description.includes('#hashtags'), false);
    assert.ok(reglaHashtag.youtube_description.includes('#NoticiasLAT'));
    const conAnio = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: ['#Paraguay', '#10'],
        debate: '¿Hasta cuándo va a mantener el ministerio la ruta cerrada en Encarnación?'
    });
    assert.ok(conAnio.youtube_description.includes('#Paraguay'));
    assert.ok(conAnio.youtube_description.includes('#10'));
    assert.ok(mal.youtube_description.includes('#NoticiasLAT'));
    assert.strictEqual(mal.comentario.includes('Devolvé únicamente'), false);
    assert.strictEqual(mal.comentario.includes('Prohibido:'), false);
    assert.ok(mal.comentario.includes('¡Queremos conocer tu opinión!'));
    assert.ok(mal.comentario.includes('Abrimos el debate'));

    const unaPregunta = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: ['#Encarnacion'],
        debate: '¿Hasta cuándo va a mantener el ministerio la ruta cerrada en Encarnación?'
    });
    assert.ok(unaPregunta.comentario.includes('¿Hasta cuándo va a mantener el ministerio'));
    const criollo = 'Creés que el ministerio tendría que decir hoy cuándo se reabre la ruta de Encarnación? Para vos, ¿quién tiene que responderles a los vecinos?';
    const comentarioCriollo = armarDescripcionYComentario({
        titulo: 'Ruta cerrada en Encarnación',
        textoReal: noticia,
        titular: 'Ruta cortada en Encarnación tras el temporal',
        desarrollo: desarrolloValido,
        hashtags: ['#Encarnacion'],
        debate: criollo
    });
    assert.ok(comentarioCriollo.comentario.includes('Para vos, ¿quién tiene que responderles'));
    const pensado = `Primero voy a pensar el texto y después lo encierro.\n{"titular":"Ruta cortada en Encarnación","desarrollo":${JSON.stringify(desarrolloValido)},"hashtags":["#Encarnacion"],"debate":${JSON.stringify(criollo)}}`;
    const limpio = parsearCopys(pensado);
    assert.strictEqual(limpio.titular, 'Ruta cortada en Encarnación');
    assert.ok(limpio.desarrollo.includes('ministro de Obras'));
    assert.strictEqual(limpio.desarrollo.includes('voy a pensar'), false);
    assert.ok(limpio.debate.includes('Para vos'));

    const guion = material.integrarMaterial({
        scenes: [{ type: 'body', image_url: 'https://api.noticias.lat/portada.jpg', text: 'El relato de la noticia sigue con la imagen principal mientras se prepara el material.' }]
    }, [
        { tipo: 'imagen', url: 'https://api.noticias.lat/uploads/working-public/foto.jpg', descripcion: 'Foto del puente', referencia: false },
        { tipo: 'video', url: 'https://api.noticias.lat/uploads/working-public/toma.mp4', descripcion: 'Video completo de la nota, sin cortar', sinSonido: true, referencia: false },
        { tipo: 'video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', descripcion: 'Referencia, no descargar', referencia: true },
        { tipo: 'audio', url: 'https://api.noticias.lat/uploads/working-public/nota.mp3', descripcion: 'Audio del parte', referencia: false }
    ], 'https://api.noticias.lat/portada.jpg');
    const video = guion.scenes.find((escena) => escena.video_url && escena.video_url.endsWith('.mp4'));
    assert.ok(video);
    assert.strictEqual(video.type, 'body');
    assert.ok(video.image_url && !String(video.image_url).endsWith('.mp4'));
    assert.strictEqual(video.material_uso, 'completo');
    assert.strictEqual(video.sin_sonido, true);
    assert.ok(video.text.toLowerCase().includes('video completo'));
    assert.ok(guion.scenes.some((escena) => escena.image_url && escena.image_url.endsWith('foto.jpg')));
    assert.ok(guion.scenes.some((escena) => escena.audio_url && escena.audio_url.endsWith('.mp3')));
    assert.strictEqual(guion.scenes.some((escena) => String(escena.video_url || '').includes('youtube.com')), false);
    assert.strictEqual(guion.material_original.length, 4);

    const raro = material.integrarMaterial({
        scenes: [{ type: 'video_original', video_url: 'https://api.noticias.lat/uploads/working-public/toma.mp4', text: 'Ahora se ve el registro.' }]
    }, [
        { tipo: 'video', url: 'https://api.noticias.lat/uploads/working-public/toma.mp4', descripcion: 'Un tramo del móvil', referencia: false }
    ], 'https://api.noticias.lat/portada.jpg');
    assert.strictEqual(raro.scenes[0].type, 'body');
    assert.strictEqual(raro.scenes[0].image_url, 'https://api.noticias.lat/portada.jpg');
    assert.strictEqual(raro.scenes[0].video_url.endsWith('.mp4'), true);
    assert.strictEqual(raro.scenes[0].material_uso, 'fragmento');
    assert.strictEqual(raro.scenes[0].sin_sonido, true);

    const colocado = material.integrarMaterial({
        scenes: [
            { type: 'intro', text: 'Una audiencia definió el traslado del acusado esta mañana.', layout_category: 'sin_presentador', voice: 'hombre_1', bgm_mood: 'urgencia', sfx_type: 'impactos' },
            { type: 'body', image_url: 'https://api.noticias.lat/portada.jpg', text: 'La joven declaró ante la fiscalía y contó lo que ocurrió esa noche en la casa de su barrio.', voice: 'mujer_1', bgm_mood: 'analisis', sfx_type: 'transiciones', layout_category: 'mujer' },
            { type: 'body', image_url: 'https://api.noticias.lat/portada.jpg', text: 'El acusado ya está siendo trasladado a la cárcel después de la audiencia de esta mañana.', voice: 'hombre_1', bgm_mood: 'tension', sfx_type: 'alertas', layout_category: 'hombre' }
        ]
    }, [
        { tipo: 'imagen', url: 'https://api.noticias.lat/uploads/working-public/joven.jpg', descripcion: 'Acá se ve a la joven que declaró ante la fiscalía' },
        { tipo: 'imagen', url: 'https://api.noticias.lat/uploads/working-public/carcel.jpg', descripcion: 'La imagen es del acusado cuando ya está siendo llevado a la cárcel' },
        { tipo: 'video', url: 'https://api.noticias.lat/uploads/working-public/confesion.mp4', descripcion: 'En este video la joven confiesa todo lo que le sucedió' }
    ], 'https://api.noticias.lat/portada.jpg');
    const escenaJoven = colocado.scenes.find((escena) => String(escena.image_url || '').endsWith('joven.jpg') || String(escena.text || '').toLowerCase().includes('joven'));
    const escenaCarcel = colocado.scenes.find((escena) => String(escena.image_url || '').endsWith('carcel.jpg'));
    const confesion = colocado.scenes.find((escena) => String(escena.video_url || '').endsWith('confesion.mp4'));
    assert.ok(escenaJoven);
    assert.ok(escenaCarcel);
    assert.ok(confesion);
    assert.strictEqual(confesion.material_uso, 'completo');
    assert.strictEqual(confesion.sin_sonido, false);
    assert.strictEqual(confesion.type, 'body');
    assert.ok(confesion.image_url && !confesion.image_url.endsWith('.mp4'));
    assert.ok(colocado.scenes.indexOf(escenaCarcel) > 0);
    assert.ok(colocado.scenes.indexOf(confesion) < colocado.scenes.length - 1 || colocado.scenes.indexOf(escenaCarcel) > colocado.scenes.indexOf(confesion) || String(confesion.text).toLowerCase().includes('confiesa') || String(confesion.text).toLowerCase().includes('joven'));
    const textos = colocado.scenes.map((escena) => escena.text);
    assert.strictEqual(new Set(textos).size, textos.length);
    assert.strictEqual(textos.some((texto) => /lugar de los hechos/.test(texto)), false);
}

async function testFfmpeg() {
    if (!await ffmpeg.ffmpegAvailable()) {
        console.log('FFmpeg no está instalado en este entorno. Se probó el armado del comando, no el render.');
        return;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nlw-'));
    const original = path.join(dir, 'original.mp4');
    const edited = path.join(dir, 'editado.mp4');
    const made = spawnSync('ffmpeg', [
        '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=2',
        '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
        '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', original
    ], { encoding: 'utf8' });
    assert.strictEqual(made.status, 0, made.stderr);
    const before = fs.readFileSync(original);
    await ffmpeg.runProcess('ffmpeg', ffmpeg.ffmpegArgs(original, edited, {
        inicio: 0.2,
        fin: 1.2,
        zoom: 1.2,
        panX: 0,
        panY: 0,
        aspecto: '16:9',
        rotacion: 0,
        silenciar: true
    }), 30000);
    assert.strictEqual(fs.existsSync(edited), true);
    assert.deepStrictEqual(fs.readFileSync(original), before);
    const duration = await ffmpeg.durationOf(edited);
    assert.ok(duration > 0.5 && duration < 1.5, `duración inesperada ${duration}`);
}

async function main() {
    await testPure();
    await testFfmpeg();
    if (process.env.WORKING_SKIP_HTTP === '1') {
        console.log('Pruebas de dominio y FFmpeg listas. HTTP omitido.');
        return;
    }
    await require('./test_working_http').run();
    console.log('Noticias LAT Working: pruebas listas.');
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
