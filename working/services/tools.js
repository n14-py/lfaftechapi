const fs = require('fs');
const path = require('path');
const { Investigation, Source, Asset, Production, Audit, User, Tag, EditJob, YoutubeLink, AiRun, Notification } = require('../models');
const { HttpError } = require('../errors');
const { scopeFilter, findInvestigation } = require('./dossier');
const { record } = require('./audit');
const { hashPassword } = require('../security');
const { cleanLine, escapeRegex, posibleDuplicado } = require('../domain');
const { BACKUPS, ensureDirs } = require('../paths');
const { ffmpegAvailable } = require('../ffmpegPlan');
const { geminiStatus } = require('./ai');
const { channelsStatus } = require('./youtube');

ensureDirs();

async function search(q, actor) {
    const term = cleanLine(q, 80);
    if (term.length < 2) return { investigaciones: [], fuentes: [], archivos: [] };
    const pattern = new RegExp(escapeRegex(term), 'i');
    const text = { $or: [{ titulo: pattern }, { codigo: pattern }, { textoRecopilado: pattern }, { etiquetas: pattern }, { ciudad: pattern }] };
    const base = scopeFilter(actor);
    const filter = { ...base };
    if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, text];
        delete filter.$or;
    } else {
        Object.assign(filter, text);
    }
    const investigaciones = await Investigation.find(filter).select('codigo titulo estado pais categoria').limit(20).lean();
    const ids = actor && actor.rol !== 'admin'
        ? (await Investigation.find(base).select('_id').lean()).map((item) => item._id)
        : null;
    const sourceFilter = { $or: [{ medio: pattern }, { titulo: pattern }, { url: pattern }, { fragmento: pattern }] };
    const assetFilter = { eliminadoEn: null, $or: [{ nombreOriginal: pattern }, { descripcion: pattern }, { autor: pattern }, { procedencia: pattern }] };
    if (ids) {
        sourceFilter.investigacionId = { $in: ids };
        assetFilter.investigacionId = { $in: ids };
    }
    const [fuentes, archivos] = await Promise.all([
        Source.find(sourceFilter).select('investigacionId medio titulo url').limit(20).lean(),
        Asset.find(assetFilter).select('investigacionId tipo nombreOriginal descripcion derechos').limit(20).lean()
    ]);
    return { investigaciones, fuentes, archivos };
}

async function calendar(query, actor) {
    const campo = query.campo === 'creacion' ? 'createdAt' : 'fechaAcontecimiento';
    const desde = query.desde ? new Date(query.desde) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const hasta = query.hasta ? new Date(query.hasta) : new Date(desde.getFullYear(), desde.getMonth() + 1, 0, 23, 59, 59);
    const filter = { ...scopeFilter(actor), archivada: { $ne: true }, [campo]: { $gte: desde, $lte: hasta } };
    const items = await Investigation.find(filter).select('codigo titulo estado prioridad pais fechaAcontecimiento createdAt').sort({ [campo]: 1 }).limit(300).lean();
    return { campo, desde, hasta, items };
}

async function queue(actor) {
    const filter = {
        ...scopeFilter(actor),
        estado: { $in: ['lista_produccion', 'enviada', 'en_cola', 'procesando', 'error_generacion', 'video_generado'] }
    };
    const items = await Investigation.find(filter).select('codigo titulo estado prioridad pais updatedAt').sort({ prioridadOrden: 1, updatedAt: 1 }).limit(100).lean();
    return { items };
}

async function errorsPanel() {
    const [producciones, ediciones, youtube] = await Promise.all([
        Production.find({ $or: [{ estado: 'error_generacion' }, { error: { $nin: ['', null] } }] }).sort({ updatedAt: -1 }).limit(40).lean(),
        EditJob.find({ estado: 'error' }).sort({ updatedAt: -1 }).limit(20).lean(),
        YoutubeLink.find({ errorSincronizacion: { $nin: ['', null] } }).sort({ updatedAt: -1 }).limit(20).select('videoId errorSincronizacion investigacionId ultimaActualizacion').lean()
    ]);
    return { producciones, ediciones, youtube };
}

async function activity(query) {
    const page = Math.max(1, Number(query.pagina) || 1);
    const limit = 40;
    const [items, total] = await Promise.all([
        Audit.find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Audit.countDocuments({})
    ]);
    return { items, total, pagina: page, paginas: Math.max(1, Math.ceil(total / limit)) };
}

async function duplicates() {
    const list = await Investigation.find({ eliminadoEn: null, archivada: { $ne: true } })
        .select('codigo titulo pais categoria estado')
        .sort({ createdAt: -1 })
        .limit(800)
        .lean();
    const pairs = [];
    for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
            const match = posibleDuplicado(list[i], list[j]);
            if (!match) continue;
            pairs.push({ a: list[i], b: list[j], motivo: match.motivo, puntaje: match.puntaje });
            if (pairs.length >= 80) break;
        }
        if (pairs.length >= 80) break;
    }
    const urls = await Source.aggregate([
        { $match: { url: { $nin: ['', null] } } },
        { $group: { _id: '$url', ids: { $addToSet: '$investigacionId' }, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $limit: 40 }
    ]);
    return { pares: pairs, urls };
}

async function exportOne(investigation) {
    const { loadDossier } = require('./dossier');
    const dossier = await loadDossier(investigation);
    const [historial, corridas, producciones] = await Promise.all([
        require('../models').Revision.find({ investigacionId: investigation._id }).sort({ createdAt: 1 }).lean(),
        AiRun.find({ investigacionId: investigation._id }).sort({ createdAt: 1 }).lean(),
        Production.find({ investigacionId: investigation._id }).sort({ createdAt: 1 }).lean()
    ]);
    return {
        version: 1,
        exportadoEn: new Date().toISOString(),
        ...dossier,
        historial,
        corridas,
        producciones
    };
}

async function backupMetadata(actor, ip) {
    const [investigaciones, fuentes, archivos, fragmentos, producciones, youtube, corridas, notificaciones] = await Promise.all([
        Investigation.find({}).lean(),
        Source.find({}).lean(),
        Asset.find({}).select('-__v').lean(),
        require('../models').Clip.find({}).lean(),
        Production.find({}).lean(),
        YoutubeLink.find({}).lean(),
        AiRun.find({}).lean(),
        Notification.find({}).lean()
    ]);
    const payload = {
        version: 1,
        generadoEn: new Date().toISOString(),
        nota: 'Respaldo de metadatos. Los archivos audiovisuales quedan en storage/working y no se embeben.',
        investigaciones,
        fuentes,
        archivos,
        fragmentos,
        producciones,
        youtube,
        corridas,
        notificaciones
    };
    const filename = `working-metadata-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const full = path.join(BACKUPS, filename);
    await fs.promises.writeFile(full, JSON.stringify(payload));
    await record({ accion: 'respaldo', actor: actor.sub, entidad: 'sistema', entidadId: filename, detalle: `${investigaciones.length} investigaciones`, ip });
    return { archivo: filename, investigaciones: investigaciones.length, bytes: Buffer.byteLength(JSON.stringify(payload)) };
}

function readBackup(name) {
    const filename = path.basename(String(name || ''));
    if (!filename.endsWith('.json') || !filename.startsWith('working-metadata-')) {
        throw new HttpError(400, 'El respaldo pedido no es válido.', 'RESPALDO');
    }
    const full = path.join(BACKUPS, filename);
    if (!full.startsWith(BACKUPS) || !fs.existsSync(full)) {
        throw new HttpError(404, 'No se encontró el respaldo.', 'NO_ENCONTRADA');
    }
    return { filename, full };
}

function listBackups() {
    if (!fs.existsSync(BACKUPS)) return [];
    return fs.readdirSync(BACKUPS)
        .filter((name) => name.startsWith('working-metadata-') && name.endsWith('.json'))
        .sort()
        .reverse()
        .slice(0, 20);
}

async function createUser(body, actor, ip) {
    if (!actor || actor.rol !== 'admin') throw new HttpError(403, 'Solo un administrador puede crear usuarios.', 'PROHIBIDO');
    const nombre = cleanLine(body.nombre, 80);
    const email = cleanLine(body.email, 160).toLowerCase();
    const password = String(body.password || '');
    const rol = body.rol === 'admin' ? 'admin' : 'investigador';
    if (!nombre || !email || !email.includes('@')) throw new HttpError(400, 'Nombre y correo son obligatorios.', 'VALIDACION');
    if (password.length < 10 || password.length > 200) throw new HttpError(400, 'La contraseña tiene que tener entre 10 y 200 caracteres.', 'VALIDACION');
    const exists = await User.findOne({ email });
    if (exists) throw new HttpError(409, 'Ya existe un usuario con ese correo.', 'USUARIO');
    const user = await User.create({ nombre, email, rol, passwordHash: hashPassword(password), activo: true });
    await record({ accion: 'usuario', actor: actor.sub, entidad: 'usuario', entidadId: user._id, detalle: email, ip });
    return { id: user._id, nombre: user.nombre, email: user.email, rol: user.rol, activo: user.activo };
}

async function listUsers() {
    const items = await User.find({}).select('nombre email rol activo createdAt').sort({ createdAt: 1 }).lean();
    return { items };
}

async function updateUser(userId, body, actor, ip) {
    if (!actor || actor.rol !== 'admin') throw new HttpError(403, 'Solo un administrador puede editar usuarios.', 'PROHIBIDO');
    const user = await User.findById(userId);
    if (!user) throw new HttpError(404, 'No se encontró el usuario.', 'NO_ENCONTRADA');
    if (Object.prototype.hasOwnProperty.call(body, 'activo')) user.activo = Boolean(body.activo);
    if (body.rol === 'admin' || body.rol === 'investigador') user.rol = body.rol;
    if (body.nombre) user.nombre = cleanLine(body.nombre, 80);
    await user.save();
    await record({ accion: 'usuario_editar', actor: actor.sub, entidad: 'usuario', entidadId: user._id, detalle: user.email, ip });
    return { id: user._id, nombre: user.nombre, email: user.email, rol: user.rol, activo: user.activo };
}

async function assignInvestigation(key, body, actor, ip) {
    if (!actor || actor.rol !== 'admin') throw new HttpError(403, 'Solo un administrador asigna investigaciones.', 'PROHIBIDO');
    const investigation = await findInvestigation(key, actor);
    if (!body || !body.usuarioId) {
        investigation.asignadoA = null;
    } else {
        const user = await User.findById(body.usuarioId);
        if (!user || !user.activo) throw new HttpError(404, 'No se encontró el usuario.', 'NO_ENCONTRADA');
        investigation.asignadoA = user._id;
    }
    await investigation.save();
    await record({ accion: 'asignar', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: String(investigation.asignadoA || ''), ip });
    return investigation.toObject();
}

async function tags() {
    const items = await Tag.find({}).sort({ nombre: 1 }).limit(200).lean();
    return { items };
}

async function addTag(body) {
    const nombre = cleanLine(body && body.nombre, 40).replace(/^#/, '');
    if (!nombre) throw new HttpError(400, 'La etiqueta está vacía.', 'VALIDACION');
    await Tag.updateOne({ nombre }, { $setOnInsert: { nombre } }, { upsert: true });
    return { nombre };
}

async function salud() {
    const ffmpeg = await ffmpegAvailable();
    let almacenamiento = 'listo';
    try {
        const probe = path.join(BACKUPS, '.probe');
        await fs.promises.writeFile(probe, 'ok');
        await fs.promises.unlink(probe);
    } catch (error) {
        almacenamiento = 'sin_escritura';
    }
    const telegramListo = Boolean(process.env.WORKING_TELEGRAM_BOT_TOKEN && process.env.WORKING_TELEGRAM_CHAT_ID);
    const correoListo = Boolean(process.env.WORKING_SMTP_HOST && process.env.WORKING_SMTP_FROM && process.env.WORKING_NOTIFY_EMAIL);
    return {
        ffmpeg,
        gemini: geminiStatus(),
        youtube: channelsStatus(),
        basePublica: Boolean(process.env.WORKING_PUBLIC_BASE_URL || process.env.PUBLIC_BASE_URL),
        almacenamiento,
        limites: {
            imagenMb: Number(process.env.WORKING_MAX_IMAGE_MB) || 15,
            videoMb: Number(process.env.WORKING_MAX_VIDEO_MB) || 512
        },
        telegram: {
            preparado: true,
            configurado: telegramListo,
            faltan: ['WORKING_TELEGRAM_BOT_TOKEN', 'WORKING_TELEGRAM_CHAT_ID'].filter((key) => !process.env[key])
        },
        correo: {
            preparado: true,
            configurado: correoListo,
            faltan: ['WORKING_SMTP_HOST', 'WORKING_SMTP_FROM', 'WORKING_NOTIFY_EMAIL'].filter((key) => !process.env[key])
        }
    };
}

module.exports = {
    search,
    calendar,
    queue,
    errorsPanel,
    activity,
    duplicates,
    exportOne,
    backupMetadata,
    readBackup,
    listBackups,
    createUser,
    listUsers,
    updateUser,
    assignInvestigation,
    tags,
    addTag,
    salud
};
