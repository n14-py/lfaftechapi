const fs = require('fs');
const path = require('path');
const { HttpError } = require('./errors');
const { EXTENSIONES_IMAGEN, EXTENSIONES_VIDEO, EXTENSIONES_AUDIO } = require('./constants');

function extensionOf(name) {
    const ext = path.extname(String(name || '')).toLowerCase().replace('.', '');
    return ext === 'jpeg' ? 'jpg' : ext;
}

function detect(buffer) {
    if (!buffer || buffer.length < 12) return null;
    if (buffer[0] === 0x4d && buffer[1] === 0x5a) return 'exe';
    if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return 'elf';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
    if (buffer.slice(0, 3).toString() === 'GIF') return 'gif';
    if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
    if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WAVE') return 'wav';
    if (buffer.slice(0, 3).toString() === 'ID3') return 'mp3';
    if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'mp3';
    if (buffer.slice(0, 4).toString() === 'OggS') return 'ogg';
    if (buffer.slice(0, 4).toString() === 'fLaC') return 'flac';
    if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return 'webm';
    if (buffer.slice(4, 8).toString() === 'ftyp') {
        const brand = buffer.slice(8, 12).toString().toLowerCase();
        if (brand.startsWith('m4a') || brand.startsWith('m4b')) return 'm4a';
        if (brand.startsWith('qt')) return 'mov';
        return 'mp4';
    }
    return null;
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

function family(kind) {
    if (kind === 'jpg' || kind === 'png' || kind === 'gif' || kind === 'webp') return 'imagen';
    if (kind === 'mp3' || kind === 'wav' || kind === 'ogg' || kind === 'flac' || kind === 'm4a') return 'audio';
    if (kind === 'mp4' || kind === 'mov' || kind === 'webm') return 'video';
    return '';
}

async function inspectFile(filePath, originalName) {
    const head = await readHead(filePath);
    const kind = detect(head);
    if (!kind || kind === 'exe' || kind === 'elf') {
        throw new HttpError(400, 'El archivo no es una imagen, un video o un audio permitido.', 'ARCHIVO');
    }
    const tipo = family(kind);
    const claimed = extensionOf(originalName);
    const allowed = tipo === 'imagen' ? EXTENSIONES_IMAGEN : tipo === 'audio' ? EXTENSIONES_AUDIO : EXTENSIONES_VIDEO;
    if (claimed && !allowed.includes(claimed) && claimed !== kind) {
        throw new HttpError(400, 'La extensión no coincide con el contenido del archivo.', 'ARCHIVO');
    }
    const stat = await fs.promises.stat(filePath);
    const maxImage = (Number(process.env.WORKING_MAX_IMAGE_MB) || 15) * 1024 * 1024;
    const maxVideo = (Number(process.env.WORKING_MAX_VIDEO_MB) || 512) * 1024 * 1024;
    const maxAudio = (Number(process.env.WORKING_MAX_AUDIO_MB) || 50) * 1024 * 1024;
    const max = tipo === 'imagen' ? maxImage : tipo === 'audio' ? maxAudio : maxVideo;
    if (stat.size > max) {
        throw new HttpError(400, `El archivo supera el límite de ${Math.round(max / 1024 / 1024)} MB.`, 'LIMITE_ARCHIVO');
    }
    if (stat.size < 16) {
        throw new HttpError(400, 'El archivo está vacío.', 'ARCHIVO');
    }
    return { tipo, extension: kind === 'jpg' ? 'jpg' : kind, bytes: stat.size };
}

module.exports = { extensionOf, detect, inspectFile, family };
