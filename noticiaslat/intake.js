const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');
const { Upload, Asset, Event } = require('./models');
const { incoming, extractDir, library } = require('./paths');
const { extractZip } = require('./zip');
const { validateMetadata, isNoise } = require('./metadata');
const { config } = require('./mode');
const { storeObject } = require('./r2');
const { transition, recordError } = require('./repository');
const { HttpError } = require('./errors');
const { detect } = require('../working/mediaCheck');

const MIME = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm'
};

function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function readHead(filePath) {
    const handle = await fs.promises.open(filePath, 'r');
    try {
        const buffer = Buffer.alloc(32);
        await handle.read(buffer, 0, 32, 0);
        return buffer;
    } finally {
        await handle.close();
    }
}

function findMetadata(files) {
    const exact = files.find((file) => file.name === 'metadata.json' || file.name.endsWith('/metadata.json'));
    return exact || null;
}

async function beginUpload(event, { filename = 'noticia.zip', size = 0, sha256 = '' } = {}) {
    const uploadId = uuid();
    const dest = incoming(`${uploadId}.zip`);
    await fs.promises.writeFile(dest, Buffer.alloc(0));
    return Upload.create({
        eventId: event._id,
        uploadId,
        filename,
        expectedSize: Number(size) || 0,
        received: 0,
        sha256,
        state: 'receiving',
        path: dest
    });
}

async function appendChunk(upload, buffer, offset) {
    if (upload.state !== 'receiving') throw new HttpError(409, 'Esa subida ya no acepta fragmentos.', 'UPLOAD');
    if (Number(offset) !== upload.received) {
        throw new HttpError(409, 'El fragmento no continúa donde quedó la subida.', 'OFFSET');
    }
    const limits = config();
    const next = upload.received + buffer.length;
    if (next > limits.maxZipMb * 1024 * 1024) throw new HttpError(413, 'El ZIP supera el tamaño permitido.', 'LIMITE');
    if (upload.expectedSize && next > upload.expectedSize) throw new HttpError(400, 'El fragmento supera el tamaño anunciado.', 'OFFSET');
    await fs.promises.appendFile(upload.path, buffer);
    upload.received = next;
    await upload.save();
    return upload;
}

async function storeZip(event, tempPath, originalName) {
    const limits = config();
    const stat = await fs.promises.stat(tempPath);
    if (stat.size > limits.maxZipMb * 1024 * 1024) throw new HttpError(413, 'El ZIP supera el tamaño permitido.', 'LIMITE');
    const uploadId = uuid();
    const dest = incoming(`${uploadId}.zip`);
    await fs.promises.copyFile(tempPath, dest);
    const upload = await Upload.create({
        eventId: event._id,
        uploadId,
        filename: originalName || 'noticia.zip',
        expectedSize: stat.size,
        received: stat.size,
        state: 'received',
        path: dest
    });
    return processUpload(upload);
}

async function processUpload(upload) {
    const event = await Event.findById(upload.eventId);
    if (!event) throw new HttpError(404, 'No está esa noticia.', 'NOTICIA');
    if (!['GROK_WORKING', 'MATERIAL_UPLOADING', 'FAILED', 'REVIEW_REQUIRED'].includes(event.state)) {
        throw new HttpError(409, `La noticia está en ${event.state} y no acepta materiales.`, 'ESTADO');
    }
    if (event.state !== 'MATERIAL_UPLOADING') {
        await transition(event, 'MATERIAL_UPLOADING', event.claimedBy || 'grok', 'Llegó la carpeta comprimida.');
    }
    upload.state = 'processing';
    await upload.save();
    const dir = extractDir(upload.uploadId);
    await fs.promises.rm(dir, { recursive: true, force: true });
    let files;
    try {
        files = await extractZip(upload.path, dir);
    } catch (error) {
        upload.state = 'failed';
        upload.error = error.message;
        await upload.save();
        await recordError(event, 'MATERIAL_UPLOADING', error);
        await transition(event, 'GROK_WORKING', 'sistema', error.message);
        throw new HttpError(error.status || 400, error.message, 'ZIP');
    }
    const metadataFile = findMetadata(files);
    if (!metadataFile) {
        const message = 'El ZIP no trae metadata.json.';
        upload.state = 'failed';
        upload.error = message;
        await upload.save();
        await transition(event, 'GROK_WORKING', 'sistema', message);
        throw new HttpError(400, message, 'METADATA');
    }
    let parsed;
    try {
        parsed = JSON.parse(await fs.promises.readFile(metadataFile.path, 'utf8'));
    } catch (error) {
        const message = 'metadata.json no es JSON válido.';
        upload.state = 'failed';
        upload.error = message;
        await upload.save();
        await transition(event, 'GROK_WORKING', 'sistema', message);
        throw new HttpError(400, message, 'METADATA');
    }
    const verdict = validateMetadata(parsed, event.code, { minDescription: config().minDescription });
    if (!verdict.ok) {
        upload.state = 'failed';
        upload.error = verdict.errors.join(' ');
        await upload.save();
        await recordError(event, 'MATERIAL_UPLOADING', { message: upload.error, code: 'METADATA' });
        await transition(event, 'GROK_WORKING', 'sistema', 'metadata.json no pasó la validación.');
        throw new HttpError(400, verdict.errors.join(' '), 'METADATA');
    }
    const byName = new Map(files.map((file) => [file.name, file]));
    const byBase = new Map();
    files.forEach((file) => {
        if (isNoise(file.name)) return;
        const base = file.name.split('/').pop();
        if (byBase.has(base)) byBase.set(base, null);
        else byBase.set(base, file);
    });
    const limits = config();
    const hashes = new Map();
    const prepared = [];
    for (const asset of verdict.assets) {
        if (asset.linkOnly) {
            prepared.push({ ...asset, storage: 'link' });
            continue;
        }
        const file = byName.get(asset.filename) || byBase.get(asset.filename.split('/').pop());
        if (!file) {
            throw await fail(upload, event, `No está el archivo ${asset.filename} declarado en metadata.json.`);
        }
        const head = await readHead(file.path);
        const kind = detect(head);
        const family = asset.type === 'image' ? ['jpg', 'png', 'webp'] : ['mp4', 'mov', 'webm'];
        if (!family.includes(kind)) {
            throw await fail(upload, event, `${asset.filename} no tiene el formato declarado.`);
        }
        const stat = await fs.promises.stat(file.path);
        const max = (asset.type === 'image' ? limits.maxImageMb : limits.maxVideoMb) * 1024 * 1024;
        if (stat.size > max) throw await fail(upload, event, `${asset.filename} supera el tamaño permitido.`);
        const sha = await sha256File(file.path);
        if (hashes.has(sha)) throw await fail(upload, event, `${asset.filename} está repetido dentro de la carpeta.`);
        hashes.set(sha, asset.filename);
        prepared.push({ ...asset, file, sha, bytes: stat.size, mime: MIME[kind] || 'application/octet-stream', kind });
    }
    const year = new Date().getUTCFullYear();
    try {
    const kept = [];
    for (const asset of prepared) {
        if (asset.linkOnly) {
            kept.push(asset);
            continue;
        }
        const filename = asset.filename.split('/').pop();
        const key = `noticias-lat/${year}/${event.code}/original/${filename}`;
        const body = await fs.promises.readFile(asset.file.path);
        const localDir = library(event.code);
        const localPath = path.join(localDir, filename);
        await fs.promises.mkdir(localDir, { recursive: true });
        await fs.promises.writeFile(localPath, body);
        const stored = await storeObject({ key, body, contentType: asset.mime });
        if (stored.storage === 'r2' && !upload.storedKeys.includes(key)) {
            upload.storedKeys.push(key);
            await upload.save();
        }
        kept.push({ ...asset, key: stored.key, publicUrl: stored.url || '', storage: stored.storage, localPath });
    }
    const report = files.find((file) => file.name === 'investigacion.json' || file.name.endsWith('/investigacion.json'));
    if (report) {
        const body = await fs.promises.readFile(report.path);
        await storeObject({
            key: `noticias-lat/${year}/${event.code}/investigacion.json`,
            body,
            contentType: 'application/json'
        });
    }
    await storeObject({
        key: `noticias-lat/${year}/${event.code}/metadata.json`,
        body: Buffer.from(JSON.stringify(parsed, null, 2)),
        contentType: 'application/json'
    });
    await Asset.updateMany({ eventId: event._id, superseded: false }, { $set: { superseded: true } });
    const created = [];
    for (const asset of kept) {
        created.push(await Asset.create({
            eventId: event._id,
            filename: asset.filename,
            type: asset.type,
            description: asset.description,
            sourceUrl: asset.sourceUrl,
            sourceName: asset.sourceName,
            publishedAt: asset.publishedAt ? new Date(asset.publishedAt) : null,
            location: asset.location,
            locationVerified: asset.locationVerified,
            rightsStatus: asset.rightsStatus,
            illustrative: asset.illustrative,
            archive: asset.archive,
            linkOnly: Boolean(asset.linkOnly),
            r2Key: asset.key || '',
            publicUrl: asset.publicUrl || '',
            localPath: asset.localPath || '',
            sha256: asset.sha || '',
            bytes: asset.bytes || 0,
            mime: asset.mime || '',
            storage: asset.storage || 'link',
            uploadId: upload.uploadId
        }));
    }
    upload.state = 'completed';
    upload.error = '';
    await upload.save();
    await transition(event, 'MATERIAL_UPLOADED', event.claimedBy || 'grok', 'Carpeta validada y materiales guardados.');
    await fs.promises.rm(dir, { recursive: true, force: true });
    return { upload, event, assets: created };
    } catch (error) {
        if (error.status) throw error;
        upload.state = 'failed';
        upload.error = String(error.message || error).slice(0, 500);
        await upload.save();
        await recordError(event, 'MATERIAL_UPLOADING', error);
        throw new HttpError(502, 'El almacenamiento falló a mitad de la carpeta. Se puede reintentar la misma subida.', 'ALMACEN');
    }
}

async function fail(upload, event, message) {
    upload.state = 'failed';
    upload.error = message;
    await upload.save();
    await recordError(event, 'MATERIAL_UPLOADING', { message, code: 'MATERIAL' });
    if (event.state === 'MATERIAL_UPLOADING') {
        await transition(event, 'GROK_WORKING', 'sistema', message);
    }
    return new HttpError(400, message, 'MATERIAL');
}

module.exports = { beginUpload, appendChunk, storeZip, processUpload };
