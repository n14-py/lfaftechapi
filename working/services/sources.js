const { Source } = require('../models');
const { HttpError } = require('../errors');
const { findInvestigation } = require('./dossier');
const { record } = require('./audit');
const {
    cleanLine,
    cleanText,
    enumValue,
    TIPO_FUENTE_IDS,
    MARCA_IDS
} = require('../domain');

const VERIFICACIONES = new Set(['sin_verificar', 'verificada', 'pendiente', 'descartada']);

function readSource(body, partial) {
    const source = {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body || {}, key);
    if (!partial || has('medio')) source.medio = cleanLine(body.medio, 180);
    if (!partial || has('url')) source.url = cleanLine(body.url, 2000);
    if (!partial || has('titulo')) source.titulo = cleanLine(body.titulo, 300);
    if (!partial || has('autor')) source.autor = cleanLine(body.autor, 180);
    if (!partial || has('fechaPublicacion')) {
        source.fechaPublicacion = body.fechaPublicacion ? new Date(body.fechaPublicacion) : null;
        if (source.fechaPublicacion && Number.isNaN(source.fechaPublicacion.getTime())) {
            throw new HttpError(400, 'La fecha de publicación no es válida.', 'VALIDACION');
        }
    }
    if (!partial || has('fragmento')) source.fragmento = cleanText(body.fragmento, 20000);
    if (!partial || has('tipo')) source.tipo = enumValue(body.tipo || 'otro', TIPO_FUENTE_IDS, 'Tipo de fuente') || 'otro';
    if (!partial || has('observaciones')) source.observaciones = cleanText(body.observaciones, 4000);
    if (!partial || has('marca')) source.marca = enumValue(body.marca || 'secundaria', MARCA_IDS, 'Marca de fuente') || 'secundaria';
    if (!partial || has('verificacion')) {
        const verificacion = cleanLine(body.verificacion || 'pendiente', 40) || 'pendiente';
        if (!VERIFICACIONES.has(verificacion)) throw new HttpError(400, 'Estado de verificación inválido.', 'VALIDACION');
        source.verificacion = verificacion;
    }
    return source;
}

async function addSource(investigationKey, body, actor, ip) {
    const investigation = await findInvestigation(investigationKey, actor);
    const count = await Source.countDocuments({ investigacionId: investigation._id });
    const data = readSource(body, false);
    if (data.url) {
        const { parsePublicUrl } = require('../ssrf');
        parsePublicUrl(data.url);
    }
    const source = await Source.create({
        ...data,
        investigacionId: investigation._id,
        orden: count
    });
    await record({ accion: 'fuente', actor: actor.sub, entidad: 'fuente', entidadId: source._id, detalle: investigation.codigo, ip });
    return source.toObject();
}

async function updateSource(sourceId, body, actor, ip) {
    const source = await Source.findById(sourceId);
    if (!source) throw new HttpError(404, 'No se encontró la fuente.', 'NO_ENCONTRADA');
    await findInvestigation(String(source.investigacionId), actor);
    const data = readSource(body, true);
    if (data.url) {
        const { parsePublicUrl } = require('../ssrf');
        parsePublicUrl(data.url);
    }
    Object.assign(source, data);
    await source.save();
    await record({ accion: 'fuente_editar', actor: actor.sub, entidad: 'fuente', entidadId: source._id, detalle: source.medio, ip });
    return source.toObject();
}

async function removeSource(sourceId, actor, ip) {
    const source = await Source.findById(sourceId);
    if (!source) throw new HttpError(404, 'No se encontró la fuente.', 'NO_ENCONTRADA');
    await findInvestigation(String(source.investigacionId), actor);
    await source.deleteOne();
    await record({ accion: 'fuente_quitar', actor: actor.sub, entidad: 'fuente', entidadId: sourceId, detalle: source.url, ip });
    return { eliminada: true };
}

module.exports = { addSource, updateSource, removeSource, readSource };
