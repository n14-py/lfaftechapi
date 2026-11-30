const { Investigation, Production, YoutubeLink, Metric, EditJob, Notification } = require('../models');
const { summarizeVideos, sumWindow, foldVideoMetrics, nombreEstado } = require('../domain');
const { PAISES, CATEGORIAS } = require('../constants');

function countMap(rows) {
    const map = {};
    for (const row of rows) map[row._id] = row.n;
    return map;
}

function labelPais(id) {
    const item = PAISES.find((pais) => pais.id === id);
    return item ? item.nombre : (id || 'Sin país');
}

function labelCategoria(id) {
    const item = CATEGORIAS.find((categoria) => categoria.id === id);
    return item ? item.nombre : (id || 'Sin categoría');
}

async function tablero() {
    const match = { eliminadoEn: null, archivada: { $ne: true } };
    const grouped = await Investigation.aggregate([
        { $match: match },
        { $group: { _id: '$estado', n: { $sum: 1 } } }
    ]);
    const counts = countMap(grouped);
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const pick = (...keys) => keys.reduce((sum, key) => sum + (counts[key] || 0), 0);

    const [productions, links, snapshots, ultimaInvestigacion, ultimaEnviada, ultimoGenerado, ultimoPublicado] = await Promise.all([
        Production.find({}).select('investigacionId estado error enviadoEn generadoEn publicadoEn youtubeId createdAt updatedAt').lean(),
        YoutubeLink.find({}).lean(),
        Metric.find({ alcance: { $ne: 'canal' } }).lean(),
        Investigation.findOne({ eliminadoEn: null }).sort({ createdAt: -1 }).select('codigo titulo createdAt').lean(),
        Production.findOne({ enviadoEn: { $ne: null } }).sort({ enviadoEn: -1 }).select('investigacionId enviadoEn estado').lean(),
        Production.findOne({ generadoEn: { $ne: null } }).sort({ generadoEn: -1 }).select('investigacionId generadoEn estado').lean(),
        Production.findOne({ publicadoEn: { $ne: null } }).sort({ publicadoEn: -1 }).select('investigacionId publicadoEn youtubeId').lean()
    ]);

    const enviadas = new Set(productions.map((item) => String(item.investigacionId))).size;
    const videosGenerados = productions.filter((item) => item.estado === 'video_generado' || item.estado === 'publicado').length;
    const publicados = new Set();
    for (const link of links) if (link.videoId) publicados.add(`v:${link.videoId}`);
    for (const item of productions) {
        if (item.estado === 'publicado' && !item.youtubeId) publicados.add(`p:${item._id}`);
    }
    const videosFallidos = productions.filter((item) => item.estado === 'error_generacion').length;
    const resumen = summarizeVideos(links.map((link) => ({
        videoId: link.videoId,
        vistas: link.vistas,
        ingresosEstimados: link.ingresosEstimados,
        alcance: 'video'
    })));
    const now = new Date();
    const ventana7 = sumWindow(snapshots, 7, now);
    const ventana28 = sumWindow(snapshots, 28, now);
    const investigaciones = await Investigation.find(match).select('pais categoria').lean();
    const byId = {};
    const invFull = await Investigation.find({ _id: { $in: links.map((link) => link.investigacionId) } })
        .select('pais categoria codigo titulo')
        .lean();
    for (const item of invFull) byId[String(item._id)] = item;

    const porPais = foldGroups(investigaciones, links, byId, 'pais', labelPais);
    const porCategoria = foldGroups(investigaciones, links, byId, 'categoria', labelCategoria);
    const porCanal = foldChannels(links);
    const serie = foldSeries(snapshots);

    return {
        totales: {
            investigaciones: total,
            pendientes: pick('pendiente_revision'),
            enProceso: pick('enviada', 'en_cola', 'procesando'),
            aprobadas: pick('aprobada', 'lista_produccion'),
            rechazadas: pick('rechazada'),
            enviadas,
            videosGenerados,
            videosPublicados: publicados.size,
            videosFallidos,
            visualizaciones: resumen.visualizaciones,
            ingresosEstimados: resumen.ingresosEstimados,
            ingresos7: ventana7.ingresos,
            ingresos28: ventana28.ingresos,
            ingresoPromedioPorVideo: resumen.ingresoPromedio
        },
        coberturaIngresos: snapshots.length ? (ventana28.dias >= 28 ? 'completa' : 'parcial') : 'sin_datos',
        diasConDatos: ventana28.dias,
        porPais,
        porCategoria,
        porCanal,
        serie,
        actividad: {
            ultimaInvestigacion: ultimaInvestigacion ? {
                id: ultimaInvestigacion._id,
                codigo: ultimaInvestigacion.codigo,
                titulo: ultimaInvestigacion.titulo,
                fecha: ultimaInvestigacion.createdAt
            } : null,
            ultimaEnviada: await hydrateProduction(ultimaEnviada, 'enviadoEn'),
            ultimoVideoGenerado: await hydrateProduction(ultimoGenerado, 'generadoEn'),
            ultimoPublicado: await hydrateProduction(ultimoPublicado, 'publicadoEn'),
            ultimoError: await latestError()
        }
    };
}

async function hydrateProduction(item, field) {
    if (!item) return null;
    const investigation = await Investigation.findById(item.investigacionId).select('codigo titulo').lean();
    return {
        id: item.investigacionId,
        codigo: investigation ? investigation.codigo : '',
        titulo: investigation ? investigation.titulo : '',
        fecha: item[field] || item.createdAt,
        detalle: nombreEstado(item.estado)
    };
}

function foldGroups(investigations, links, byId, field, label) {
    const bucket = new Map();
    for (const investigation of investigations) {
        const key = investigation[field] || '';
        if (!bucket.has(key)) bucket.set(key, { id: key, nombre: label(key), investigaciones: 0, visualizaciones: null, ingresosEstimados: null, videos: 0 });
        bucket.get(key).investigaciones += 1;
    }
    for (const link of foldVideoMetrics(links)) {
        const investigation = byId[String(link.investigacionId)];
        if (!investigation) continue;
        const key = investigation[field] || '';
        if (!bucket.has(key)) bucket.set(key, { id: key, nombre: label(key), investigaciones: 0, visualizaciones: null, ingresosEstimados: null, videos: 0 });
        const row = bucket.get(key);
        row.videos += 1;
        if (typeof link.vistas === 'number') row.visualizaciones = (row.visualizaciones || 0) + link.vistas;
        if (typeof link.ingresosEstimados === 'number') {
            row.ingresosEstimados = (row.ingresosEstimados || 0) + link.ingresosEstimados;
        }
    }
    return [...bucket.values()].sort((a, b) => (b.ingresosEstimados || 0) - (a.ingresosEstimados || 0) || b.investigaciones - a.investigaciones);
}

function foldChannels(links) {
    const bucket = new Map();
    for (const link of foldVideoMetrics(links)) {
        const key = link.canalNombre || 'Sin canal identificado';
        if (!bucket.has(key)) bucket.set(key, { nombre: key, videos: 0, visualizaciones: null, ingresosEstimados: null });
        const row = bucket.get(key);
        row.videos += 1;
        if (typeof link.vistas === 'number') row.visualizaciones = (row.visualizaciones || 0) + link.vistas;
        if (typeof link.ingresosEstimados === 'number') row.ingresosEstimados = (row.ingresosEstimados || 0) + link.ingresosEstimados;
    }
    return [...bucket.values()].sort((a, b) => (b.ingresosEstimados || 0) - (a.ingresosEstimados || 0) || b.visualizaciones - a.visualizaciones);
}

function foldSeries(snapshots) {
    const bucket = new Map();
    for (const row of foldVideoMetrics(snapshots)) {
        if (!row.fecha) continue;
        if (!bucket.has(row.fecha)) bucket.set(row.fecha, { fecha: row.fecha, visualizaciones: 0, ingresosEstimados: null });
        const item = bucket.get(row.fecha);
        if (typeof row.vistas === 'number') item.visualizaciones += row.vistas;
        if (typeof row.ingresosEstimados === 'number') item.ingresosEstimados = (item.ingresosEstimados || 0) + row.ingresosEstimados;
    }
    return [...bucket.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-28);
}

async function latestError() {
    const [production, job, notification] = await Promise.all([
        Production.findOne({ error: { $nin: ['', null] } }).sort({ updatedAt: -1 }).select('error investigacionId updatedAt').lean(),
        EditJob.findOne({ estado: 'error' }).sort({ updatedAt: -1 }).select('error investigacionId updatedAt').lean(),
        Notification.findOne({ tipo: { $in: ['error_generacion', 'error_integracion'] } }).sort({ createdAt: -1 }).lean()
    ]);
    const candidates = [];
    if (production) candidates.push({ fecha: production.updatedAt, detalle: production.error, id: production.investigacionId, titulo: 'Error de producción' });
    if (job) candidates.push({ fecha: job.updatedAt, detalle: job.error, id: job.investigacionId, titulo: 'Error de edición' });
    if (notification) candidates.push({ fecha: notification.createdAt, detalle: notification.detalle, id: notification.investigacionId, titulo: notification.titulo });
    candidates.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
    if (!candidates.length) return null;
    const top = candidates[0];
    const investigation = top.id ? await Investigation.findById(top.id).select('codigo titulo').lean() : null;
    return {
        id: top.id,
        codigo: investigation ? investigation.codigo : '',
        titulo: investigation ? investigation.titulo : top.titulo,
        fecha: top.fecha,
        detalle: top.detalle
    };
}

async function rentabilidad(orden) {
    const links = await YoutubeLink.find({}).lean();
    const snapshots = await Metric.find({ alcance: { $ne: 'canal' } }).lean();
    const ids = [...new Set(links.map((link) => String(link.investigacionId)))];
    const investigations = await Investigation.find({ _id: { $in: ids }, eliminadoEn: null }).select('codigo titulo pais categoria').lean();
    const now = new Date();
    const rows = investigations.map((investigation) => {
        const propios = links.filter((link) => String(link.investigacionId) === String(investigation._id));
        const summary = summarizeVideos(propios);
        const days = snapshots.filter((item) => propios.some((link) => String(link._id) === String(item.enlaceId)));
        const recent = sumWindow(days, 28, now);
        const week = sumWindow(days, 7, now);
        let mejorCanal = null;
        let mejorVideo = null;
        for (const link of propios) {
            const ingresos = typeof link.ingresosEstimados === 'number' ? link.ingresosEstimados : -1;
            if (!mejorVideo || ingresos > mejorVideo.ingresos) {
                mejorVideo = { videoId: link.videoId, titulo: link.tituloPublicado || link.videoId, ingresos: link.ingresosEstimados, vistas: link.vistas };
            }
            const canal = link.canalNombre || 'Sin canal';
            if (!mejorCanal || ingresos > mejorCanal.ingresos) {
                mejorCanal = { nombre: canal, ingresos: link.ingresosEstimados };
            }
        }
        return {
            id: investigation._id,
            codigo: investigation.codigo,
            titulo: investigation.titulo,
            pais: investigation.pais,
            categoria: investigation.categoria,
            videosPublicados: propios.length,
            visualizaciones: summary.visualizaciones,
            ingresosEstimados: summary.ingresosEstimados,
            rpm: summary.rpm,
            ingresos7: week.ingresos,
            ingresos28: recent.ingresos,
            mejorCanal: mejorCanal ? mejorCanal.nombre : '',
            mejorVideo
        };
    });
    const key = orden === 'vistas' ? 'visualizaciones'
        : orden === 'rpm' ? 'rpm'
            : orden === 'reciente' ? 'ingresos28'
                : orden === 'videos' ? 'videosPublicados'
                    : 'ingresosEstimados';
    rows.sort((a, b) => (b[key] || 0) - (a[key] || 0));
    return { orden: orden || 'ingresos', items: rows };
}

module.exports = { tablero, rentabilidad };
