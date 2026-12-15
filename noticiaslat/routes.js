const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const { Event, Source, Asset, Run, Failure, Package, Upload, Feed } = require('./models');
const { HttpError } = require('./errors');
const { STATE_LABELS, METADATA_EXAMPLE, COUNTRIES, CATEGORIES } = require('./constants');
const { countryName } = require('./text');
const { config } = require('./mode');
const { configured } = require('./r2');
const security = require('./security');
const { cycle } = require('./radar');
const { extractEvent } = require('./extract');
const { beginUpload, appendChunk, storeZip, processUpload } = require('./intake');
const { validateAssets, writeEvent } = require('./pipeline');
const { writePackage } = require('./publish');
const { canTransition } = require('./states');
const { transition } = require('./repository');
const { loadSettings, saveSettings } = require('./settings');
const { ensureCatalog, testFeed } = require('./feeds');
const { dayKey } = require('./text');

const PUBLIC = path.join(__dirname, 'public');
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: config().maxZipMb * 1024 * 1024, files: 1 } });

function asyncRoute(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function present(event, extras = {}) {
    return {
        id: event._id,
        code: event.code,
        state: event.state,
        stateLabel: STATE_LABELS[event.state] || event.state,
        title: event.title,
        summary: event.summary,
        country: event.country,
        countryName: countryName(event.country),
        category: event.category,
        score: event.score,
        scoreBreakdown: event.scoreBreakdown || {},
        scoreNotes: event.scoreNotes || {},
        veracityNote: event.veracityNote || '',
        selectionBand: event.selectionBand || '',
        priority: event.priority || '',
        kind: event.kind || 'acontecimiento',
        parentEventId: event.parentEventId || null,
        selectionReason: event.selectionReason || '',
        context: event.context || {},
        article: event.article || null,
        limitations: event.limitations || [],
        claimedBy: event.claimedBy || '',
        claimedAt: event.claimedAt,
        editorial: event.editorial || null,
        articleId: event.articleId,
        sourceCount: event.sourceCount || 0,
        history: event.history || [],
        fallos: event.fallos || [],
        publishedAt: event.publishedAt,
        updatedAt: event.updatedAt,
        createdAt: event.createdAt,
        ...extras
    };
}

async function findEvent(id) {
    const query = mongoose.isValidObjectId(id) ? { $or: [{ _id: id }, { code: id }] } : { code: id };
    const event = await Event.findOne(query);
    if (!event) throw new HttpError(404, 'No está esa noticia.', 'NOTICIA');
    return event;
}

function requireGrok(req, res, next) {
    const actor = security.actorGrok(req);
    if (!actor) return res.status(401).json({ error: 'Hace falta el token de Grok.', code: 'AUTH' });
    req.actor = actor;
    next();
}

function requireAdmin(req, res, next) {
    const actor = security.actorAdmin(req);
    if (!actor) return res.status(401).json({ error: 'Hace falta la clave de administración.', code: 'AUTH' });
    req.actor = actor;
    next();
}

const VISTAS = {
    detectadas: ['DETECTED'],
    pendientes: ['PENDING_SELECTION'],
    seleccionadas: ['SELECTED', 'ARTICLE_EXTRACTING', 'ARTICLE_READY'],
    grok: ['PENDING_GROK', 'GROK_WORKING'],
    material: ['MATERIAL_UPLOADING', 'MATERIAL_UPLOADED', 'ASSET_VALIDATION'],
    editorial: ['READY_FOR_WRITING', 'WRITING', 'EDITORIAL_VALIDATION', 'READY_TO_PUBLISH', 'REVIEW_REQUIRED'],
    publicadas: ['PUBLISHED', 'TTS_READY'],
    cola: ['SELECTED', 'ARTICLE_EXTRACTING', 'ARTICLE_READY', 'PENDING_GROK', 'GROK_WORKING', 'MATERIAL_UPLOADING', 'MATERIAL_UPLOADED', 'ASSET_VALIDATION', 'READY_FOR_WRITING', 'WRITING', 'EDITORIAL_VALIDATION', 'READY_TO_PUBLISH'],
    errores: ['FAILED', 'REVIEW_REQUIRED']
};

function router() {
    const app = express.Router();
    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', [
            "default-src 'self'",
            "img-src 'self' data: blob: https:",
            "media-src 'self' blob: https:",
            "style-src 'self' 'unsafe-inline'",
            "script-src 'self'",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'"
        ].join('; '));
        next();
    });

    app.get('/api/salud', asyncRoute(async (req, res) => {
        const limits = config();
        res.json({
            servicio: 'noticiaslat-2',
            pipeline: limits.mode,
            legadoActivo: limits.legacy,
            r2: configured(),
            grokConfigurado: Boolean(security.grokToken()),
            adminConfigurado: Boolean(security.adminToken()),
            objetivoDiario: limits.dailyTarget,
            puntajeMinimo: limits.minScore,
            fotosMinimas: limits.minImages,
            videosMinimos: limits.minVideos,
            fuentes: {
                gdelt: true,
                rss: true,
                googleTrends: true,
                gnews: Boolean(process.env.GNEWS_API_KEY),
                newsdata: Boolean(process.env.NEWSDATA_API_KEY),
                youtube: Boolean(process.env.YOUTUBE_DATA_API_KEY),
                x: Boolean(process.env.X_BEARER_TOKEN),
                tiktok: Boolean(process.env.TIKTOK_TRENDS_URL)
            }
        });
    }));

    app.post('/api/grok/sesion', asyncRoute(async (req, res) => {
        const token = req.body && (req.body.token || req.body.password);
        if (!security.grokToken()) throw new HttpError(503, 'Falta NL2_GROK_TOKEN en el servidor.', 'CONFIG');
        if (!security.safeEqual(token, security.grokToken())) throw new HttpError(401, 'El token no coincide.', 'AUTH');
        const value = security.sign({ sub: 'grok', rol: 'grok', origen: 'panel', exp: Date.now() + 12 * 3600 * 1000 });
        security.setCookie(res, security.GROK_COOKIE, value, req);
        res.json({ ok: true, rol: 'grok' });
    }));

    app.delete('/api/grok/sesion', (req, res) => {
        security.clearCookie(res, security.GROK_COOKIE);
        res.json({ ok: true });
    });

    app.post('/api/admin/sesion', asyncRoute(async (req, res) => {
        const token = req.body && (req.body.token || req.body.password || req.body.key);
        if (!security.adminToken()) throw new HttpError(503, 'Falta la clave de administración.', 'CONFIG');
        if (!security.safeEqual(token, security.adminToken())) throw new HttpError(401, 'La clave no coincide.', 'AUTH');
        const value = security.sign({ sub: 'admin', rol: 'admin', origen: 'panel', exp: Date.now() + 12 * 3600 * 1000 });
        security.setCookie(res, security.ADMIN_COOKIE, value, req);
        res.json({ ok: true, rol: 'admin' });
    }));

    app.delete('/api/admin/sesion', (req, res) => {
        security.clearCookie(res, security.ADMIN_COOKIE);
        res.json({ ok: true });
    });

    app.get('/api/grok/contrato', requireGrok, (req, res) => {
        res.json({
            version: 1,
            carpeta: ['metadata.json', 'fotos/', 'videos/', 'investigacion.json'],
            metadata: METADATA_EXAMPLE,
            subida: {
                preferida: 'POST /noticiaslat/api/grok/noticias/:id/material con multipart, campo archivo, un ZIP.',
                reanudable: 'POST .../material/iniciar, PUT .../material/:uploadId con el cuerpo binario y la cabecera x-upload-offset, POST .../completar.'
            },
            estados: STATE_LABELS
        });
    });

    app.get('/api/grok/tablero', requireGrok, asyncRoute(async (req, res) => {
        const counts = await countsByState();
        const materials = await Asset.countDocuments({ superseded: false, linkOnly: false });
        res.json({
            pendientes: counts.PENDING_GROK || 0,
            enInvestigacion: counts.GROK_WORKING || 0,
            materialesRecibidos: (counts.MATERIAL_UPLOADED || 0) + (counts.ASSET_VALIDATION || 0),
            listas: counts.READY_FOR_WRITING || 0,
            publicadas: (counts.PUBLISHED || 0) + (counts.TTS_READY || 0),
            errores: (counts.FAILED || 0) + (counts.REVIEW_REQUIRED || 0),
            archivos: materials
        });
    }));

    app.get('/api/grok/noticias', requireGrok, asyncRoute(async (req, res) => {
        const state = req.query.estado || 'PENDING_GROK';
        const allowed = ['PENDING_GROK', 'GROK_WORKING', 'MATERIAL_UPLOADED', 'REVIEW_REQUIRED', 'FAILED'];
        const filter = state === 'todas' ? { state: { $in: allowed } } : { state };
        const events = await Event.find(filter).sort({ score: -1, updatedAt: -1 }).limit(50);
        res.json({ noticias: events.map((event) => present(event)) });
    }));

    app.get('/api/grok/noticias/:id', requireGrok, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        const sources = await Source.find({ eventId: event._id }).sort({ primary: -1, createdAt: 1 }).lean();
        const assets = await Asset.find({ eventId: event._id, superseded: false }).lean();
        res.json({
            noticia: present(event),
            fuentes: sources.map(publicSource),
            materiales: assets.map(publicAsset)
        });
    }));

    app.post('/api/grok/noticias/:id/reclamar', requireGrok, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        const claimed = await Event.findOneAndUpdate(
            { _id: event._id, state: 'PENDING_GROK' },
            {
                $set: { state: 'GROK_WORKING', claimedBy: 'grok', claimedAt: new Date() },
                $push: { history: { from: 'PENDING_GROK', to: 'GROK_WORKING', at: new Date(), actor: 'grok', reason: 'Investigación reclamada.' } }
            },
            { new: true }
        );
        if (!claimed) throw new HttpError(409, 'Esa noticia ya no está pendiente. Otro proceso la tomó.', 'RECLAMO');
        res.json({ noticia: present(claimed) });
    }));

    app.post('/api/grok/noticias/:id/liberar', requireGrok, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        if (event.state !== 'GROK_WORKING') throw new HttpError(409, 'Solo se libera una investigación en curso.', 'ESTADO');
        event.claimedBy = '';
        event.claimedAt = null;
        await transition(event, 'PENDING_GROK', 'grok', 'Investigación liberada.');
        res.json({ noticia: present(event) });
    }));

    app.post('/api/grok/noticias/:id/material', requireGrok, (req, res, next) => {
        upload.single('archivo')(req, res, (error) => {
            if (error) return next(new HttpError(400, 'No se pudo recibir el ZIP.', 'ZIP'));
            next();
        });
    }, asyncRoute(async (req, res) => {
        if (!req.file) throw new HttpError(400, 'Falta el archivo ZIP en el campo archivo.', 'ZIP');
        const event = await findEvent(req.params.id);
        if (event.state !== 'GROK_WORKING' && event.state !== 'MATERIAL_UPLOADING') {
            throw new HttpError(409, 'Primero hay que reclamar la noticia.', 'ESTADO');
        }
        const result = await storeZip(event, req.file.path, req.file.originalname);
        await fs.promises.unlink(req.file.path).catch(() => {});
        res.json({
            uploadId: result.upload.uploadId,
            estado: result.event.state,
            materiales: result.assets.length
        });
    }));

    app.post('/api/grok/noticias/:id/material/iniciar', requireGrok, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        if (event.state !== 'GROK_WORKING') throw new HttpError(409, 'La noticia no está en investigación.', 'ESTADO');
        const created = await beginUpload(event, req.body || {});
        res.status(201).json({ uploadId: created.uploadId, received: 0 });
    }));

    app.put('/api/grok/noticias/:id/material/:uploadId', requireGrok, express.raw({ type: '*/*', limit: '64mb' }), asyncRoute(async (req, res) => {
        const uploadDoc = await Upload.findOne({ uploadId: req.params.uploadId });
        if (!uploadDoc) throw new HttpError(404, 'No está esa subida.', 'UPLOAD');
        const offset = Number(req.headers['x-upload-offset'] || 0);
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const updated = await appendChunk(uploadDoc, body, offset);
        res.json({ received: updated.received, expected: updated.expectedSize });
    }));

    app.post('/api/grok/noticias/:id/material/:uploadId/completar', requireGrok, asyncRoute(async (req, res) => {
        const uploadDoc = await Upload.findOne({ uploadId: req.params.uploadId });
        if (!uploadDoc) throw new HttpError(404, 'No está esa subida.', 'UPLOAD');
        if (uploadDoc.expectedSize && uploadDoc.received < uploadDoc.expectedSize) {
            throw new HttpError(409, 'La subida todavía está incompleta.', 'OFFSET');
        }
        const result = await processUpload(uploadDoc);
        res.json({ uploadId: result.upload.uploadId, estado: result.event.state, materiales: result.assets.length });
    }));

    app.post('/api/grok/noticias/:id/material/:uploadId/reintentar', requireGrok, asyncRoute(async (req, res) => {
        const uploadDoc = await Upload.findOne({ uploadId: req.params.uploadId });
        if (!uploadDoc) throw new HttpError(404, 'No está esa subida.', 'UPLOAD');
        const result = await processUpload(uploadDoc);
        res.json({ uploadId: result.upload.uploadId, estado: result.event.state, materiales: result.assets.length });
    }));

    app.get('/api/admin/tablero', requireAdmin, asyncRoute(async (req, res) => {
        await ensureCatalog();
        const counts = await countsByState();
        const settings = await loadSettings();
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        const publishedToday = await Event.countDocuments({ state: { $in: ['PUBLISHED', 'TTS_READY'] }, updatedAt: { $gte: today } });
        const last = await Run.findOne({ kind: 'radar' }).sort({ createdAt: -1 }).lean();
        const feeds = await Feed.find().select('active country lastError consecutiveFailures circuitOpenUntil').lean();
        const now = new Date();
        const activas = feeds.filter((item) => item.active);
        const conError = activas.filter((item) => item.consecutiveFailures > 0 || (item.circuitOpenUntil && item.circuitOpenUntil > now));
        const paises = new Set(activas.map((item) => item.country).filter(Boolean));
        res.json({
            counts,
            labels: STATE_LABELS,
            publishedToday,
            files: await Asset.countDocuments({ superseded: false, linkOnly: false }),
            resumen: {
                fuentes: feeds.length,
                fuentesActivas: activas.length,
                fuentesConError: conError.length,
                paises: paises.size,
                menciones: last ? last.mentions : 0,
                agrupados: last ? last.clusters : 0,
                pendientesPuntuacion: counts.PENDING_SELECTION || 0,
                seleccionados: (counts.SELECTED || 0) + (counts.ARTICLE_EXTRACTING || 0) + (counts.ARTICLE_READY || 0),
                enviadosGrok: (counts.PENDING_GROK || 0) + (counts.GROK_WORKING || 0),
                materiales: (counts.MATERIAL_UPLOADED || 0) + (counts.ASSET_VALIDATION || 0) + (counts.READY_FOR_WRITING || 0),
                redactadas: (counts.WRITING || 0) + (counts.EDITORIAL_VALIDATION || 0) + (counts.READY_TO_PUBLISH || 0) + (counts.PUBLISHED || 0) + (counts.TTS_READY || 0),
                publicadas: (counts.PUBLISHED || 0) + (counts.TTS_READY || 0)
            },
            bands: last && last.bands ? last.bands : {},
            lastRadar: last ? {
                finishedAt: last.finishedAt,
                mentions: last.mentions,
                clusters: last.clusters,
                selected: last.selected,
                avisos: last.avisos,
                capabilities: last.capabilities,
                bands: last.bands || {},
                byCountry: last.byCountry || [],
                bySource: last.bySource || []
            } : null,
            config: publicConfig(settings)
        });
    }));

    app.get('/api/admin/radar', requireAdmin, asyncRoute(async (req, res) => {
        const runs = await Run.find({ kind: 'radar' }).sort({ createdAt: -1 }).limit(12).lean();
        res.json({ runs, config: publicConfig() });
    }));

    app.post('/api/admin/radar/ciclo', requireAdmin, asyncRoute(async (req, res) => {
        const result = await cycle();
        res.json(result);
    }));

    app.get('/api/admin/noticias', requireAdmin, asyncRoute(async (req, res) => {
        const vista = String(req.query.vista || '');
        const filter = {};
        if (VISTAS[vista]) filter.state = { $in: VISTAS[vista] };
        else if (req.query.estado) filter.state = String(req.query.estado);
        if (req.query.pais) filter.country = String(req.query.pais);
        if (req.query.banda) filter.selectionBand = String(req.query.banda);
        const events = await Event.find(filter).sort({ score: -1, updatedAt: -1 }).limit(80);
        res.json({ noticias: events.map((event) => present(event)) });
    }));

    app.get('/api/admin/noticias/:id', requireAdmin, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        const sources = await Source.find({ eventId: event._id }).lean();
        const assets = await Asset.find({ eventId: event._id, superseded: false }).lean();
        const pack = await Package.findOne({ eventId: event._id, active: true }).lean();
        res.json({ noticia: present(event), fuentes: sources, materiales: assets.map(publicAsset), paquete: pack ? pack.payload : null });
    }));

    app.post('/api/admin/noticias/:id/accion', requireAdmin, asyncRoute(async (req, res) => {
        const event = await findEvent(req.params.id);
        const result = await runAction(event, req.body || {});
        const fresh = await Event.findById(event._id);
        res.json({ noticia: present(fresh), resultado: result && result.state ? result.state : fresh.state });
    }));

    app.get('/api/admin/configuracion', requireAdmin, asyncRoute(async (req, res) => {
        res.json({ config: publicConfig(await loadSettings()) });
    }));

    app.put('/api/admin/configuracion', requireAdmin, asyncRoute(async (req, res) => {
        const saved = await saveSettings(req.body || {});
        res.json({ config: publicConfig(saved) });
    }));

    app.get('/api/admin/fuentes', requireAdmin, asyncRoute(async (req, res) => {
        await ensureCatalog();
        const feeds = await Feed.find().sort({ country: 1, name: 1 }).lean();
        res.json({
            fuentes: feeds.map(publicFeed),
            resumen: feedSummary(feeds)
        });
    }));

    app.post('/api/admin/fuentes', requireAdmin, asyncRoute(async (req, res) => {
        const body = req.body || {};
        const name = String(body.name || '').trim();
        const url = String(body.url || '').trim();
        if (!name) throw new HttpError(400, 'La fuente necesita un nombre.', 'FUENTE');
        const method = ['rss', 'gdelt', 'trends', 'json', 'unavailable'].includes(body.method) ? body.method : 'rss';
        if (method !== 'unavailable' && !url) throw new HttpError(400, 'La fuente necesita una URL.', 'FUENTE');
        const key = `manual-${Date.now().toString(36)}`;
        const feed = await Feed.create({
            key,
            name,
            country: String(body.country || '').trim().toLowerCase(),
            language: String(body.language || 'es').trim().toLowerCase(),
            url,
            mediaType: String(body.mediaType || 'diario'),
            categories: Array.isArray(body.categories) ? body.categories.map(String) : ['general'],
            priority: Number(body.priority) || 2,
            method,
            active: body.active !== false,
            intervalMs: Math.max(60000, Number(body.intervalMs) || 30 * 60 * 1000),
            timeoutMs: Math.max(3000, Number(body.timeoutMs) || 12000),
            note: String(body.note || '')
        });
        res.status(201).json({ fuente: publicFeed(feed) });
    }));

    app.patch('/api/admin/fuentes/:id', requireAdmin, asyncRoute(async (req, res) => {
        const feed = await Feed.findById(req.params.id);
        if (!feed) throw new HttpError(404, 'No está esa fuente.', 'FUENTE');
        const body = req.body || {};
        ['name', 'country', 'language', 'url', 'mediaType', 'method', 'note'].forEach((field) => {
            if (body[field] != null) feed[field] = String(body[field]).trim();
        });
        if (body.priority != null) feed.priority = Number(body.priority) || feed.priority;
        if (body.intervalMs != null) feed.intervalMs = Math.max(60000, Number(body.intervalMs) || feed.intervalMs);
        if (body.timeoutMs != null) feed.timeoutMs = Math.max(3000, Number(body.timeoutMs) || feed.timeoutMs);
        if (body.active != null) feed.active = Boolean(body.active);
        if (body.categories) feed.categories = Array.isArray(body.categories) ? body.categories.map(String) : feed.categories;
        if (body.active === true) {
            feed.circuitOpenUntil = null;
            feed.consecutiveFailures = 0;
        }
        await feed.save();
        res.json({ fuente: publicFeed(feed) });
    }));

    app.post('/api/admin/fuentes/:id/probar', requireAdmin, asyncRoute(async (req, res) => {
        const result = await testFeed(req.params.id);
        if (!result) throw new HttpError(404, 'No está esa fuente.', 'FUENTE');
        res.json({
            fuente: publicFeed(result.feed),
            menciones: result.mentions.length,
            error: result.error ? result.error.message : ''
        });
    }));

    app.get('/api/admin/errores', requireAdmin, asyncRoute(async (req, res) => {
        const errors = await Failure.find().sort({ createdAt: -1 }).limit(80).lean();
        res.json({ errores: errors });
    }));

    app.get('/api/admin/estadisticas', requireAdmin, asyncRoute(async (req, res) => {
        const counts = await countsByState();
        const byCountry = await Event.aggregate([
            { $match: { state: { $nin: ['DISCARDED'] } } },
            { $group: { _id: '$country', noticias: { $sum: 1 }, puntaje: { $avg: '$score' } } },
            { $sort: { noticias: -1 } }
        ]);
        res.json({
            counts,
            porPais: byCountry.map((row) => ({ pais: row._id, nombre: countryName(row._id), noticias: row.noticias, puntajeMedio: Math.round(row.puntaje || 0) })),
            catalogo: { paises: COUNTRIES, categorias: CATEGORIES }
        });
    }));

    app.get('/api/produccion/:code', requireAdmin, asyncRoute(async (req, res) => {
        const pack = await Package.findOne({ code: req.params.code, active: true }).lean();
        if (!pack) throw new HttpError(404, 'Todavía no hay paquete de producción.', 'TTS');
        res.json(pack.payload);
    }));

    app.use('/estaticos', express.static(PUBLIC, { index: false, maxAge: 0 }));
    app.get('/', (req, res) => res.sendFile(path.join(PUBLIC, 'grok.html')));
    app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC, 'admin.html')));
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        const status = error.status || 500;
        if (status >= 500) console.error('[Noticias.lat 2]', error.message);
        res.status(status).json({ error: status >= 500 ? 'Error interno del pipeline.' : error.message, code: error.code || 'ERROR' });
    });
    return app;
}

function publicSource(source) {
    return {
        medio: source.outlet,
        titulo: source.title,
        url: source.url,
        pais: source.country,
        fecha: source.publishedAt,
        resumen: source.summary,
        imagen: source.image,
        plataforma: source.platform,
        tipo: source.kind,
        principal: Boolean(source.primary)
    };
}

function publicAsset(asset) {
    return {
        id: asset._id,
        filename: asset.filename,
        type: asset.type,
        description: asset.description,
        sourceUrl: asset.sourceUrl,
        sourceName: asset.sourceName,
        publishedAt: asset.publishedAt,
        location: asset.location,
        locationVerified: asset.locationVerified,
        rightsStatus: asset.rightsStatus,
        illustrative: asset.illustrative,
        archive: asset.archive,
        linkOnly: asset.linkOnly,
        r2Key: asset.r2Key,
        publicUrl: asset.publicUrl,
        bytes: asset.bytes,
        storage: asset.storage
    };
}

function publicFeed(feed) {
    return {
        id: feed._id,
        key: feed.key,
        name: feed.name,
        country: feed.country,
        countryName: countryName(feed.country),
        language: feed.language,
        url: feed.url,
        mediaType: feed.mediaType,
        categories: feed.categories || [],
        priority: feed.priority,
        method: feed.method,
        active: feed.active,
        intervalMs: feed.intervalMs,
        timeoutMs: feed.timeoutMs,
        system: Boolean(feed.system),
        note: feed.note || '',
        lastQueryAt: feed.lastQueryAt,
        lastSuccessAt: feed.lastSuccessAt,
        lastStatus: feed.lastStatus || '',
        lastError: feed.lastError || '',
        lastCount: feed.lastCount || 0,
        consecutiveFailures: feed.consecutiveFailures || 0,
        circuitOpenUntil: feed.circuitOpenUntil,
        recentErrors: feed.recentErrors || []
    };
}

function feedSummary(feeds) {
    const now = new Date();
    const activas = feeds.filter((item) => item.active);
    return {
        fuentes: feeds.length,
        activas: activas.length,
        inactivas: feeds.length - activas.length,
        conError: activas.filter((item) => item.consecutiveFailures > 0 || (item.circuitOpenUntil && new Date(item.circuitOpenUntil) > now)).length,
        paises: new Set(activas.map((item) => item.country).filter(Boolean)).size
    };
}

function publicConfig(settings) {
    const limits = config();
    const editorial = settings || {};
    return {
        pipeline: limits.mode,
        legadoActivo: limits.legacy,
        objetivoDiario: editorial.dailyTarget || limits.dailyTarget,
        puntajeMinimo: editorial.autoSelectMin || limits.autoSelectMin,
        puntajeAutomatico: editorial.autoSelectMin || limits.autoSelectMin,
        puntajeEvaluacion: editorial.reviewMin != null ? editorial.reviewMin : limits.reviewMin,
        puntajeMuyAlto: editorial.veryHighMin || limits.veryHighMin,
        concurrencia: editorial.fetchConcurrency || limits.fetchConcurrency,
        timeoutMs: editorial.sourceTimeoutMs || limits.sourceTimeoutMs,
        fotosMinimas: limits.minImages,
        videosMinimos: limits.minVideos,
        r2: configured(),
        editorialAutomatica: limits.autoEditorial
    };
}

async function countsByState() {
    const rows = await Event.aggregate([{ $group: { _id: '$state', n: { $sum: 1 } } }]);
    const counts = {};
    rows.forEach((row) => { counts[row._id] = row.n; });
    return counts;
}

async function runAction(event, body) {
    const action = body.accion;
    const reason = String(body.motivo || '').trim();
    if (action === 'descartar') {
        if (!reason) throw new HttpError(400, 'Descartar pide un motivo.', 'MOTIVO');
        if (event.state !== 'DISCARDED') {
            if (!canTransition(event.state, 'DISCARDED')) throw new HttpError(409, 'Ese estado no se puede descartar.', 'ESTADO');
            await transition(event, 'DISCARDED', 'admin', reason);
        }
        event.discardedReason = reason;
        event.claimedBy = '';
        await event.save();
        return event;
    }
    if (action === 'restaurar') {
        await transition(event, 'PENDING_SELECTION', 'admin', reason || 'Vuelve al radar.');
        return event;
    }
    if (action === 'reintentar_extraccion') return extractEvent(event);
    if (action === 'reintentar_investigacion') {
        if (event.state !== 'PENDING_GROK') await transition(event, 'PENDING_GROK', 'admin', reason || 'Se reabre la investigación.');
        event.claimedBy = '';
        event.claimedAt = null;
        await event.save();
        return event;
    }
    if (action === 'seleccionar') {
        if (event.state === 'DETECTED') await transition(event, 'PENDING_SELECTION', 'admin', reason || 'Pasa a evaluación.');
        if (event.state !== 'PENDING_SELECTION') throw new HttpError(409, 'Solo se selecciona una noticia que sigue en evaluación.', 'ESTADO');
        event.selectedDay = dayKey(new Date());
        event.selectionBand = 'manual';
        event.priority = 'manual';
        event.selectionReason = reason || 'Selección editorial manual.';
        await event.save();
        await transition(event, 'SELECTED', 'admin', event.selectionReason);
        return event;
    }
    if (action === 'enviar_a_grok') {
        await transition(event, 'PENDING_GROK', 'admin', reason || 'Se envía a investigación con el material disponible.');
        return event;
    }
    if (action === 'aceptar_parcial') {
        await transition(event, 'READY_FOR_WRITING', 'admin', reason || 'Material parcial aceptado.');
        if (config().autoEditorial) return writeEvent(event);
        return event;
    }
    if (action === 'reprocesar') return writeEvent(event);
    if (action === 'reanudar') {
        if (['SELECTED', 'ARTICLE_EXTRACTING', 'FAILED', 'ARTICLE_READY'].includes(event.state)) return extractEvent(event);
        if (event.state === 'MATERIAL_UPLOADING') {
            const pending = await Upload.findOne({ eventId: event._id }).sort({ createdAt: -1 });
            if (!pending) throw new HttpError(404, 'No hay una subida para reanudar.', 'UPLOAD');
            return processUpload(pending);
        }
        if (['MATERIAL_UPLOADED', 'ASSET_VALIDATION'].includes(event.state)) return validateAssets(event);
        if (['PUBLISHED', 'TTS_READY'].includes(event.state)) return writePackage(event);
        if (['READY_FOR_WRITING', 'WRITING', 'REVIEW_REQUIRED'].includes(event.state)) return writeEvent(event);
        throw new HttpError(409, 'No hay un paso pendiente para reanudar.', 'ESTADO');
    }
    throw new HttpError(400, 'Acción desconocida.', 'ACCION');
}

module.exports = { router, present };
