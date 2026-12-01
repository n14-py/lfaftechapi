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
    assert.strictEqual(cruda.includes('Diario'), true);
    assert.strictEqual(cruda.includes('Sin sonido'), true);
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
