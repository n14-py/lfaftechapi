const fs = require('fs');
const path = require('path');
const { normalizeZipPath, isNoise } = require('./metadata');
const { config } = require('./mode');

function asZipError(error) {
    if (error && error.status) return error;
    const message = String(error && error.message || error || '');
    if (/invalid relative path|\.\./i.test(message)) {
        return Object.assign(new Error('El ZIP incluye una ruta no permitida.'), { status: 400, code: 'ZIP' });
    }
    return Object.assign(new Error(message || 'No se pudo leer el ZIP.'), { status: 400, code: 'ZIP' });
}

function openZip(filePath) {
    const yauzl = require('yauzl');
    return new Promise((resolve, reject) => {
        yauzl.open(filePath, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (error, zip) => {
            if (error) reject(error);
            else resolve(zip);
        });
    });
}

function readEntries(zip) {
    return new Promise((resolve, reject) => {
        const entries = [];
        zip.on('entry', (entry) => {
            entries.push(entry);
            zip.readEntry();
        });
        zip.on('end', () => resolve(entries));
        zip.on('error', (error) => reject(asZipError(error)));
        zip.readEntry();
    });
}

function streamToFile(zip, entry, dest) {
    return new Promise((resolve, reject) => {
        zip.openReadStream(entry, (error, stream) => {
            if (error) return reject(error);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const out = fs.createWriteStream(dest);
            stream.on('error', reject);
            out.on('error', reject);
            out.on('finish', resolve);
            stream.pipe(out);
        });
    });
}

async function inspectZip(filePath) {
    const limits = config();
    const maxBytes = limits.maxUnzipMb * 1024 * 1024;
    const zip = await openZip(filePath);
    try {
        const entries = await readEntries(zip);
        const files = [];
        let total = 0;
        for (const entry of entries) {
            const name = String(entry.fileName || '');
            if (name.endsWith('/')) continue;
            let safe;
            try {
                safe = normalizeZipPath(name);
            } catch (error) {
                throw Object.assign(new Error(`El ZIP incluye una ruta no permitida: ${name}`), { status: 400, code: 'ZIP' });
            }
            if (isNoise(safe)) continue;
            const size = Number(entry.uncompressedSize || 0);
            if (size < 0 || size > maxBytes) {
                throw Object.assign(new Error('Un archivo del ZIP supera el tamaño permitido.'), { status: 400, code: 'ZIP' });
            }
            total += size;
            if (total > maxBytes) {
                throw Object.assign(new Error('El ZIP descomprimido supera el tamaño permitido.'), { status: 400, code: 'ZIP' });
            }
            const ratio = size / Math.max(1, Number(entry.compressedSize || 1));
            if (size > 1024 * 1024 && ratio > 40) {
                throw Object.assign(new Error('El ZIP fue rechazado por una relación de compresión insegura.'), { status: 400, code: 'ZIP' });
            }
            files.push({ entry, name: safe, size });
        }
        if (files.length > 40) {
            throw Object.assign(new Error('El ZIP tiene demasiados archivos.'), { status: 400, code: 'ZIP' });
        }
        return { zip, files };
    } catch (error) {
        zip.close();
        throw asZipError(error);
    }
}

async function extractZip(filePath, destDir) {
    const inspected = await inspectZip(filePath);
    const written = [];
    try {
        for (const file of inspected.files) {
            const dest = path.join(destDir, ...file.name.split('/'));
            const relative = path.relative(destDir, dest);
            if (relative.startsWith('..') || path.isAbsolute(relative)) {
                throw Object.assign(new Error('Ruta de extracción rechazada.'), { status: 400, code: 'ZIP' });
            }
            await streamToFile(inspected.zip, file.entry, dest);
            written.push({ name: file.name, path: dest, size: file.size });
        }
        return written;
    } finally {
        inspected.zip.close();
    }
}

module.exports = { inspectZip, extractZip };
