const path = require('path');
const { RIGHTS } = require('./constants');
const { words } = require('./text');

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'webm']);

function extensionOf(name) {
    return path.posix.extname(String(name || '')).toLowerCase().replace('.', '');
}

function normalizeZipPath(name) {
    const raw = String(name || '').replace(/\\/g, '/').trim();
    if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
        throw new Error('Ruta de ZIP no permitida.');
    }
    const parts = raw.split('/').filter((part) => part && part !== '.');
    if (!parts.length || parts.some((part) => part === '..' || part.includes('\0'))) {
        throw new Error('Ruta de ZIP no permitida.');
    }
    return parts.join('/');
}

function isNoise(name) {
    const base = name.split('/').pop();
    return name.startsWith('__MACOSX/') || base === '.DS_Store' || base.startsWith('._');
}

function validateMetadata(data, expectedId, options = {}) {
    const errors = [];
    const minDescription = options.minDescription || 80;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, errors: ['metadata.json tiene que ser un objeto.'], assets: [] };
    }
    if (data.version !== 1) errors.push('metadata.json debe declarar version 1.');
    if (data.news_id !== expectedId) errors.push(`news_id debe ser ${expectedId}.`);
    if (!String(data.research_agent || '').trim()) errors.push('Falta research_agent.');
    const status = data.investigation_status;
    if (!['completed', 'partial', 'blocked'].includes(status)) {
        errors.push('investigation_status debe ser completed, partial o blocked.');
    }
    if (!Array.isArray(data.assets) || !data.assets.length) errors.push('assets tiene que incluir al menos un material.');
    const assets = [];
    const names = new Set();
    (Array.isArray(data.assets) ? data.assets : []).forEach((asset, index) => {
        const label = `assets[${index}]`;
        if (!asset || typeof asset !== 'object') {
            errors.push(`${label} no es un objeto.`);
            return;
        }
        const type = asset.type === 'image' || asset.type === 'video' ? asset.type : '';
        if (!type) errors.push(`${label} type debe ser image o video.`);
        const description = String(asset.description || '').trim();
        if (words(description).length < 12 || description.length < minDescription) {
            errors.push(`${label} necesita una descripción propia, concreta y de al menos ${minDescription} caracteres.`);
        }
        if (asset.filename && description.toLowerCase() === String(asset.filename).toLowerCase()) {
            errors.push(`${label} no puede usar el nombre del archivo como descripción.`);
        }
        const rights = asset.rights_status || 'pending_verification';
        if (!RIGHTS.includes(rights)) errors.push(`${label} rights_status no es válido.`);
        const linkOnly = asset.local_file === false || !asset.filename;
        let filename = '';
        if (!linkOnly) {
            try {
                filename = normalizeZipPath(asset.filename);
            } catch (error) {
                errors.push(`${label} tiene una ruta inválida.`);
                return;
            }
            const ext = extensionOf(filename);
            if (type === 'image' && !IMAGE_EXT.has(ext)) errors.push(`${label} no es jpg, png o webp.`);
            if (type === 'video' && !VIDEO_EXT.has(ext)) errors.push(`${label} no es mp4, mov o webm.`);
            if (names.has(filename)) errors.push(`${label} repite el archivo ${filename}.`);
            names.add(filename);
        } else if (!asset.source_url) {
            errors.push(`${label} sin archivo local necesita source_url.`);
        }
        if (asset.source_url) {
            try {
                const url = new URL(asset.source_url);
                if (url.protocol !== 'http:' && url.protocol !== 'https:') errors.push(`${label} source_url debe ser http o https.`);
            } catch (error) {
                errors.push(`${label} source_url no es una URL.`);
            }
        }
        assets.push({
            filename,
            type,
            description,
            sourceUrl: asset.source_url || '',
            sourceName: String(asset.source_name || '').trim(),
            publishedAt: asset.published_at || null,
            location: String(asset.location || '').trim(),
            locationVerified: Boolean(asset.location_verified),
            rightsStatus: rights,
            illustrative: Boolean(asset.illustrative),
            archive: Boolean(asset.archive),
            linkOnly
        });
    });
    return { ok: errors.length === 0, errors, assets, status };
}

module.exports = {
    IMAGE_EXT,
    VIDEO_EXT,
    extensionOf,
    normalizeZipPath,
    isNoise,
    validateMetadata
};
