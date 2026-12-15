const { config } = require('./mode');
const { canTransition } = require('./states');
const { Asset, Source, Event } = require('./models');
const { claimState, unlock, transition, recordError } = require('./repository');
const { extractEvent } = require('./extract');
const { redact } = require('./editorial');
const { publishEvent } = require('./publish');

async function fail(event, error) {
    await recordError(event, event.state, error);
    if (event.state !== 'FAILED' && event.state !== 'REVIEW_REQUIRED' && canTransition(event.state, 'FAILED')) {
        await transition(event, 'FAILED', 'sistema', error.message);
    }
}

async function validateAssets(event) {
    if (event.state === 'MATERIAL_UPLOADED') {
        await transition(event, 'ASSET_VALIDATION', 'sistema', 'Revisión de archivos, descripciones y almacenamiento.');
    }
    const assets = await Asset.find({ eventId: event._id, superseded: false });
    const images = assets.filter((asset) => asset.type === 'image' && !asset.linkOnly);
    const videos = assets.filter((asset) => asset.type === 'video' && !asset.linkOnly);
    const limits = config();
    const problems = [];
    if (images.length < limits.minImages) problems.push(`Hay ${images.length} foto(s) y el mínimo es ${limits.minImages}.`);
    if (videos.length < limits.minVideos) problems.push(`Hay ${videos.length} video(s) y el mínimo es ${limits.minVideos}.`);
    if (limits.requireR2 && assets.some((asset) => !asset.linkOnly && asset.storage !== 'r2')) {
        problems.push('Cloudflare R2 no tiene todos los archivos. Se puede reintentar la subida sin perder la carpeta.');
    }
    if (!assets.length) problems.push('No hay materiales asociados.');
    if (problems.length) {
        await recordError(event, 'ASSET_VALIDATION', { message: problems.join(' '), code: 'MATERIAL' });
        await transition(event, 'REVIEW_REQUIRED', 'sistema', problems.join(' '));
        return event;
    }
    await transition(event, 'READY_FOR_WRITING', 'sistema', 'Materiales completos.');
    return event;
}

async function writeEvent(event) {
    const assets = await Asset.find({
        eventId: event._id,
        superseded: false,
        linkOnly: false,
        type: { $in: ['image', 'video'] }
    });
    if (!assets.length) {
        await recordError(event, event.state, { message: 'No se redacta sin los materiales de Grok.', code: 'SIN_MATERIAL' });
        if (canTransition(event.state, 'REVIEW_REQUIRED')) {
            await transition(event, 'REVIEW_REQUIRED', 'sistema', 'No se redacta sin los materiales de Grok.');
        }
        return event;
    }
    if (event.state === 'READY_FOR_WRITING' || event.state === 'REVIEW_REQUIRED' || event.state === 'TTS_READY' || event.state === 'PUBLISHED') {
        if (event.state !== 'READY_FOR_WRITING') {
            await transition(event, 'READY_FOR_WRITING', 'sistema', 'Se reabre la redacción.');
        }
        await transition(event, 'WRITING', 'sistema', 'La redacción de Noticias.lat está escribiendo.');
    }
    if (event.state !== 'WRITING') await transition(event, 'WRITING', 'sistema', 'Redacción.');
    const material = await Asset.find({ eventId: event._id, superseded: false }).lean();
    const sources = await Source.find({ eventId: event._id, kind: 'article' }).lean();
    event.sourceLines = sources.map((item) => `${item.outlet || 'Medio'} — ${item.title} — ${item.url}`);
    try {
        const editorial = await redact(event, material);
        event.editorial = editorial;
        await event.save();
        await transition(event, 'EDITORIAL_VALIDATION', 'sistema', 'Texto recibido.');
        await publishEvent(event);
        return event;
    } catch (error) {
        event.editorial = { errors: error.details || [error.message], failedAt: new Date() };
        await event.save();
        await recordError(event, 'WRITING', error);
        if (canTransition(event.state, 'REVIEW_REQUIRED')) {
            await transition(event, 'REVIEW_REQUIRED', 'sistema', error.message);
        }
        return event;
    }
}

async function withClaim(state, worker) {
    const event = await claimState(state);
    if (!event) return false;
    try {
        await worker(event);
    } catch (error) {
        await fail(event, error);
    } finally {
        await unlock(event);
    }
    return true;
}

async function tick() {
    await withClaim('SELECTED', (event) => extractEvent(event));
    await withClaim('MATERIAL_UPLOADED', async (event) => {
        await validateAssets(event);
        if (event.state === 'READY_FOR_WRITING' && config().autoEditorial) await writeEvent(event);
    });
    if (config().autoEditorial) {
        await withClaim('READY_FOR_WRITING', (event) => writeEvent(event));
    }
    const stale = new Date(Date.now() - 15 * 60 * 1000);
    const published = await Event.findOneAndUpdate(
        {
            state: 'PUBLISHED',
            'editorial.omitTts': { $ne: true },
            $or: [{ lockedAt: null }, { lockedAt: { $lt: stale } }]
        },
        { $set: { lockedAt: new Date() } },
        { sort: { createdAt: 1 }, new: true }
    );
    if (published) {
        try {
            const { writePackage } = require('./publish');
            await writePackage(published);
        } catch (error) {
            await fail(published, error);
        } finally {
            await unlock(published);
        }
    }
}

module.exports = { tick, validateAssets, writeEvent, fail };
