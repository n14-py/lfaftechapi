const mongoose = require('mongoose');
const { Investigation, Source, Asset, Clip, AiRun, Production, YoutubeLink } = require('../models');
const { HttpError } = require('../errors');

function sameActor(investigation, actor) {
    if (!actor || actor.rol === 'admin') return true;
    if (investigation.creadoPor && investigation.creadoPor === actor.sub) return true;
    if (investigation.asignadoA && String(investigation.asignadoA) === actor.sub) return true;
    return false;
}

async function findInvestigation(key, actor) {
    let query;
    if (mongoose.Types.ObjectId.isValid(key) && String(new mongoose.Types.ObjectId(key)) === String(key)) {
        query = { _id: key, eliminadoEn: null };
    } else {
        query = { codigo: key, eliminadoEn: null };
    }
    const investigation = await Investigation.findOne(query);
    if (!investigation) throw new HttpError(404, 'No se encontró la investigación.', 'NO_ENCONTRADA');
    if (!sameActor(investigation, actor)) {
        throw new HttpError(403, 'No tenés acceso a esta investigación.', 'PROHIBIDO');
    }
    return investigation;
}

function scopeFilter(actor) {
    const filter = { eliminadoEn: null };
    if (actor && actor.rol !== 'admin') {
        filter.$or = [{ creadoPor: actor.sub }, { asignadoA: actor.sub }];
    }
    return filter;
}

async function loadDossier(investigation) {
    const id = investigation._id;
    const [fuentes, archivos, fragmentos, ia, produccion, youtube] = await Promise.all([
        Source.find({ investigacionId: id }).sort({ orden: 1, createdAt: 1 }).lean(),
        Asset.find({ investigacionId: id, eliminadoEn: null }).sort({ orden: 1, createdAt: 1 }).lean(),
        Clip.find({ investigacionId: id }).sort({ orden: 1, createdAt: 1 }).lean(),
        AiRun.findOne({ investigacionId: id, estado: 'lista' }).sort({ createdAt: -1 }).lean(),
        Production.findOne({ investigacionId: id, active: true }).sort({ createdAt: -1 }).lean(),
        YoutubeLink.find({ investigacionId: id }).sort({ createdAt: -1 }).lean()
    ]);
    return {
        investigacion: investigation.toObject ? investigation.toObject() : investigation,
        fuentes,
        archivos,
        fragmentos,
        ia,
        produccion,
        youtube
    };
}

module.exports = { findInvestigation, loadDossier, scopeFilter, sameActor };
