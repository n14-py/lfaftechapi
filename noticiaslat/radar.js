const { Event, Source, Run } = require('./models');
const { clusterMentions, planUpdates, fingerprintOf } = require('./cluster');
const { scoreEvent, selectionReason, categoryOf, outletKey } = require('./score');
const { collect } = require('./sources');
const { loadSettings } = require('./settings');
const { countryName, dayKey } = require('./text');
const {
    nextCode, transition, contextFor, addSources, recentEvents, selectedToday
} = require('./repository');

let running = false;
const OPEN_UPDATE = ['DETECTED', 'PENDING_SELECTION', 'SELECTED', 'ARTICLE_EXTRACTING', 'ARTICLE_READY', 'PENDING_GROK', 'GROK_WORKING', 'MATERIAL_UPLOADING'];

async function applyScore(event, cluster, scored) {
    const early = event.state === 'DETECTED' || event.state === 'PENDING_SELECTION';
    if (early) {
        event.title = cluster.title;
        event.summary = cluster.summary || event.summary;
        event.country = cluster.country || event.country;
        event.category = categoryOf(cluster.matchText || cluster.title);
        event.publishedAt = cluster.publishedAt || event.publishedAt;
        event.context = contextFor(cluster, scored);
        event.selectionBand = scored.band;
        event.priority = scored.priority;
        event.selectionReason = selectionReason(scored, cluster);
    }
    event.score = scored.total;
    event.scoreBreakdown = scored.breakdown;
    event.scoreNotes = scored.notes;
    event.veracityNote = scored.veracityNote || '';
    event.lastSeenAt = new Date();
    await event.save();
    await addSources(event, cluster.mentions);
    return event;
}

async function openUpdate(parent) {
    return Event.findOne({ parentEventId: parent._id, state: { $in: OPEN_UPDATE } });
}

async function maybeUpdateStory(parent, cluster, scored) {
    const known = await Source.find({ eventId: parent._id }).select('url outlet').lean();
    const knownUrls = new Set(known.map((item) => item.url).filter(Boolean));
    const knownOutlets = new Set(known.map((item) => outletKey(item)).filter(Boolean));
    const freshOutlets = new Set(
        cluster.mentions
            .filter((item) => item.url && !knownUrls.has(item.url))
            .map((item) => outletKey(item))
            .filter((key) => key && !knownOutlets.has(key))
    );
    if (!freshOutlets.size) {
        parent.lastSeenAt = new Date();
        await parent.save();
        return null;
    }
    const current = await openUpdate(parent);
    if (current) {
        await applyScore(current, cluster, scored);
        return current;
    }
    const code = await nextCode();
    const event = new Event({
        code,
        fingerprint: fingerprintOf(cluster, `upd:${parent._id}:${dayKey(new Date())}`),
        state: 'DETECTED',
        kind: 'actualizacion',
        parentEventId: parent._id,
        title: cluster.title,
        country: cluster.country || parent.country || '',
        category: categoryOf(cluster.matchText || cluster.title)
    });
    await event.save();
    await transition(event, 'PENDING_SELECTION', 'radar', `Actualización de ${parent.code}. Medios nuevos: ${[...freshOutlets].slice(0, 6).join(', ')}.`);
    await applyScore(event, cluster, scored);
    return event;
}

function countryReport(clusters, selectedCountries) {
    const rows = new Map();
    clusters.forEach((cluster) => {
        const country = cluster.country || '';
        if (!rows.has(country)) rows.set(country, { country, nombre: countryName(country), mentions: 0, clusters: 0, selected: 0 });
        const row = rows.get(country);
        row.clusters += 1;
        row.mentions += cluster.mentions.length;
    });
    selectedCountries.forEach((country) => {
        const key = country || '';
        if (!rows.has(key)) rows.set(key, { country: key, nombre: countryName(key), mentions: 0, clusters: 0, selected: 0 });
        rows.get(key).selected += 1;
    });
    return [...rows.values()].sort((a, b) => b.mentions - a.mentions);
}

async function applyMentions(mentions, options = {}) {
    const settings = options.settings || await loadSettings();
    const configured = options.configured || {};
    const clusters = clusterMentions(mentions || []);
    const existing = await recentEvents();
    const actions = planUpdates(existing, clusters);
    const bands = { auto: 0, evaluacion: 0, bajo: 0 };
    for (const action of actions) {
        const scored = scoreEvent({
            mentions: action.cluster.mentions,
            now: options.now || new Date(),
            configured,
            autoMin: settings.autoSelectMin,
            reviewMin: settings.reviewMin,
            veryHighMin: settings.veryHighMin
        });
        if (action.type === 'update') {
            const event = await Event.findOne({ fingerprint: action.fingerprint });
            if (!event || event.state === 'DISCARDED') continue;
            if (event.state === 'PUBLISHED' || event.state === 'TTS_READY') {
                const child = await maybeUpdateStory(event, action.cluster, scored);
                if (child && bands[child.selectionBand] != null && child.state === 'PENDING_SELECTION') bands[child.selectionBand] += 1;
                continue;
            }
            await applyScore(event, action.cluster, scored);
            if (event.state === 'PENDING_SELECTION' && bands[scored.band] != null) bands[scored.band] += 1;
            continue;
        }
        const fingerprint = fingerprintOf(action.cluster);
        let event = await Event.findOne({ fingerprint });
        if (!event) {
            const code = await nextCode();
            event = new Event({
                code,
                fingerprint,
                state: 'DETECTED',
                kind: 'acontecimiento',
                title: action.cluster.title,
                country: action.cluster.country || '',
                category: categoryOf(action.cluster.matchText || action.cluster.title)
            });
            await event.save();
            await transition(event, 'PENDING_SELECTION', 'radar', 'Acontecimiento agrupado. Todavía no entra a Grok.');
        }
        if (event.state === 'DISCARDED') continue;
        if (event.state === 'PUBLISHED' || event.state === 'TTS_READY') {
            await maybeUpdateStory(event, action.cluster, scored);
            continue;
        }
        await applyScore(event, action.cluster, scored);
        if (event.state === 'PENDING_SELECTION' && bands[scored.band] != null) bands[scored.band] += 1;
    }
    const room = Math.max(0, settings.dailyTarget - await selectedToday());
    const candidates = room
        ? await Event.find({ state: 'PENDING_SELECTION', score: { $gte: settings.autoSelectMin } }).sort({ score: -1, lastSeenAt: -1 }).limit(room)
        : [];
    for (const event of candidates) {
        event.selectedDay = dayKey(new Date());
        event.selectionBand = 'auto';
        if (!event.selectionReason) event.selectionReason = `Puntuación ${event.score}/100.`;
        await event.save();
        await transition(event, 'SELECTED', 'radar', event.selectionReason);
    }
    return {
        clusters: clusters.length,
        selected: candidates.length,
        mentions: (mentions || []).length,
        bands,
        byCountry: countryReport(clusters, candidates.map((event) => event.country || '')),
        thresholds: {
            auto: settings.autoSelectMin,
            evaluacion: settings.reviewMin,
            muyAlta: settings.veryHighMin,
            objetivo: settings.dailyTarget
        }
    };
}

async function cycle() {
    if (running) return { skipped: true };
    running = true;
    const run = await Run.create({ kind: 'radar', startedAt: new Date() });
    try {
        const collected = await collect();
        const settings = await loadSettings();
        const result = await applyMentions(collected.mentions, { configured: collected.capabilities, settings });
        run.mentions = result.mentions;
        run.clusters = result.clusters;
        run.selected = result.selected;
        run.avisos = collected.errors;
        run.capabilities = collected.capabilities;
        run.bands = result.bands;
        run.byCountry = result.byCountry;
        run.bySource = collected.bySource || [];
        run.finishedAt = new Date();
        await run.save();
        return { ...result, avisos: collected.errors, capabilities: collected.capabilities, bySource: run.bySource };
    } catch (error) {
        run.avisos = [{ source: 'radar', message: error.message }];
        run.finishedAt = new Date();
        await run.save();
        throw error;
    } finally {
        running = false;
    }
}

function requestCycle() {
    setImmediate(() => {
        cycle().catch((error) => console.error('[LATAM RADAR]', error.message));
    });
}

module.exports = { applyMentions, cycle, requestCycle };
