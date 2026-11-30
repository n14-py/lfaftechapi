const crypto = require('crypto');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { HttpError } = require('./errors');
const { TMP, ensureDirs } = require('./paths');
const {
    readCookie,
    readSession,
    signSession,
    sessionCookie,
    clearSessionCookie,
    rateLimit,
    clientIp
} = require('./security');
const { catalogo } = require('./constants');
const { login } = require('./services/session');
const { findInvestigation, loadDossier } = require('./services/dossier');
const investigations = require('./services/investigations');
const sources = require('./services/sources');
const assets = require('./services/assets');
const clips = require('./services/clips');
const { fetchMetadata } = require('./services/metadata');
const videoEdit = require('./services/videoEdit');
const ai = require('./services/ai');
const production = require('./services/production');
const youtube = require('./services/youtube');
const dashboard = require('./services/dashboard');
const tools = require('./services/tools');
const { Notification } = require('./models');
const { buildPackage } = require('./domain');

ensureDirs();

const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, TMP),
        filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex'))
    }),
    limits: {
        fileSize: (Number(process.env.WORKING_MAX_VIDEO_MB) || 512) * 1024 * 1024,
        files: 8
    }
});

function wrap(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function requireActor(req, res, next) {
    const actor = readSession(readCookie(req, 'nlw_session'), Date.now());
    if (!actor) return res.status(401).json({ error: 'Tenés que iniciar sesión.', code: 'SESION' });
    req.actor = { sub: actor.sub, nombre: actor.nombre, rol: actor.rol, origen: actor.origen };
    return next();
}

function requireAdmin(req, res, next) {
    if (!req.actor || req.actor.rol !== 'admin') {
        return res.status(403).json({ error: 'Esta acción es solo del administrador.', code: 'PROHIBIDO' });
    }
    return next();
}

function requireHeader(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (req.path === '/sesion' && req.method === 'POST') return next();
    if (req.get('x-working-request') !== '1') {
        return res.status(403).json({ error: 'Falta la cabecera de protección del panel.', code: 'CSRF' });
    }
    return next();
}

function apiRouter() {
    const api = express.Router();
    api.use(requireHeader);
    api.use(rateLimit({ name: 'working', limit: 300, windowMs: 60 * 1000 }));

    api.get('/salud-publica', (req, res) => {
        res.json({ modulo: 'noticias-lat-working', estado: 'ok' });
    });

    api.post('/sesion', rateLimit({ name: 'login', limit: 8, windowMs: 10 * 60 * 1000 }), wrap(async (req, res) => {
        const actor = await login(req.body || {}, clientIp(req));
        const token = signSession(actor, Date.now());
        res.setHeader('Set-Cookie', sessionCookie(token, req));
        res.json({ autenticado: true, nombre: actor.nombre, rol: actor.rol });
    }));

    api.get('/sesion', (req, res) => {
        const actor = readSession(readCookie(req, 'nlw_session'), Date.now());
        if (!actor) return res.json({ autenticado: false });
        res.json({ autenticado: true, nombre: actor.nombre, rol: actor.rol });
    });

    api.use(requireActor);

    api.delete('/sesion', (req, res) => {
        res.setHeader('Set-Cookie', clearSessionCookie(req));
        res.json({ ok: true });
    });

    api.get('/catalogo', (req, res) => res.json(catalogo()));
    api.get('/salud', requireAdmin, wrap(async (req, res) => res.json(await tools.salud())));
    api.get('/tablero', requireAdmin, wrap(async (req, res) => res.json(await dashboard.tablero())));
    api.get('/rentabilidad', requireAdmin, wrap(async (req, res) => res.json(await dashboard.rentabilidad(req.query.orden))));

    api.get('/investigaciones', wrap(async (req, res) => res.json(await investigations.listInvestigations(req.query, req.actor))));
    api.post('/investigaciones', wrap(async (req, res) => {
        res.status(201).json(await investigations.createInvestigation(req.body || {}, req.actor, clientIp(req)));
    }));
    api.get('/investigaciones/:id', wrap(async (req, res) => {
        const investigation = await findInvestigation(req.params.id, req.actor);
        res.json(await loadDossier(investigation));
    }));
    api.patch('/investigaciones/:id', wrap(async (req, res) => {
        res.json(await investigations.updateInvestigation(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.post('/investigaciones/:id/duplicar', wrap(async (req, res) => {
        res.status(201).json(await investigations.duplicateInvestigation(req.params.id, req.actor, clientIp(req)));
    }));
    api.post('/investigaciones/:id/archivar', wrap(async (req, res) => {
        res.json(await investigations.archiveInvestigation(req.params.id, req.actor, clientIp(req)));
    }));
    api.delete('/investigaciones/:id', wrap(async (req, res) => {
        res.json(await investigations.deleteInvestigation(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.get('/investigaciones/:id/historial', wrap(async (req, res) => res.json(await investigations.history(req.params.id, req.actor))));
    api.post('/investigaciones/:id/restaurar', wrap(async (req, res) => {
        res.json(await investigations.restoreRevision(req.params.id, req.body && req.body.revisionId, req.actor, clientIp(req)));
    }));
    api.get('/investigaciones/:id/vista', wrap(async (req, res) => res.json(await investigations.quickView(req.params.id, req.actor))));
    api.get('/investigaciones/:id/exportar', wrap(async (req, res) => {
        const investigation = await findInvestigation(req.params.id, req.actor);
        const payload = await tools.exportOne(investigation);
        res.setHeader('Content-Disposition', `attachment; filename="${investigation.codigo}.json"`);
        res.json(payload);
    }));
    api.get('/investigaciones/:id/paquete', wrap(async (req, res) => {
        const investigation = await findInvestigation(req.params.id, req.actor);
        res.json(buildPackage(await loadDossier(investigation)));
    }));
    api.post('/investigaciones/:id/notas', wrap(async (req, res) => {
        res.status(201).json(await investigations.addNote(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.post('/investigaciones/:id/asignar', requireAdmin, wrap(async (req, res) => {
        res.json(await tools.assignInvestigation(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));

    api.post('/investigaciones/:id/fuentes', wrap(async (req, res) => {
        res.status(201).json(await sources.addSource(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.patch('/fuentes/:id', wrap(async (req, res) => res.json(await sources.updateSource(req.params.id, req.body || {}, req.actor, clientIp(req)))));
    api.delete('/fuentes/:id', wrap(async (req, res) => res.json(await sources.removeSource(req.params.id, req.actor, clientIp(req)))));
    api.post('/metadatos', rateLimit({ name: 'meta', limit: 30, windowMs: 60 * 1000 }), wrap(async (req, res) => {
        res.json(await fetchMetadata(req.body && req.body.url));
    }));

    api.post('/investigaciones/:id/archivos', upload.array('archivos', 8), wrap(async (req, res) => {
        const investigation = await findInvestigation(req.params.id, req.actor);
        const created = [];
        for (const file of req.files || []) {
            created.push(await assets.ingestFile({
                tempPath: file.path,
                originalName: file.originalname,
                investigation,
                actor: req.actor,
                ip: clientIp(req),
                origenCarga: req.query.origen === 'portapapeles' ? 'portapapeles' : 'archivo'
            }));
        }
        res.status(201).json({ archivos: created });
    }));
    api.post('/investigaciones/:id/enlaces', wrap(async (req, res) => {
        res.status(201).json(await assets.addLink(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.patch('/archivos/:id', wrap(async (req, res) => res.json(await assets.updateAsset(req.params.id, req.body || {}, req.actor, clientIp(req)))));
    api.delete('/archivos/:id', wrap(async (req, res) => res.json(await assets.removeAsset(req.params.id, req.actor, clientIp(req)))));
    api.post('/investigaciones/:id/archivos/orden', wrap(async (req, res) => {
        res.json({ archivos: await assets.reorder(req.params.id, req.body && req.body.ids, req.actor) });
    }));
    api.get('/archivos/:id/contenido', wrap(async (req, res) => {
        const asset = await assets.findAsset(req.params.id, req.actor);
        assets.sendContent(req, res, asset);
    }));
    api.get('/archivos/:id/miniatura', wrap(async (req, res) => {
        const asset = await assets.findAsset(req.params.id, req.actor);
        assets.sendThumb(res, asset);
    }));
    api.get('/biblioteca', wrap(async (req, res) => res.json(await assets.library(req.query, req.actor))));

    api.post('/archivos/:id/fragmentos', wrap(async (req, res) => {
        res.status(201).json(await clips.addClip(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.patch('/fragmentos/:id', wrap(async (req, res) => res.json(await clips.updateClip(req.params.id, req.body || {}, req.actor, clientIp(req)))));
    api.delete('/fragmentos/:id', wrap(async (req, res) => res.json(await clips.removeClip(req.params.id, req.actor, clientIp(req)))));

    api.post('/archivos/:id/editar', wrap(async (req, res) => {
        const job = await videoEdit.startEdit(req.params.id, req.body || {}, req.actor, clientIp(req));
        res.status(202).json({ trabajo: job });
    }));
    api.get('/trabajos/:id', wrap(async (req, res) => res.json(await videoEdit.getJob(req.params.id, req.actor))));

    api.post('/investigaciones/:id/ia', rateLimit({ name: 'ia', limit: 12, windowMs: 60 * 60 * 1000 }), wrap(async (req, res) => {
        res.json(await ai.analyze(req.params.id, req.actor, clientIp(req)));
    }));
    api.get('/investigaciones/:id/ia', wrap(async (req, res) => res.json(await ai.listRuns(req.params.id, req.actor))));

    api.post('/investigaciones/:id/produccion', rateLimit({ name: 'produccion', limit: 20, windowMs: 60 * 60 * 1000 }), wrap(async (req, res) => {
        res.status(201).json(await production.sendToProduction(req.params.id, req.body || {}, req.actor, clientIp(req), req));
    }));
    api.get('/investigaciones/:id/produccion', wrap(async (req, res) => res.json(await production.getProduction(req.params.id, req.actor))));
    api.post('/investigaciones/:id/reprocesar', wrap(async (req, res) => {
        const body = { ...(req.body || {}), reproceso: true };
        res.status(201).json(await production.sendToProduction(req.params.id, body, req.actor, clientIp(req), req));
    }));
    api.post('/produccion/actualizar', requireAdmin, wrap(async (req, res) => res.json(await production.refreshLinked(80))));

    api.post('/investigaciones/:id/youtube', wrap(async (req, res) => {
        res.status(201).json(await youtube.associate(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));
    api.post('/youtube/:id/sincronizar', wrap(async (req, res) => res.json(await youtube.syncLink(req.params.id, req.actor, clientIp(req)))));
    api.delete('/youtube/:id', wrap(async (req, res) => res.json(await youtube.removeLink(req.params.id, req.actor, clientIp(req)))));

    api.get('/notificaciones', wrap(async (req, res) => {
        const filter = {};
        if (req.actor.rol !== 'admin') filter.destinatario = req.actor.sub;
        const items = await Notification.find(filter).sort({ createdAt: -1 }).limit(80).lean();
        const noLeidas = await Notification.countDocuments({ ...filter, leidaEn: null });
        res.json({ items, noLeidas });
    }));
    api.post('/notificaciones/leidas', wrap(async (req, res) => {
        const now = new Date();
        const filter = req.actor.rol === 'admin' ? {} : { destinatario: req.actor.sub };
        if (req.body && req.body.todas) {
            await Notification.updateMany({ ...filter, leidaEn: null }, { $set: { leidaEn: now } });
        } else {
            const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
            await Notification.updateMany({ ...filter, _id: { $in: ids } }, { $set: { leidaEn: now } });
        }
        res.json({ ok: true });
    }));

    api.get('/buscar', wrap(async (req, res) => res.json(await tools.search(req.query.q, req.actor))));
    api.get('/calendario', wrap(async (req, res) => res.json(await tools.calendar(req.query, req.actor))));
    api.get('/cola', wrap(async (req, res) => res.json(await tools.queue(req.actor))));
    api.get('/errores', requireAdmin, wrap(async (req, res) => res.json(await tools.errorsPanel())));
    api.get('/actividad', requireAdmin, wrap(async (req, res) => res.json(await tools.activity(req.query))));
    api.get('/duplicados', requireAdmin, wrap(async (req, res) => res.json(await tools.duplicates())));
    api.get('/etiquetas', wrap(async (req, res) => res.json(await tools.tags())));
    api.post('/etiquetas', wrap(async (req, res) => res.status(201).json(await tools.addTag(req.body || {}))));
    api.get('/respaldo', requireAdmin, wrap(async (req, res) => {
        if (req.query.archivo) {
            const backup = tools.readBackup(req.query.archivo);
            return res.download(backup.full, backup.filename);
        }
        res.json({ archivos: tools.listBackups() });
    }));
    api.post('/respaldo', requireAdmin, rateLimit({ name: 'respaldo', limit: 4, windowMs: 60 * 60 * 1000 }), wrap(async (req, res) => {
        res.status(201).json(await tools.backupMetadata(req.actor, clientIp(req)));
    }));
    api.get('/usuarios', requireAdmin, wrap(async (req, res) => res.json(await tools.listUsers())));
    api.post('/usuarios', requireAdmin, wrap(async (req, res) => {
        res.status(201).json(await tools.createUser(req.body || {}, req.actor, clientIp(req)));
    }));
    api.patch('/usuarios/:id', requireAdmin, wrap(async (req, res) => {
        res.json(await tools.updateUser(req.params.id, req.body || {}, req.actor, clientIp(req)));
    }));

    api.use((req, res) => res.status(404).json({ error: 'No existe ese recurso de Working.', code: 'NO_ENCONTRADO' }));
    api.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error instanceof multer.MulterError) {
            return res.status(400).json({ error: 'El archivo supera el límite permitido.', code: 'LIMITE_ARCHIVO' });
        }
        if (error && error.type === 'entity.too.large') {
            return res.status(413).json({ error: 'El contenido es demasiado grande.', code: 'PAYLOAD' });
        }
        if (error instanceof SyntaxError && error.status === 400) {
            return res.status(400).json({ error: 'El JSON enviado no se pudo leer.', code: 'JSON' });
        }
        const status = error.status || 500;
        if (!(error instanceof HttpError)) console.error('[Working]', error.stack || error.message);
        else if (status >= 500 && status !== 503) console.error('[Working]', error.code || 'ERROR', error.message);
        const message = status >= 500 && !(error instanceof HttpError)
            ? 'Error interno de Working.'
            : (error.message || 'Error interno de Working.');
        return res.status(status).json({ error: message, code: error.code || 'ERROR' });
    });
    return api;
}

module.exports = { apiRouter };
