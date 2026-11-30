const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EditJob, Asset } = require('../models');
const { HttpError } = require('../errors');
const { findAsset, hashFile } = require('./assets');
const { notify } = require('./notify');
const { record } = require('./audit');
const { sanitizeEdit, ffmpegArgs, runProcess, ffmpegAvailable, durationOf } = require('../ffmpegPlan');
const { storagePath, ensureDirs } = require('../paths');
const { MIME_POR_EXTENSION } = require('../constants');

ensureDirs();

const waiting = [];
let active = 0;

function enqueue(jobId) {
    waiting.push(String(jobId));
    drain();
}

async function drain() {
    if (active >= 1 || waiting.length === 0) return;
    const jobId = waiting.shift();
    active += 1;
    try {
        await runJob(jobId);
    } catch (error) {
        console.error('[Working] Edición de video:', error.message);
    } finally {
        active -= 1;
        drain();
    }
}

async function runJob(jobId) {
    const job = await EditJob.findById(jobId);
    if (!job || job.estado === 'listo' || job.estado === 'error') return;
    const asset = await Asset.findById(job.archivoId);
    if (!asset || !asset.rutaRelativa) {
        job.estado = 'error';
        job.error = 'El original ya no está disponible.';
        job.terminadoEn = new Date();
        await job.save();
        return;
    }
    const input = storagePath(asset.rutaRelativa);
    const outputRelative = path.join(asset.sha256.slice(0, 2), `edit-${crypto.randomBytes(8).toString('hex')}.mp4`);
    const output = storagePath(outputRelative);
    await fs.promises.mkdir(path.dirname(output), { recursive: true });
    job.estado = 'procesando';
    job.iniciadoEn = new Date();
    await job.save();
    try {
        const available = await ffmpegAvailable();
        if (!available) {
            throw new Error('FFmpeg no está instalado en el servidor.');
        }
        await runProcess('ffmpeg', ffmpegArgs(input, output, job.parametros), 10 * 60 * 1000);
        const sha = await hashFile(output);
        const stat = await fs.promises.stat(output);
        const duration = await durationOf(output).catch(() => null);
        const created = await Asset.create({
            investigacionId: asset.investigacionId,
            tipo: 'video',
            origenCarga: 'edicion',
            nombreOriginal: `${asset.nombreOriginal || 'video'} (editado).mp4`,
            mime: MIME_POR_EXTENSION.mp4,
            extension: 'mp4',
            bytes: stat.size,
            sha256: sha,
            rutaRelativa: outputRelative,
            descripcion: asset.descripcion,
            procedencia: asset.procedencia,
            autor: asset.autor,
            licencia: asset.licencia,
            derechos: asset.derechos,
            pais: asset.pais,
            categoria: asset.categoria,
            plataforma: 'archivo',
            duracionSeg: duration,
            esDerivado: true,
            derivadoDe: asset._id,
            edicion: job.parametros,
            orden: asset.orden + 1
        });
        job.estado = 'listo';
        job.archivoResultadoId = created._id;
        job.terminadoEn = new Date();
        job.error = '';
        await job.save();
    } catch (error) {
        await fs.promises.unlink(output).catch(() => {});
        job.estado = 'error';
        job.error = String(error.message || 'No se pudo editar el video.').slice(0, 500);
        job.terminadoEn = new Date();
        await job.save();
        await notify({
            tipo: 'error_integracion',
            titulo: 'Falló una edición de video',
            detalle: job.error,
            investigacionId: asset.investigacionId
        });
    }
}

async function startEdit(assetId, body, actor, ip) {
    const asset = await findAsset(assetId, actor);
    if (asset.tipo !== 'video' || !asset.rutaRelativa) {
        throw new HttpError(400, 'Solo se puede editar un video subido. Un enlace externo queda como referencia.', 'EDICION');
    }
    const available = await ffmpegAvailable();
    if (!available) {
        throw new HttpError(503, 'FFmpeg no está instalado en el servidor. El original sigue intacto y podés guardar fragmentos como metadatos.', 'FFMPEG');
    }
    const full = storagePath(asset.rutaRelativa);
    const duration = asset.duracionSeg || await durationOf(full).catch(() => null);
    const parametros = sanitizeEdit(body || {});
    if (duration && parametros.fin > duration + 0.05) {
        throw new HttpError(400, 'El recorte se pasa de la duración del video.', 'EDICION');
    }
    const job = await EditJob.create({
        archivoId: asset._id,
        investigacionId: asset.investigacionId,
        parametros,
        estado: 'en_cola'
    });
    enqueue(job._id);
    await record({ accion: 'editar_video', actor: actor.sub, entidad: 'archivo', entidadId: asset._id, detalle: job._id, ip });
    return job.toObject();
}

async function getJob(jobId, actor) {
    const job = await EditJob.findById(jobId).lean();
    if (!job) throw new HttpError(404, 'No se encontró el trabajo de edición.', 'NO_ENCONTRADA');
    if (job.investigacionId) {
        const { findInvestigation } = require('./dossier');
        await findInvestigation(String(job.investigacionId), actor);
    }
    return job;
}

async function recover() {
    await EditJob.updateMany(
        { estado: 'procesando' },
        {
            $set: {
                estado: 'error',
                error: 'La edición se interrumpió al reiniciar el servidor. El archivo original sigue intacto.',
                terminadoEn: new Date()
            }
        }
    );
    const pending = await EditJob.find({ estado: 'en_cola' }).select('_id').lean();
    for (const job of pending) enqueue(job._id);
}

module.exports = { startEdit, getJob, recover, enqueue };
