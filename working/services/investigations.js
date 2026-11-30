const { Investigation, Source, Asset, Clip, Revision, Counter, Tag } = require('../models');
const { HttpError } = require('../errors');
const { findInvestigation, loadDossier, scopeFilter } = require('./dossier');
const { record } = require('./audit');
const {
    cleanLine,
    cleanText,
    hashText,
    enumValue,
    prioridadOrden,
    PAIS_IDS,
    CATEGORIA_IDS,
    PRIORIDAD_IDS,
    EDITORIAL_IDS,
    SISTEMA_IDS,
    etiquetasDe,
    posibleDuplicado,
    escapeRegex
} = require('../domain');

async function nextCode(now) {
    const year = (now || new Date()).getFullYear();
    const doc = await Counter.findByIdAndUpdate(
        `investigacion-${year}`,
        { $inc: { seq: 1 } },
        { new: true, upsert: true }
    );
    return `NL-WRK-${year}-${String(doc.seq).padStart(6, '0')}`;
}

function readChanges(body, current) {
    const changes = {};
    if (Object.prototype.hasOwnProperty.call(body, 'titulo')) {
        changes.titulo = cleanLine(body.titulo, 300) || 'Sin título';
    }
    if (Object.prototype.hasOwnProperty.call(body, 'pais')) {
        changes.pais = enumValue(body.pais, PAIS_IDS, 'País');
    }
    if (Object.prototype.hasOwnProperty.call(body, 'ciudad')) {
        changes.ciudad = cleanLine(body.ciudad, 160);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'categoria')) {
        changes.categoria = enumValue(body.categoria, CATEGORIA_IDS, 'Categoría');
    }
    if (Object.prototype.hasOwnProperty.call(body, 'fechaAcontecimiento')) {
        changes.fechaAcontecimiento = body.fechaAcontecimiento ? new Date(body.fechaAcontecimiento) : null;
        if (changes.fechaAcontecimiento && Number.isNaN(changes.fechaAcontecimiento.getTime())) {
            throw new HttpError(400, 'La fecha del acontecimiento no es válida.', 'VALIDACION');
        }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'fechaPublicacionFuente')) {
        changes.fechaPublicacionFuente = body.fechaPublicacionFuente ? new Date(body.fechaPublicacionFuente) : null;
        if (changes.fechaPublicacionFuente && Number.isNaN(changes.fechaPublicacionFuente.getTime())) {
            throw new HttpError(400, 'La fecha de la fuente no es válida.', 'VALIDACION');
        }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'prioridad')) {
        const prioridad = enumValue(body.prioridad || 'normal', PRIORIDAD_IDS, 'Prioridad') || 'normal';
        changes.prioridad = prioridad;
        changes.prioridadOrden = prioridadOrden(prioridad);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'etiquetas')) {
        changes.etiquetas = etiquetasDe(body.etiquetas);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'observaciones')) {
        changes.observaciones = cleanText(body.observaciones, 8000);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'textoRecopilado')) {
        changes.textoRecopilado = cleanText(body.textoRecopilado, 400000);
        changes.textoHash = hashText(changes.textoRecopilado);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'estado')) {
        const estado = enumValue(body.estado, EDITORIAL_IDS, 'Estado');
        if (current && SISTEMA_IDS.has(current.estado) && estado !== current.estado) {
            throw new HttpError(409, 'Ese estado lo está llevando el seguimiento de producción.', 'ESTADO_SISTEMA');
        }
        changes.estado = estado || 'borrador';
    }
    return changes;
}

function changedPairs(current, changes) {
    const antes = {};
    const despues = {};
    const campos = [];
    for (const key of Object.keys(changes)) {
        if (key === 'prioridadOrden' || key === 'textoHash') continue;
        const previous = current[key] instanceof Date ? current[key].toISOString() : current[key];
        const next = changes[key] instanceof Date ? changes[key].toISOString() : changes[key];
        const prevJson = JSON.stringify(previous ?? null);
        const nextJson = JSON.stringify(next ?? null);
        if (prevJson === nextJson) continue;
        antes[key] = current[key];
        despues[key] = changes[key];
        campos.push(key);
    }
    return { antes, despues, campos };
}

async function rememberTags(tags) {
    for (const nombre of tags || []) {
        await Tag.updateOne({ nombre }, { $setOnInsert: { nombre } }, { upsert: true });
    }
}

async function detectDuplicates(investigation) {
    const candidates = await Investigation.find({
        _id: { $ne: investigation._id },
        eliminadoEn: null,
        archivada: { $ne: true }
    }).select('codigo titulo pais').sort({ updatedAt: -1 }).limit(400).lean();
    const alerts = [];
    for (const candidate of candidates) {
        const match = posibleDuplicado(
            { id: investigation._id, titulo: investigation.titulo },
            { id: candidate._id, titulo: candidate.titulo }
        );
        if (match) {
            alerts.push({
                id: String(candidate._id),
                codigo: candidate.codigo,
                titulo: candidate.titulo,
                motivo: match.motivo,
                puntaje: match.puntaje
            });
        }
        if (alerts.length >= 8) break;
    }
    const urls = await Source.find({
        investigacionId: investigation._id,
        url: { $nin: ['', null] }
    }).select('url').lean();
    for (const source of urls) {
        const others = await Source.find({
            url: source.url,
            investigacionId: { $ne: investigation._id }
        }).select('investigacionId').limit(5).lean();
        for (const other of others) {
            const linked = await Investigation.findOne({ _id: other.investigacionId, eliminadoEn: null }).select('codigo titulo').lean();
            if (!linked) continue;
            if (alerts.some((item) => item.id === String(linked._id))) continue;
            alerts.push({
                id: String(linked._id),
                codigo: linked.codigo,
                titulo: linked.titulo,
                motivo: 'Comparte una URL de fuente',
                puntaje: 1
            });
        }
    }
    investigation.alertasDuplicado = alerts.slice(0, 8);
    await investigation.save();
    return investigation.alertasDuplicado;
}

async function writeRevision(investigation, pair, actor, autoguardado) {
    if (!pair.campos.length) return null;
    const count = await Revision.countDocuments({ investigacionId: investigation._id });
    return Revision.create({
        investigacionId: investigation._id,
        numero: count + 1,
        campos: pair.campos,
        antes: pair.antes,
        despues: pair.despues,
        autoguardado: Boolean(autoguardado),
        actor: actor && actor.sub ? actor.sub : ''
    });
}

async function createInvestigation(body, actor, ip) {
    const changes = readChanges(body || {}, null);
    const codigo = await nextCode();
    const investigation = await Investigation.create({
        codigo,
        titulo: changes.titulo || 'Sin título',
        pais: changes.pais || '',
        ciudad: changes.ciudad || '',
        categoria: changes.categoria || '',
        fechaAcontecimiento: changes.fechaAcontecimiento || null,
        fechaPublicacionFuente: changes.fechaPublicacionFuente || null,
        prioridad: changes.prioridad || 'normal',
        prioridadOrden: prioridadOrden(changes.prioridad || 'normal'),
        etiquetas: changes.etiquetas || [],
        observaciones: changes.observaciones || '',
        textoRecopilado: changes.textoRecopilado || '',
        textoHash: hashText(changes.textoRecopilado || ''),
        estado: changes.estado || 'borrador',
        creadoPor: actor.sub,
        actualizadoPor: actor.sub
    });
    await rememberTags(investigation.etiquetas);
    await detectDuplicates(investigation);
    await record({ accion: 'crear', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: codigo, ip });
    return loadDossier(investigation);
}

async function updateInvestigation(key, body, actor, ip) {
    const investigation = await findInvestigation(key, actor);
    const autoguardado = Boolean(body && body.autoguardado);
    const changes = readChanges(body || {}, investigation);
    const pair = changedPairs(investigation, changes);
    if (pair.campos.length) {
        Object.assign(investigation, changes);
        investigation.actualizadoPor = actor.sub;
        if (autoguardado) investigation.ultimoAutoguardado = new Date();
        await investigation.save();
        await writeRevision(investigation, pair, actor, autoguardado);
        if (changes.etiquetas) await rememberTags(changes.etiquetas);
        if (changes.pais || changes.categoria) {
            await Asset.updateMany(
                { investigacionId: investigation._id },
                { $set: { pais: investigation.pais, categoria: investigation.categoria } }
            );
        }
        await detectDuplicates(investigation);
        if (!autoguardado) {
            await record({
                accion: 'editar',
                actor: actor.sub,
                entidad: 'investigacion',
                entidadId: investigation._id,
                detalle: pair.campos.join(', '),
                ip
            });
        }
    }
    return {
        investigacion: investigation.toObject(),
        alertasDuplicado: investigation.alertasDuplicado || []
    };
}

async function listInvestigations(query, actor) {
    const page = Math.max(1, Number(query.pagina) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limite) || 20));
    const filter = scopeFilter(actor);
    if (query.archivadas === '1') filter.archivada = true;
    else if (query.archivadas !== 'todas') filter.archivada = { $ne: true };
    if (query.pais) filter.pais = enumValue(query.pais, PAIS_IDS, 'País');
    if (query.categoria) filter.categoria = enumValue(query.categoria, CATEGORIA_IDS, 'Categoría');
    if (query.estado) {
        const estado = String(query.estado);
        if (!EDITORIAL_IDS.has(estado) && !SISTEMA_IDS.has(estado)) {
            throw new HttpError(400, 'Estado inválido.', 'VALIDACION');
        }
        filter.estado = estado;
    }
    if (query.prioridad) filter.prioridad = enumValue(query.prioridad, PRIORIDAD_IDS, 'Prioridad');
    const campoFecha = query.fecha === 'acontecimiento' ? 'fechaAcontecimiento' : 'createdAt';
    if (query.desde || query.hasta) {
        filter[campoFecha] = {};
        if (query.desde) filter[campoFecha].$gte = new Date(query.desde);
        if (query.hasta) {
            const hasta = new Date(query.hasta);
            if (!Number.isNaN(hasta.getTime()) && query.hasta.length <= 10) hasta.setUTCHours(23, 59, 59, 999);
            filter[campoFecha].$lte = hasta;
        }
    }
    if (query.q) {
        const pattern = escapeRegex(String(query.q).slice(0, 80));
        filter.$and = filter.$and || [];
        filter.$and.push({
            $or: [
                { titulo: new RegExp(pattern, 'i') },
                { codigo: new RegExp(pattern, 'i') },
                { ciudad: new RegExp(pattern, 'i') },
                { etiquetas: new RegExp(pattern, 'i') },
                { textoRecopilado: new RegExp(pattern, 'i') }
            ]
        });
    }
    const sort = query.orden === 'prioridad'
        ? { prioridadOrden: 1, updatedAt: -1 }
        : query.orden === 'antiguas'
            ? { createdAt: 1 }
            : query.orden === 'acontecimiento'
                ? { fechaAcontecimiento: -1, updatedAt: -1 }
                : { updatedAt: -1 };
    const [items, total] = await Promise.all([
        Investigation.find(filter)
            .select('codigo titulo pais ciudad categoria estado prioridad etiquetas archivada createdAt updatedAt alertasDuplicado tieneAnalisisIa')
            .sort(sort)
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        Investigation.countDocuments(filter)
    ]);
    return { items, total, pagina: page, paginas: Math.max(1, Math.ceil(total / limit)) };
}

async function duplicateInvestigation(key, actor, ip) {
    const original = await findInvestigation(key, actor);
    const dossier = await loadDossier(original);
    const copy = await Investigation.create({
        codigo: await nextCode(),
        titulo: `${original.titulo} (copia)`.slice(0, 300),
        pais: original.pais,
        ciudad: original.ciudad,
        categoria: original.categoria,
        fechaAcontecimiento: original.fechaAcontecimiento,
        fechaPublicacionFuente: original.fechaPublicacionFuente,
        prioridad: original.prioridad,
        prioridadOrden: original.prioridadOrden,
        etiquetas: original.etiquetas,
        observaciones: original.observaciones,
        textoRecopilado: original.textoRecopilado,
        textoHash: original.textoHash,
        estado: 'borrador',
        creadoPor: actor.sub,
        actualizadoPor: actor.sub,
        notas: [{
            texto: `Duplicada desde ${original.codigo}. El texto original se copió y queda independiente.`,
            autor: actor.nombre || actor.sub,
            creadoEn: new Date()
        }]
    });
    for (const source of dossier.fuentes) {
        await Source.create({
            investigacionId: copy._id,
            medio: source.medio,
            url: source.url,
            titulo: source.titulo,
            autor: source.autor,
            fechaPublicacion: source.fechaPublicacion,
            fragmento: source.fragmento,
            tipo: source.tipo,
            observaciones: source.observaciones,
            marca: source.marca,
            verificacion: source.verificacion,
            metadatos: source.metadatos,
            orden: source.orden
        });
    }
    for (const asset of dossier.archivos) {
        const clone = { ...asset };
        delete clone._id;
        delete clone.__v;
        delete clone.createdAt;
        delete clone.updatedAt;
        clone.investigacionId = copy._id;
        clone.eliminadoEn = null;
        await Asset.create(clone);
    }
    await record({ accion: 'duplicar', actor: actor.sub, entidad: 'investigacion', entidadId: copy._id, detalle: original.codigo, ip });
    return loadDossier(copy);
}

async function archiveInvestigation(key, actor, ip) {
    const investigation = await findInvestigation(key, actor);
    investigation.archivada = !investigation.archivada;
    investigation.actualizadoPor = actor.sub;
    await investigation.save();
    await record({
        accion: investigation.archivada ? 'archivar' : 'desarchivar',
        actor: actor.sub,
        entidad: 'investigacion',
        entidadId: investigation._id,
        detalle: investigation.codigo,
        ip
    });
    return investigation.toObject();
}

async function deleteInvestigation(key, body, actor, ip) {
    const investigation = await findInvestigation(key, actor);
    if (!body || body.confirmar !== investigation.codigo) {
        throw new HttpError(400, 'Para eliminar, confirmá con el identificador de la investigación.', 'CONFIRMACION');
    }
    investigation.eliminadoEn = new Date();
    investigation.actualizadoPor = actor.sub;
    await investigation.save();
    await record({ accion: 'eliminar', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: investigation.codigo, ip });
    return { eliminada: true, codigo: investigation.codigo };
}

async function history(key, actor) {
    const investigation = await findInvestigation(key, actor);
    const items = await Revision.find({ investigacionId: investigation._id }).sort({ createdAt: -1 }).limit(100).lean();
    return { items };
}

async function restoreRevision(key, revisionId, actor, ip) {
    const investigation = await findInvestigation(key, actor);
    const revision = await Revision.findOne({ _id: revisionId, investigacionId: investigation._id });
    if (!revision) throw new HttpError(404, 'No se encontró esa versión.', 'NO_ENCONTRADA');
    const snapshot = revision.antes && Object.prototype.hasOwnProperty.call(revision.antes, 'textoRecopilado')
        ? revision.antes.textoRecopilado
        : (revision.despues && revision.despues.textoRecopilado);
    if (typeof snapshot !== 'string') {
        throw new HttpError(400, 'Esa versión no guarda el texto recopilado.', 'VERSION');
    }
    const before = investigation.textoRecopilado;
    investigation.textoRecopilado = snapshot;
    investigation.textoHash = hashText(snapshot);
    investigation.actualizadoPor = actor.sub;
    await investigation.save();
    await Revision.create({
        investigacionId: investigation._id,
        numero: await Revision.countDocuments({ investigacionId: investigation._id }) + 1,
        campos: ['textoRecopilado'],
        antes: { textoRecopilado: before },
        despues: { textoRecopilado: snapshot },
        autoguardado: false,
        actor: actor.sub
    });
    await record({ accion: 'restaurar', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: `revision ${revision.numero}`, ip });
    return investigation.toObject();
}

async function addNote(key, body, actor, ip) {
    const investigation = await findInvestigation(key, actor);
    const texto = cleanText(body && body.texto, 4000).trim();
    if (!texto) throw new HttpError(400, 'La nota está vacía.', 'VALIDACION');
    investigation.notas.push({ texto, autor: actor.nombre || actor.sub, creadoEn: new Date() });
    await investigation.save();
    await record({ accion: 'nota', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: texto.slice(0, 140), ip });
    return investigation.notas[investigation.notas.length - 1];
}

async function quickView(key, actor) {
    const investigation = await findInvestigation(key, actor);
    const [fuentes, archivos, produccion] = await Promise.all([
        Source.countDocuments({ investigacionId: investigation._id }),
        Asset.countDocuments({ investigacionId: investigation._id, eliminadoEn: null }),
        require('../models').Production.findOne({ investigacionId: investigation._id, active: true }).select('estado error youtubeId').lean()
    ]);
    return {
        id: investigation._id,
        codigo: investigation.codigo,
        titulo: investigation.titulo,
        pais: investigation.pais,
        categoria: investigation.categoria,
        estado: investigation.estado,
        prioridad: investigation.prioridad,
        extracto: (investigation.textoRecopilado || '').slice(0, 360),
        fuentes,
        archivos,
        produccion
    };
}

module.exports = {
    nextCode,
    createInvestigation,
    updateInvestigation,
    listInvestigations,
    duplicateInvestigation,
    archiveInvestigation,
    deleteInvestigation,
    history,
    restoreRevision,
    addNote,
    quickView,
    detectDuplicates
};
