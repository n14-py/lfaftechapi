const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { Asset, Clip } = require('../models');
const { HttpError } = require('../errors');
const { findInvestigation } = require('./dossier');
const { record } = require('./audit');
const { inspectFile } = require('../mediaCheck');
const { storagePath, publicPath, ensureDirs, STORAGE, TRASH, publicBase } = require('../paths');
const { MIME_POR_EXTENSION } = require('../constants');
const { cleanLine, cleanText, enumValue, DERECHO_IDS, derechosUsables, rangeSlice } = require('../domain');
const { durationOf, runProcess } = require('../ffmpegPlan');
const { assertSafeUrl } = require('../ssrf');

ensureDirs();

function hashFile(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function removeTemp(filePath) {
    if (!filePath) return;
    await fs.promises.unlink(filePath).catch(() => {});
}

function metaFromBody(body) {
    const data = {};
    const has = (key) => body && Object.prototype.hasOwnProperty.call(body, key);
    if (has('descripcion')) data.descripcion = cleanText(body.descripcion, 4000);
    if (has('procedencia')) data.procedencia = cleanLine(body.procedencia, 300);
    if (has('autor')) data.autor = cleanLine(body.autor, 180);
    if (has('licencia')) data.licencia = cleanLine(body.licencia, 300);
    if (has('derechos')) data.derechos = enumValue(body.derechos, DERECHO_IDS, 'Derechos') || 'pendiente';
    if (has('ubicacion')) data.ubicacion = cleanLine(body.ubicacion, 180);
    if (has('fechaCaptura')) {
        data.fechaCaptura = body.fechaCaptura ? new Date(body.fechaCaptura) : null;
        if (data.fechaCaptura && Number.isNaN(data.fechaCaptura.getTime())) {
            throw new HttpError(400, 'La fecha del material no es válida.', 'VALIDACION');
        }
    }
    if (has('fuenteId')) data.fuenteId = body.fuenteId || null;
    if (has('sinSonido')) data.sinSonido = Boolean(body.sinSonido);
    if (has('reproducirCompleto')) data.reproducirCompleto = Boolean(body.reproducirCompleto);
    return data;
}

async function makeImageThumb(source, relativeBase) {
    const relative = `${relativeBase}.jpg`;
    const target = storagePath(relative);
    await sharp(source).rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(target);
    return relative;
}

async function makeVideoThumb(source, relativeBase) {
    const relative = `${relativeBase}.jpg`;
    const target = storagePath(relative);
    try {
        await runProcess('ffmpeg', ['-y', '-ss', '0.4', '-i', source, '-frames:v', '1', '-vf', 'scale=640:-2', target], 20000);
        return relative;
    } catch (error) {
        await removeTemp(target);
        return '';
    }
}

function platformFromUrl(raw) {
    try {
        const host = new URL(raw).hostname.replace(/^www\./, '');
        if (host.includes('tiktok.com')) return 'tiktok';
        if (host.includes('facebook.com') || host === 'fb.watch') return 'facebook';
        if (host.includes('youtube.com') || host === 'youtu.be') return 'youtube';
        if (host.includes('instagram.com')) return 'instagram';
        if (host === 'x.com' || host.endsWith('twitter.com')) return 'x';
        return 'otra';
    } catch (error) {
        return 'otra';
    }
}

async function placeFile(tempPath, extension, sha) {
    const existing = await Asset.findOne({ sha256: sha, rutaRelativa: { $nin: ['', null] }, eliminadoEn: null }).select('rutaRelativa').lean();
    if (existing && existing.rutaRelativa && fs.existsSync(storagePath(existing.rutaRelativa))) {
        await removeTemp(tempPath);
        return { rutaRelativa: existing.rutaRelativa, deduplicado: true };
    }
    const relative = path.join(sha.slice(0, 2), `${sha.slice(0, 16)}-${crypto.randomBytes(4).toString('hex')}.${extension}`);
    const destination = storagePath(relative);
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    await fs.promises.rename(tempPath, destination).catch(async () => {
        await fs.promises.copyFile(tempPath, destination);
        await removeTemp(tempPath);
    });
    return { rutaRelativa: relative, deduplicado: false };
}

async function ingestFile({ tempPath, originalName, investigation, actor, ip, origenCarga, extra }) {
    try {
        const inspected = await inspectFile(tempPath, originalName);
        const sha = await hashFile(tempPath);
        const same = await Asset.findOne({
            investigacionId: investigation._id,
            sha256: sha,
            eliminadoEn: null
        });
        if (same) {
            await removeTemp(tempPath);
            return { archivo: same.toObject(), duplicado: true };
        }
        const stored = await placeFile(tempPath, inspected.extension, sha);
        const count = await Asset.countDocuments({ investigacionId: investigation._id, eliminadoEn: null });
        const full = storagePath(stored.rutaRelativa);
        let ancho = null;
        let alto = null;
        let duracionSeg = null;
        let miniaturaRelativa = '';
        const thumbBase = path.join(path.dirname(stored.rutaRelativa), `${path.basename(stored.rutaRelativa, path.extname(stored.rutaRelativa))}-thumb`);
        if (inspected.tipo === 'imagen') {
            try {
                const info = await sharp(full).rotate().metadata();
                ancho = info.width || null;
                alto = info.height || null;
                miniaturaRelativa = await makeImageThumb(full, thumbBase);
            } catch (error) {
                miniaturaRelativa = '';
            }
        } else if (inspected.tipo === 'audio') {
            duracionSeg = await durationOf(full).catch(() => null);
        } else {
            duracionSeg = await durationOf(full).catch(() => null);
            miniaturaRelativa = await makeVideoThumb(full, thumbBase);
        }
        const asset = await Asset.create({
            investigacionId: investigation._id,
            tipo: inspected.tipo,
            origenCarga: origenCarga || 'archivo',
            nombreOriginal: cleanLine(originalName, 240),
            mime: MIME_POR_EXTENSION[inspected.extension] || '',
            extension: inspected.extension,
            bytes: inspected.bytes,
            sha256: sha,
            rutaRelativa: stored.rutaRelativa,
            miniaturaRelativa,
            derechos: 'pendiente',
            pais: investigation.pais,
            categoria: investigation.categoria,
            plataforma: inspected.tipo === 'video' ? 'archivo' : 'archivo',
            orden: count,
            ancho,
            alto,
            duracionSeg,
            ...(extra || {})
        });
        await record({
            accion: 'archivo',
            actor: actor.sub,
            entidad: 'archivo',
            entidadId: asset._id,
            detalle: `${inspected.tipo} ${investigation.codigo}`,
            ip
        });
        return { archivo: asset.toObject(), duplicado: false, deduplicado: stored.deduplicado };
    } catch (error) {
        await removeTemp(tempPath);
        throw error;
    }
}

async function addLink(investigationKey, body, actor, ip) {
    const investigation = await findInvestigation(investigationKey, actor);
    const url = await assertSafeUrl(body && body.url);
    const tipo = body.tipo === 'imagen' ? 'imagen' : 'video';
    const plataforma = tipo === 'video' ? (body.plataforma || platformFromUrl(url.toString())) : 'archivo';
    const count = await Asset.countDocuments({ investigacionId: investigation._id, eliminadoEn: null });
    const base = {
        investigacionId: investigation._id,
        tipo,
        origenCarga: 'enlace',
        nombreOriginal: cleanLine(body.titulo || body.nombreOriginal || url.hostname, 240),
        urlExterna: url.toString(),
        descripcion: cleanText(body.descripcion, 4000),
        procedencia: cleanLine(body.procedencia || url.hostname, 300),
        autor: cleanLine(body.autor, 180),
        licencia: cleanLine(body.licencia, 300),
        derechos: tipo === 'video' ? 'solo_referencia' : 'pendiente',
        pais: investigation.pais,
        categoria: investigation.categoria,
        plataforma,
        ubicacion: cleanLine(body.ubicacion, 180),
        orden: count,
        notaDescarga: tipo === 'video'
            ? 'El enlace quedó como referencia. Working no descarga videos de plataformas de terceros.'
            : ''
    };
    if (body.fechaCaptura) base.fechaCaptura = new Date(body.fechaCaptura);
    if (tipo === 'imagen' && body.descargar !== false) {
        const downloaded = await downloadImage(url.toString()).catch(() => null);
        if (downloaded) {
            const result = await ingestFile({
                tempPath: downloaded,
                originalName: 'imagen-url.jpg',
                investigation,
                actor,
                ip,
                origenCarga: 'url',
                extra: {
                    urlExterna: url.toString(),
                    descripcion: base.descripcion,
                    procedencia: base.procedencia,
                    autor: base.autor,
                    licencia: base.licencia,
                    derechos: 'pendiente',
                    nombreOriginal: base.nombreOriginal
                }
            });
            return result;
        }
        base.notaDescarga = 'No se pudo guardar una copia de la imagen. Quedó la URL como referencia.';
    }
    const asset = await Asset.create(base);
    await record({ accion: 'enlace_media', actor: actor.sub, entidad: 'archivo', entidadId: asset._id, detalle: url.hostname, ip });
    return { archivo: asset.toObject(), duplicado: false };
}

async function downloadImage(rawUrl) {
    const axios = require('axios');
    const url = await assertSafeUrl(rawUrl);
    const response = await axios.get(url.toString(), {
        timeout: 8000,
        maxRedirects: 0,
        responseType: 'arraybuffer',
        maxContentLength: 8 * 1024 * 1024,
        headers: { 'User-Agent': 'NoticiasLATWorking/1.0 (imagen; +https://noticias.lat)', Accept: 'image/*' },
        validateStatus: (status) => status >= 200 && status < 300
    });
    const contentType = String(response.headers['content-type'] || '');
    if (!contentType.startsWith('image/') || contentType.includes('svg')) {
        throw new HttpError(422, 'La URL no entregó una imagen utilizable.', 'IMAGEN');
    }
    const buffer = Buffer.from(response.data);
    const temp = path.join(require('../paths').TMP, `${crypto.randomBytes(8).toString('hex')}.bin`);
    await fs.promises.writeFile(temp, buffer);
    return temp;
}

async function updateAsset(assetId, body, actor, ip) {
    const asset = await Asset.findOne({ _id: assetId, eliminadoEn: null });
    if (!asset) throw new HttpError(404, 'No se encontró el archivo.', 'NO_ENCONTRADA');
    if (asset.investigacionId) await findInvestigation(String(asset.investigacionId), actor);
    Object.assign(asset, metaFromBody(body));
    await asset.save();
    await record({ accion: 'archivo_editar', actor: actor.sub, entidad: 'archivo', entidadId: asset._id, detalle: asset.derechos, ip });
    return asset.toObject();
}

async function removeAsset(assetId, actor, ip) {
    const asset = await Asset.findOne({ _id: assetId, eliminadoEn: null });
    if (!asset) throw new HttpError(404, 'No se encontró el archivo.', 'NO_ENCONTRADA');
    if (asset.investigacionId) await findInvestigation(String(asset.investigacionId), actor);
    asset.eliminadoEn = new Date();
    await asset.save();
    const stillUsed = await Asset.countDocuments({ rutaRelativa: asset.rutaRelativa, eliminadoEn: null, _id: { $ne: asset._id } });
    if (asset.rutaRelativa && stillUsed === 0) {
        const full = storagePath(asset.rutaRelativa);
        if (full && fs.existsSync(full)) {
            const trashName = `${Date.now()}-${path.basename(full)}`;
            await fs.promises.rename(full, path.join(TRASH, trashName)).catch(() => {});
        }
    }
    await record({ accion: 'archivo_quitar', actor: actor.sub, entidad: 'archivo', entidadId: asset._id, detalle: asset.nombreOriginal, ip });
    return { eliminado: true };
}

async function reorder(investigationKey, ids, actor) {
    const investigation = await findInvestigation(investigationKey, actor);
    const list = Array.isArray(ids) ? ids : [];
    let orden = 0;
    for (const id of list) {
        await Asset.updateOne({ _id: id, investigacionId: investigation._id, eliminadoEn: null }, { $set: { orden } });
        orden += 1;
    }
    return Asset.find({ investigacionId: investigation._id, eliminadoEn: null }).sort({ orden: 1 }).lean();
}

async function findAsset(assetId, actor) {
    const asset = await Asset.findOne({ _id: assetId, eliminadoEn: null });
    if (!asset) throw new HttpError(404, 'No se encontró el archivo.', 'NO_ENCONTRADA');
    if (asset.investigacionId) await findInvestigation(String(asset.investigacionId), actor);
    return asset;
}

function sendContent(req, res, asset) {
    if (!asset.rutaRelativa) {
        throw new HttpError(404, 'Este material es solo una referencia externa.', 'SIN_ARCHIVO');
    }
    const full = storagePath(asset.rutaRelativa);
    if (!full || !fs.existsSync(full)) throw new HttpError(404, 'El archivo no está en el almacenamiento.', 'SIN_ARCHIVO');
    const stat = fs.statSync(full);
    const mime = MIME_POR_EXTENSION[asset.extension] || 'application/octet-stream';
    const safeName = (asset.nombreOriginal || `archivo.${asset.extension}`).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    const slice = rangeSlice(stat.size, req.headers.range);
    if (!slice) {
        res.setHeader('Content-Length', String(stat.size));
        fs.createReadStream(full).pipe(res);
        return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${slice.start}-${slice.end}/${stat.size}`);
    res.setHeader('Content-Length', String(slice.length));
    fs.createReadStream(full, { start: slice.start, end: slice.end }).pipe(res);
}

function sendThumb(res, asset) {
    if (!asset.miniaturaRelativa) throw new HttpError(404, 'No hay miniatura.', 'SIN_ARCHIVO');
    const full = storagePath(asset.miniaturaRelativa);
    if (!full || !fs.existsSync(full)) throw new HttpError(404, 'No hay miniatura.', 'SIN_ARCHIVO');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(full).pipe(res);
}

async function publishStill(asset, req, options) {
    if (!asset || asset.tipo !== 'imagen') return '';
    if (asset.derechos === 'no_utilizar' || asset.derechos === 'solo_referencia') return '';
    const adjunto = Boolean(options && options.permitirAdjunto && asset.rutaRelativa);
    if (!derechosUsables(asset.derechos) && !adjunto) return '';
    if (asset.urlExterna && /^https?:\/\//.test(asset.urlExterna) && !asset.rutaRelativa) {
        return asset.urlExterna;
    }
    if (!asset.rutaRelativa) return '';
    const source = storagePath(asset.rutaRelativa);
    if (!source || !fs.existsSync(source)) return '';
    const estable = Boolean(options && options.nombreEstable && asset.sha256);
    const filename = estable
        ? `${String(asset.sha256).replace(/[^a-f0-9]/gi, '').slice(0, 40)}.jpg`
        : `${crypto.randomBytes(16).toString('hex')}.jpg`;
    const target = publicPath(filename);
    if (!(estable && fs.existsSync(target))) {
        await sharp(source).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(target);
    }
    const base = options && typeof options.base === 'string'
        ? options.base.replace(/\/$/, '')
        : publicBase(req);
    if (!base) return '';
    return `${base}/uploads/working-public/${filename}`;
}

async function library(query, actor) {
    const page = Math.max(1, Number(query.pagina) || 1);
    const limit = Math.min(60, Math.max(1, Number(query.limite) || 24));
    const filter = { eliminadoEn: null };
    if (query.tipo === 'imagen' || query.tipo === 'video' || query.tipo === 'audio') filter.tipo = query.tipo;
    if (query.pais) filter.pais = query.pais;
    if (query.categoria) filter.categoria = query.categoria;
    if (query.derechos) filter.derechos = query.derechos;
    if (query.investigacion) filter.investigacionId = query.investigacion;
    if (query.autor) filter.autor = new RegExp(require('../domain').escapeRegex(String(query.autor).slice(0, 80)), 'i');
    if (query.fuente) filter.procedencia = new RegExp(require('../domain').escapeRegex(String(query.fuente).slice(0, 80)), 'i');
    if (query.desde || query.hasta) {
        filter.createdAt = {};
        if (query.desde) filter.createdAt.$gte = new Date(query.desde);
        if (query.hasta) filter.createdAt.$lte = new Date(query.hasta);
    }
    if (actor && actor.rol !== 'admin') {
        const { Investigation } = require('../models');
        const own = await Investigation.find({
            eliminadoEn: null,
            $or: [{ creadoPor: actor.sub }, { asignadoA: actor.sub }]
        }).select('_id').lean();
        filter.investigacionId = { $in: own.map((item) => item._id) };
    }
    const [items, total] = await Promise.all([
        Asset.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Asset.countDocuments(filter)
    ]);
    return { items, total, pagina: page, paginas: Math.max(1, Math.ceil(total / limit)) };
}

async function clipsOf(assetId) {
    return Clip.find({ archivoId: assetId }).sort({ orden: 1 }).lean();
}

module.exports = {
    ingestFile,
    addLink,
    updateAsset,
    removeAsset,
    reorder,
    findAsset,
    sendContent,
    sendThumb,
    publishStill,
    library,
    clipsOf,
    platformFromUrl,
    hashFile
};
