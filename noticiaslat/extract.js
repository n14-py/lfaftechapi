const { Source } = require('./models');
const { extractArticle } = require('./html');
const { getText, getBuffer } = require('./http');
const { storeObject } = require('./r2');
const { config } = require('./mode');
const { transition, recordError } = require('./repository');

let fetchHtml = null;
let fetchImage = null;

function setFetchForTests(fn) {
    fetchHtml = fn;
}

function setImageForTests(fn) {
    fetchImage = fn;
}

async function downloadHtml(url) {
    if (fetchHtml) return fetchHtml(url);
    const result = await getText(url, { timeout: 12000, maxBytes: 2000000 });
    return result.text;
}

function choosePrimary(sources) {
    return sources
        .filter((item) => (item.kind || 'article') === 'article' && item.url)
        .sort((a, b) => {
            const weight = (item) => (item.image ? 4 : 0) + (item.summary && item.summary.length > 40 ? 2 : 0) + (item.outlet ? 1 : 0);
            return weight(b) - weight(a);
        })[0] || null;
}

async function copyImage(event, imageUrl) {
    if (!imageUrl || !config().storeSourceImages) {
        return { url: imageUrl || '', key: '', stored: false };
    }
    try {
        const downloaded = fetchImage
            ? await fetchImage(imageUrl)
            : await getBuffer(imageUrl, { timeout: 10000, maxBytes: 8 * 1024 * 1024, headers: { Accept: 'image/*' } });
        const body = downloaded.data || downloaded;
        const type = (downloaded.headers && downloaded.headers['content-type']) || 'image/jpeg';
        if (String(type).includes('svg')) {
            return {
                url: imageUrl,
                key: '',
                stored: false,
                limitation: { code: 'IMAGEN_NO_ARCHIVADA', detail: 'La imagen principal es SVG y no se copió.' }
            };
        }
        const ext = String(type).includes('png') ? 'png' : (String(type).includes('webp') ? 'webp' : 'jpg');
        const key = `noticias-lat/${new Date().getUTCFullYear()}/${event.code}/original/portada.${ext}`;
        const stored = await storeObject({ key, body: Buffer.isBuffer(body) ? body : Buffer.from(body), contentType: type });
        return {
            url: stored.url || imageUrl,
            key: stored.key,
            stored: stored.storage === 'r2',
            limitation: stored.storage === 'r2' ? null : {
                code: 'IMAGEN_LOCAL',
                detail: 'La imagen principal quedó en el servidor porque R2 no está configurado. La URL original se conserva.'
            }
        };
    } catch (error) {
        return {
            url: imageUrl,
            key: '',
            stored: false,
            limitation: { code: 'IMAGEN_NO_DESCARGADA', detail: `No se copió la imagen. Se conserva la URL. ${error.message}` }
        };
    }
}

async function extractEvent(event) {
    if (event.state !== 'ARTICLE_EXTRACTING') {
        await transition(event, 'ARTICLE_EXTRACTING', 'sistema', 'Extracción del artículo principal.');
    }
    const sources = await Source.find({ eventId: event._id }).lean();
    const primary = choosePrimary(sources);
    if (!primary) {
        event.limitations = [{ code: 'SIN_FUENTE', detail: 'No hay un artículo con URL para extraer.' }];
        await recordError(event, 'ARTICLE_EXTRACTING', { message: 'Sin artículo con URL.', code: 'SIN_FUENTE' });
        await transition(event, 'REVIEW_REQUIRED', 'sistema', 'Sin artículo extraíble.');
        return event;
    }
    let html = '';
    try {
        html = await downloadHtml(primary.url);
    } catch (error) {
        event.limitations = [{ code: 'EXTRACCION_FALLIDA', detail: error.message }];
        await recordError(event, 'ARTICLE_EXTRACTING', error);
        await transition(event, 'FAILED', 'sistema', error.message);
        return event;
    }
    const extracted = extractArticle(html || '', primary.url);
    const limitations = [...extracted.limitations];
    const image = await copyImage(event, extracted.image || primary.image || '');
    if (image.limitation) limitations.push(image.limitation);
    event.article = {
        title: extracted.title || primary.title,
        content: extracted.content || '',
        imageUrl: image.url || '',
        imageR2Key: image.key || '',
        imageStored: Boolean(image.stored),
        rightsStatus: 'pending_verification',
        url: primary.url,
        outlet: extracted.outlet || primary.outlet || '',
        country: event.country,
        category: event.category,
        publishedAt: extracted.publishedAt || primary.publishedAt || null
    };
    event.limitations = limitations;
    const usable = event.article.content.length >= 400 && event.article.title;
    if (!usable) {
        await recordError(event, 'ARTICLE_EXTRACTING', { message: 'El cuerpo extraído no alcanza para investigar.', code: 'CUERPO_INCOMPLETO' });
        await transition(event, 'REVIEW_REQUIRED', 'sistema', limitations.map((item) => item.detail).join(' '));
        return event;
    }
    await transition(event, 'ARTICLE_READY', 'sistema', 'Artículo principal extraído.');
    await transition(event, 'PENDING_GROK', 'sistema', 'Lista para la investigación audiovisual.');
    await Source.updateMany({ eventId: event._id }, { $set: { primary: false } });
    await Source.updateOne({ eventId: event._id, url: primary.url }, { $set: { primary: true } });
    return event;
}

module.exports = { extractEvent, choosePrimary, setFetchForTests, setImageForTests };
