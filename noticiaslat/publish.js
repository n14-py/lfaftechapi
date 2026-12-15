const Article = require('../models/article');
const { isOnceNews } = require('../utils/onceFilter');
const { CATEGORIES, byId } = require('./constants');
const { Asset, Source, Package } = require('./models');
const { transition, recordError } = require('./repository');
const { buildPackage } = require('./tts');
const { storeObject } = require('./r2');
const { clip, words } = require('./text');
const { HttpError } = require('./errors');

let summaryFn = null;

function setSummaryForTests(fn) {
    summaryFn = fn;
}

async function summaryOf(text) {
    if (summaryFn) return summaryFn(text);
    try {
        return await require('../utils/geminiClient').generateSummaryWithGemini(text);
    } catch (error) {
        return null;
    }
}

async function publishEvent(event) {
    if (event.state === 'EDITORIAL_VALIDATION') {
        await transition(event, 'READY_TO_PUBLISH', 'sistema', 'La redacción pasó la validación.');
    }
    if (event.state !== 'READY_TO_PUBLISH' && event.state !== 'PUBLISHED') {
        throw new HttpError(409, `No se puede publicar desde ${event.state}.`, 'ESTADO');
    }
    const editorial = event.editorial || {};
    if (!editorial.titulo || !editorial.cuerpo) {
        throw new HttpError(422, 'No hay una redacción válida para publicar.', 'REDACCION');
    }
    const image = event.article && event.article.imageUrl;
    if (!image) {
        await recordError(event, 'READY_TO_PUBLISH', { message: 'Falta la imagen principal.', code: 'IMAGEN' });
        await transition(event, 'REVIEW_REQUIRED', 'sistema', 'Falta la imagen principal. No se publicó.');
        return event;
    }
    const once = isOnceNews({
        titulo: editorial.titulo,
        articuloGenerado: editorial.cuerpo,
        enlaceOriginal: event.article.url,
        fuente: event.article.outlet
    });
    const categoria = (byId(CATEGORIES, event.category) || {}).bot || 'general';
    const descripcion = clip(words(editorial.cuerpo).slice(0, 42).join(' '), 280);
    const aiSummary = await summaryOf(editorial.cuerpo);
    const fields = {
        titulo: editorial.titulo,
        descripcion,
        imagen: image,
        articuloGenerado: editorial.cuerpo,
        aiSummary: aiSummary || undefined,
        categoria,
        pais: event.country || 'general'
    };
    if (event.articleId) {
        await Article.updateOne({ _id: event.articleId }, { $set: fields });
    } else {
        const clash = await Article.findOne({ enlaceOriginal: event.article.url }).select('_id');
        if (clash) {
            event.articleId = clash._id;
            await event.save();
            await recordError(event, 'READY_TO_PUBLISH', { message: 'La URL ya está publicada.', code: 'DUPLICADA' });
            await transition(event, 'REVIEW_REQUIRED', 'sistema', 'Esa URL ya está publicada. No se creó otra noticia.');
            return event;
        }
        const article = await Article.create({
            ...fields,
            sitio: 'noticias.lat',
            fuente: event.article.outlet || 'Noticias.lat',
            enlaceOriginal: event.article.url,
            fecha: event.article.publishedAt || event.publishedAt || new Date(),
            telegramPosted: false,
            videoProcessingStatus: once ? 'skipped_once' : 'tts_ready',
            nl2Codigo: event.code
        });
        event.articleId = article._id;
        await event.save();
    }
    if (once) {
        event.editorial = { ...(event.editorial || {}), omitTts: true };
        await event.save();
    }
    if (event.state === 'READY_TO_PUBLISH') {
        await transition(event, 'PUBLISHED', 'sistema', 'Publicada en Noticias.lat.');
    }
    if (once) return event;
    await writePackage(event);
    return event;
}

async function writePackage(event) {
    const assets = await Asset.find({ eventId: event._id, superseded: false }).lean();
    const sources = await Source.find({ eventId: event._id }).sort({ primary: -1, createdAt: 1 }).lean();
    const payload = buildPackage({
        code: event.code,
        articleId: event.articleId,
        title: event.editorial.titulo,
        narration: event.editorial.narracion || event.editorial.cuerpo,
        body: event.editorial.cuerpo,
        country: event.country,
        category: event.category,
        publishedAt: new Date().toISOString(),
        omitirYoutube: false,
        assets,
        sources: sources.filter((item) => item.kind === 'article').map((item) => ({
            medio: item.outlet,
            url: item.url,
            titulo: item.title,
            fecha: item.publishedAt,
            principal: Boolean(item.primary)
        }))
    });
    await Package.updateMany({ eventId: event._id, active: true }, { $set: { active: false } });
    await Package.create({ eventId: event._id, articleId: event.articleId, code: event.code, active: true, payload });
    try {
        await storeObject({
            key: `noticias-lat/${new Date().getUTCFullYear()}/${event.code}/tts-ffmpeg.json`,
            body: Buffer.from(JSON.stringify(payload, null, 2)),
            contentType: 'application/json'
        });
    } catch (error) {
        await recordError(event, 'TTS_READY', error);
    }
    if (event.state === 'PUBLISHED') {
        await transition(event, 'TTS_READY', 'sistema', 'Paquete para TTS-FMPEG 2.0 preparado.');
    }
    return payload;
}

module.exports = { publishEvent, writePackage, setSummaryForTests };
