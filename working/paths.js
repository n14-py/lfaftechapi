const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const STORAGE = path.resolve(ROOT, 'storage', 'working');
const PUBLIC_STILLS = path.resolve(ROOT, 'uploads', 'working-public');
const TRASH = path.resolve(STORAGE, 'trash');
const BACKUPS = path.resolve(STORAGE, 'backups');
const TMP = path.resolve(STORAGE, 'tmp');

function ensureDirs() {
    for (const dir of [STORAGE, PUBLIC_STILLS, TRASH, BACKUPS, TMP]) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function inside(root, candidate) {
    const base = path.resolve(root);
    const full = path.resolve(base, candidate);
    if (full !== base && !full.startsWith(base + path.sep)) {
        const error = new Error('Ruta de archivo rechazada.');
        error.status = 400;
        error.code = 'RUTA';
        throw error;
    }
    return full;
}

function storagePath(relative) {
    if (!relative) return null;
    return inside(STORAGE, relative);
}

function publicPath(relative) {
    if (!relative) return null;
    return inside(PUBLIC_STILLS, relative);
}

function publicBase(req) {
    const configured = process.env.WORKING_PUBLIC_BASE_URL || process.env.PUBLIC_BASE_URL || '';
    if (configured) return String(configured).replace(/\/$/, '');
    if (!req) return '';
    const forwarded = req.headers['x-forwarded-proto'];
    const proto = typeof forwarded === 'string' && forwarded.trim()
        ? forwarded.split(',')[0].trim()
        : (req.secure ? 'https' : 'http');
    const host = req.headers['x-forwarded-host'] || req.headers.host || '';
    if (!host) return '';
    return `${proto}://${host}`;
}

module.exports = {
    ROOT,
    STORAGE,
    PUBLIC_STILLS,
    TRASH,
    BACKUPS,
    TMP,
    ensureDirs,
    inside,
    storagePath,
    publicPath,
    publicBase
};
