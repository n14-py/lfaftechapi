const { Clip } = require('../models');
const { HttpError } = require('../errors');
const { findAsset } = require('./assets');
const { record } = require('./audit');
const { cleanText, cleanLine, enumValue, PRIORIDAD_IDS, DERECHO_IDS } = require('../domain');
const { sanitizeEdit } = require('../ffmpegPlan');

function readClip(body) {
    const range = sanitizeEdit({
        inicio: body.inicio,
        fin: body.fin,
        aspecto: '16:9',
        zoom: 1
    });
    return {
        inicio: range.inicio,
        fin: range.fin,
        descripcion: cleanText(body.descripcion, 2000),
        prioridad: enumValue(body.prioridad || 'normal', PRIORIDAD_IDS, 'Prioridad') || 'normal',
        observaciones: cleanText(body.observaciones, 2000),
        autorizacion: enumValue(body.autorizacion || 'pendiente', DERECHO_IDS, 'Autorización') || 'pendiente'
    };
}

async function addClip(assetId, body, actor, ip) {
    const asset = await findAsset(assetId, actor);
    if (asset.duracionSeg && Number(body.fin) > asset.duracionSeg + 0.05) {
        throw new HttpError(400, 'El fragmento se pasa de la duración del archivo.', 'EDICION');
    }
    const count = await Clip.countDocuments({ archivoId: asset._id });
    const clip = await Clip.create({
        ...readClip(body || {}),
        archivoId: asset._id,
        investigacionId: asset.investigacionId,
        orden: count
    });
    await record({ accion: 'fragmento', actor: actor.sub, entidad: 'fragmento', entidadId: clip._id, detalle: asset.nombreOriginal, ip });
    return clip.toObject();
}

async function updateClip(clipId, body, actor, ip) {
    const clip = await Clip.findById(clipId);
    if (!clip) throw new HttpError(404, 'No se encontró el fragmento.', 'NO_ENCONTRADA');
    await findAsset(String(clip.archivoId), actor);
    const data = readClip({ ...clip.toObject(), ...body });
    Object.assign(clip, data);
    await clip.save();
    await record({ accion: 'fragmento_editar', actor: actor.sub, entidad: 'fragmento', entidadId: clip._id, detalle: '', ip });
    return clip.toObject();
}

async function removeClip(clipId, actor, ip) {
    const clip = await Clip.findById(clipId);
    if (!clip) throw new HttpError(404, 'No se encontró el fragmento.', 'NO_ENCONTRADA');
    await findAsset(String(clip.archivoId), actor);
    await clip.deleteOne();
    await record({ accion: 'fragmento_quitar', actor: actor.sub, entidad: 'fragmento', entidadId: clipId, detalle: '', ip });
    return { eliminado: true };
}

module.exports = { addClip, updateClip, removeClip };
