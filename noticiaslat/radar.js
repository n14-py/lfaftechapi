const { Event, Run } = require('./models');
const { clusterMentions, planUpdates, fingerprintOf } = require('./cluster');
const { scoreEvent, selectionReason, categoryOf } = require('./score');
const { collect } = require('./sources');
const { config } = require('./mode');
const { countryName, dayKey } = require('./text');
const {
    nextCode, transition, contextFor, addSources, recentEvents, selectedToday
} = require('./repository');

let running = false;

async function applyScore(event, cluster, scored, configured) {
    const early = event.state === 'DETECTED' || event.state === 'PENDING_SELECTION';
    if (early) {
        event.title = cluster.title;
        event.summary = cluster.summary || event.summary;
        event.country = cluster.country || event.country;
        event.category = categoryOf(cluster.matchText || cluster.title);
        event.publishedAt = cluster.publishedAt || event.publishedAt;
        event.context = contextFor(cluster, scored);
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

async function applyMentions(mentions, options = {}) {
    const configured = options.configured || {};
    const clusters = clusterMentions(mentions || []);
    const existing = await recentEvents();
    const actions = planUpdates(existing, clusters);
    for (const action of actions) {
        const scored = scoreEvent({
            mentions: action.cluster.mentions,
            now: options.now || new Date(),
            configured
        });
        if (action.type === 'update') {
            const event = await Event.findOne({ fingerprint: action.fingerprint });
            if (!event || event.state === 'DISCARDED') continue;
            await applyScore(event, action.cluster, scored, configured);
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
                title: action.cluster.title,
                country: action.cluster.country || '',
                category: categoryOf(action.cluster.matchText || action.cluster.title)
            });
            await event.save();
            await transition(event, 'PENDING_SELECTION', 'radar', 'Acontecimiento agrupado.');
        }
        await applyScore(event, action.cluster, scored, configured);
    }
    const room = Math.max(0, config().dailyTarget - await selectedToday());
    const minScore = config().minScore;
    const candidates = room
        ? await Event.find({ state: 'PENDING_SELECTION', score: { $gte: minScore } }).sort({ score: -1, lastSeenAt: -1 }).limit(room)
        : [];
    for (const event of candidates) {
        event.selectedDay = dayKey(new Date());
        if (!event.selectionReason) {
            event.selectionReason = `Puntuación ${event.score}/100 en ${countryName(event.country)}.`;
        }
        await transition(event, 'SELECTED', 'radar', event.selectionReason);
    }
    return { clusters: clusters.length, selected: candidates.length, mentions: (mentions || []).length };
}

async function cycle() {
    if (running) return { skipped: true };
    running = true;
    const run = await Run.create({ kind: 'radar', startedAt: new Date() });
    try {
        const collected = await collect();
        const result = await applyMentions(collected.mentions, { configured: collected.capabilities });
        run.mentions = result.mentions;
        run.clusters = result.clusters;
        run.selected = result.selected;
        run.avisos = collected.errors;
        run.capabilities = collected.capabilities;
        run.finishedAt = new Date();
        await run.save();
        return { ...result, avisos: collected.errors, capabilities: collected.capabilities };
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
