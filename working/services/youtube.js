const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const { YoutubeLink, Metric } = require('../models');
const { HttpError } = require('../errors');
const { CANALES_YOUTUBE } = require('../constants');
const { findInvestigation } = require('./dossier');
const { record } = require('./audit');
const { youtubeIdFromInput, rpm } = require('../domain');

function tokenPath(canal) {
    return path.join(__dirname, '..', '..', 'tokens', canal.archivo);
}

function tokenPresent(canal) {
    return fs.existsSync(tokenPath(canal));
}

function clientFor(canal) {
    if (!tokenPresent(canal)) return null;
    const tokenData = JSON.parse(fs.readFileSync(tokenPath(canal), 'utf8'));
    if (!tokenData.client_id || !tokenData.client_secret || !tokenData.refresh_token) return null;
    const auth = new google.auth.OAuth2(tokenData.client_id, tokenData.client_secret);
    auth.setCredentials({ refresh_token: tokenData.refresh_token });
    return auth;
}

function channelsStatus() {
    return CANALES_YOUTUBE.map((canal) => ({
        indice: canal.indice,
        nombre: canal.nombre,
        token: tokenPresent(canal)
    }));
}

function isoDuration(value) {
    if (!value) return null;
    const match = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(value);
    if (!match) return null;
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2] || 0);
    const seconds = Number(match[3] || 0);
    return hours * 3600 + minutes * 60 + seconds;
}

function applyVideoResource(video) {
    if (!video) return {};
    const stats = video.statistics || {};
    const snippet = video.snippet || {};
    return {
        tituloPublicado: snippet.title || '',
        publicadoEn: snippet.publishedAt ? new Date(snippet.publishedAt) : null,
        canalId: snippet.channelId || '',
        canalNombre: snippet.channelTitle || '',
        duracionSeg: isoDuration(video.contentDetails && video.contentDetails.duration),
        vistas: stats.viewCount != null ? Number(stats.viewCount) : null,
        meGusta: stats.likeCount != null ? Number(stats.likeCount) : null,
        comentarios: stats.commentCount != null ? Number(stats.commentCount) : null
    };
}

function applyAnalyticsRow(headers, row) {
    const data = {};
    headers.forEach((header, index) => {
        const name = header.name || header;
        const value = row[index];
        if (name === 'views') data.vistas = Number(value);
        if (name === 'estimatedRevenue') data.ingresosEstimados = Number(value);
        if (name === 'likes') data.meGusta = Number(value);
        if (name === 'comments') data.comentarios = Number(value);
        if (name === 'averageViewDuration') data.duracionMediaSeg = Number(value);
        if (name === 'estimatedMinutesWatched') data.minutosReproducidos = Number(value);
        if (name === 'videoThumbnailImpressions') data.impresiones = Number(value);
        if (name === 'videoThumbnailImpressionsClickRate') data.ctrImpresiones = Number(value);
        if (name === 'cpm') data.cpm = Number(value);
        if (name === 'day') data.fecha = String(value);
    });
    return data;
}

async function associate(investigationKey, body, actor, ip) {
    const investigation = await findInvestigation(investigationKey, actor);
    const videoId = youtubeIdFromInput(body && (body.videoId || body.url));
    if (!videoId) throw new HttpError(400, 'El identificador de YouTube no es válido.', 'YOUTUBE');
    let link = await YoutubeLink.findOne({ investigacionId: investigation._id, videoId });
    if (!link) {
        link = new YoutubeLink({
            investigacionId: investigation._id,
            videoId,
            manual: true
        });
    }
    link.url = `https://www.youtube.com/watch?v=${videoId}`;
    link.manual = true;
    if (body && body.canalIndice != null && body.canalIndice !== '') {
        const canal = CANALES_YOUTUBE.find((item) => item.indice === Number(body.canalIndice));
        if (!canal) throw new HttpError(400, 'Ese canal no está en la lista configurada.', 'YOUTUBE');
        link.canalIndice = canal.indice;
        link.canalNombre = canal.nombre;
    }
    await link.save();
    await record({ accion: 'youtube', actor: actor.sub, entidad: 'youtube', entidadId: link._id, detalle: videoId, ip });
    return link.toObject();
}

async function removeLink(linkId, actor, ip) {
    const link = await YoutubeLink.findById(linkId);
    if (!link) throw new HttpError(404, 'No se encontró el video asociado.', 'NO_ENCONTRADA');
    await findInvestigation(String(link.investigacionId), actor);
    await Metric.deleteMany({ enlaceId: link._id });
    await link.deleteOne();
    await record({ accion: 'youtube_quitar', actor: actor.sub, entidad: 'youtube', entidadId: linkId, detalle: link.videoId, ip });
    return { eliminado: true };
}

async function syncLink(linkId, actor, ip) {
    const link = await YoutubeLink.findById(linkId);
    if (!link) throw new HttpError(404, 'No se encontró el video asociado.', 'NO_ENCONTRADA');
    await findInvestigation(String(link.investigacionId), actor);
    const usable = CANALES_YOUTUBE.filter(tokenPresent);
    if (!usable.length) {
        link.errorSincronizacion = 'No hay tokens de YouTube en la carpeta tokens/. No se inventaron estadísticas.';
        await link.save();
        throw new HttpError(503, link.errorSincronizacion, 'YOUTUBE_SIN_TOKEN');
    }
    const preferred = link.canalIndice != null
        ? usable.filter((canal) => canal.indice === link.canalIndice)
        : usable;
    const order = preferred.length ? preferred.concat(usable.filter((canal) => !preferred.includes(canal))) : usable;
    let lastError = '';
    for (const canal of order) {
        try {
            const updated = await pullFromChannel(link, canal);
            await record({ accion: 'youtube_sync', actor: actor ? actor.sub : 'sistema', entidad: 'youtube', entidadId: link._id, detalle: canal.nombre, ip });
            return updated;
        } catch (error) {
            lastError = (error.message || 'Error de YouTube').replace(/key=[^&\s]+/gi, 'key=***').slice(0, 300);
        }
    }
    link.errorSincronizacion = lastError || 'No se pudieron leer las estadísticas.';
    link.ultimaActualizacion = new Date();
    await link.save();
    throw new HttpError(502, link.errorSincronizacion, 'YOUTUBE');
}

async function pullFromChannel(link, canal) {
    const auth = clientFor(canal);
    if (!auth) throw new Error(`El token de ${canal.nombre} está incompleto.`);
    const youtube = google.youtube({ version: 'v3', auth });
    const data = await youtube.videos.list({
        part: 'snippet,contentDetails,statistics',
        id: link.videoId
    });
    const video = data.data.items && data.data.items[0];
    if (!video) throw new Error('YouTube no devolvió ese video con este token.');
    const patch = applyVideoResource(video);
    Object.assign(link, patch);
    if (!link.canalNombre) link.canalNombre = canal.nombre;
    link.canalIndice = canal.indice;
    link.url = `https://www.youtube.com/watch?v=${link.videoId}`;
    link.ultimaActualizacion = new Date();
    link.errorSincronizacion = '';
    const analytics = await readAnalytics(auth, link).catch((error) => {
        link.errorSincronizacion = (error.message || '').slice(0, 300);
        return null;
    });
    if (analytics) {
        if (typeof analytics.ingresosEstimados === 'number') {
            link.ingresosEstimados = analytics.ingresosEstimados;
            link.naturalezaIngreso = 'estimado';
            link.ingresosFinalizados = null;
        } else {
            link.naturalezaIngreso = 'no_disponible';
        }
        if (typeof analytics.vistas === 'number') link.vistas = analytics.vistas;
        if (typeof analytics.meGusta === 'number') link.meGusta = analytics.meGusta;
        if (typeof analytics.comentarios === 'number') link.comentarios = analytics.comentarios;
        if (typeof analytics.duracionMediaSeg === 'number') link.duracionMediaSeg = analytics.duracionMediaSeg;
        if (typeof analytics.minutosReproducidos === 'number') link.minutosReproducidos = analytics.minutosReproducidos;
        if (typeof analytics.ctrImpresiones === 'number') link.ctrImpresiones = analytics.ctrImpresiones;
        if (typeof analytics.impresiones === 'number') link.impresiones = analytics.impresiones;
        if (typeof analytics.cpm === 'number') link.cpm = analytics.cpm;
        link.metricasDisponibles = analytics.metricas || [];
        link.propietarioCanal = true;
        await replaceSnapshots(link, analytics.dias || []);
    } else if (!link.errorSincronizacion) {
        link.naturalezaIngreso = link.ingresosEstimados == null ? 'no_disponible' : 'estimado';
    }
    link.rpm = rpm(link.ingresosEstimados, link.vistas);
    await link.save();
    return link.toObject();
}

async function readAnalytics(auth, link) {
    const analytics = google.youtubeAnalytics({ version: 'v2', auth });
    const end = new Date();
    end.setUTCDate(end.getUTCDate() - 1);
    const start = new Date(end.getTime());
    start.setUTCDate(start.getUTCDate() - 365);
    const startDate = start.toISOString().slice(0, 10);
    const endDate = end.toISOString().slice(0, 10);
    const attempts = [
        'views,estimatedRevenue,likes,comments,averageViewDuration,estimatedMinutesWatched,videoThumbnailImpressions,videoThumbnailImpressionsClickRate,cpm',
        'views,estimatedRevenue,likes,comments,averageViewDuration,estimatedMinutesWatched',
        'views,likes,comments,averageViewDuration,estimatedMinutesWatched'
    ];
    let last = null;
    for (const metrics of attempts) {
        try {
            const response = await analytics.reports.query({
                ids: 'channel==MINE',
                startDate,
                endDate,
                metrics,
                dimensions: 'day',
                filters: `video==${link.videoId}`,
                sort: 'day'
            });
            const headers = response.data.columnHeaders || [];
            const rows = response.data.rows || [];
            const dias = rows.map((row) => ({ ...applyAnalyticsRow(headers, row), videoId: link.videoId, alcance: 'video' }));
            const totals = {
                vistas: 0,
                ingresosEstimados: null,
                meGusta: 0,
                comentarios: 0,
                minutosReproducidos: 0,
                impresiones: null,
                metricas: metrics.split(',')
            };
            let revenue = 0;
            let revenueSeen = false;
            let impressions = 0;
            let impressionsSeen = false;
            let weighted = 0;
            let viewsForAvg = 0;
            for (const day of dias) {
                totals.vistas += day.vistas || 0;
                totals.meGusta += day.meGusta || 0;
                totals.comentarios += day.comentarios || 0;
                totals.minutosReproducidos += day.minutosReproducidos || 0;
                if (typeof day.ingresosEstimados === 'number') {
                    revenue += day.ingresosEstimados;
                    revenueSeen = true;
                }
                if (typeof day.impresiones === 'number') {
                    impressions += day.impresiones;
                    impressionsSeen = true;
                }
                if (typeof day.duracionMediaSeg === 'number' && day.vistas) {
                    weighted += day.duracionMediaSeg * day.vistas;
                    viewsForAvg += day.vistas;
                }
            }
            if (revenueSeen) totals.ingresosEstimados = revenue;
            if (impressionsSeen) totals.impresiones = impressions;
            if (viewsForAvg) totals.duracionMediaSeg = weighted / viewsForAvg;
            const clicks = dias.reduce((sum, day) => sum + ((day.ctrImpresiones || 0) * (day.impresiones || 0)), 0);
            if (impressionsSeen && impressions) totals.ctrImpresiones = clicks / impressions;
            totals.dias = dias;
            return totals;
        } catch (error) {
            last = error;
        }
    }
    throw last || new Error('YouTube Analytics no devolvió datos de este video.');
}

async function replaceSnapshots(link, days) {
    for (const day of days) {
        if (!day.fecha) continue;
        await Metric.updateOne(
            { enlaceId: link._id, fecha: day.fecha },
            {
                $set: {
                    videoId: link.videoId,
                    alcance: 'video',
                    vistas: typeof day.vistas === 'number' ? day.vistas : null,
                    ingresosEstimados: typeof day.ingresosEstimados === 'number' ? day.ingresosEstimados : null,
                    meGusta: typeof day.meGusta === 'number' ? day.meGusta : null,
                    comentarios: typeof day.comentarios === 'number' ? day.comentarios : null,
                    minutosReproducidos: typeof day.minutosReproducidos === 'number' ? day.minutosReproducidos : null,
                    duracionMediaSeg: typeof day.duracionMediaSeg === 'number' ? day.duracionMediaSeg : null
                }
            },
            { upsert: true }
        );
    }
}

module.exports = {
    channelsStatus,
    associate,
    removeLink,
    syncLink,
    applyVideoResource,
    applyAnalyticsRow,
    isoDuration,
    tokenPresent
};
