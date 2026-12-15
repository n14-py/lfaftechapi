const { Event, Source, Failure, Counter } = require('./models');
const { assertTransition } = require('./states');
const { countryName, dayKey, clip } = require('./text');

async function nextCode() {
    const year = new Date().getUTCFullYear();
    const counter = await Counter.findOneAndUpdate(
        { _id: `event-${year}` },
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
    );
    return `NL2-${year}-${String(counter.seq).padStart(6, '0')}`;
}

async function recordError(event, stage, error) {
    const message = error && error.message ? error.message : String(error || 'Error');
    const entry = { at: new Date(), stage, message: message.slice(0, 500), code: error && error.code || '' };
    if (event) {
        event.fallos = [...(event.fallos || []), entry].slice(-40);
        await event.save();
    }
    await Failure.create({
        eventId: event ? event._id : null,
        code: entry.code,
        stage,
        message: entry.message
    });
    return entry;
}

async function transition(event, to, actor, reason) {
    const from = event.state;
    if (from === to) return event;
    assertTransition(from, to);
    event.history = [...(event.history || []), {
        from,
        to,
        at: new Date(),
        actor: actor || 'sistema',
        reason: reason || ''
    }].slice(-120);
    if (to === 'FAILED' || to === 'REVIEW_REQUIRED') event.failedFrom = from;
    event.state = to;
    await event.save();
    return event;
}

function contextFor(cluster, scored) {
    const articles = cluster.mentions.filter((item) => (item.kind || 'article') === 'article');
    return {
        what: clip(cluster.summary || cluster.title, 500),
        where: scored.where ? `${scored.where}, ${countryName(cluster.country)}` : countryName(cluster.country),
        when: cluster.publishedAt,
        who: [],
        importance: scored.breakdown.importancia >= 8 ? 'alta' : (scored.breakdown.importancia >= 4 ? 'media' : 'baja'),
        confirmed: scored.outlets.length ? [`Reportado por: ${scored.outlets.slice(0, 8).join(', ')}.`] : [],
        unconfirmed: scored.veracityNote ? [scored.veracityNote] : [],
        audiovisualPotential: cluster.mentions.some((item) => item.platform === 'youtube' || item.platform === 'tiktok')
            ? 'Hay señales de video público relacionadas. Hay que verificar que correspondan a este acontecimiento.'
            : 'Todavía no hay un video verificado. Puede existir material en los medios y en las redes.'
    };
}

async function addSources(event, mentions) {
    let added = 0;
    for (const item of mentions) {
        if (item.url) {
            const exists = await Source.findOne({ eventId: event._id, url: item.url }).select('_id');
            if (exists) continue;
        }
        await Source.create({
            eventId: event._id,
            kind: item.kind || 'article',
            platform: item.platform || '',
            title: item.title || '',
            url: item.url || '',
            outlet: item.outlet || '',
            country: item.country || '',
            publishedAt: item.publishedAt || null,
            summary: item.summary || '',
            image: item.image || '',
            reach: item.reach || 0
        });
        added += 1;
    }
    const count = await Source.countDocuments({ eventId: event._id, kind: 'article' });
    event.sourceCount = count;
    event.lastSeenAt = new Date();
    await event.save();
    return added;
}

async function loadMentions(eventId) {
    const rows = await Source.find({ eventId }).lean();
    return rows.map((row) => ({
        kind: row.kind,
        platform: row.platform,
        title: row.title,
        url: row.url,
        outlet: row.outlet,
        country: row.country,
        publishedAt: row.publishedAt,
        summary: row.summary,
        image: row.image,
        reach: row.reach
    }));
}

async function recentEvents() {
    const since = new Date(Date.now() - 72 * 3600 * 1000);
    const events = await Event.find({ updatedAt: { $gte: since }, state: { $ne: 'DISCARDED' } })
        .select('fingerprint title country state publishedAt')
        .lean();
    const sources = await Source.find({ eventId: { $in: events.map((event) => event._id) }, url: { $ne: '' } })
        .select('eventId url')
        .lean();
    const byEvent = new Map();
    sources.forEach((source) => {
        const key = String(source.eventId);
        if (!byEvent.has(key)) byEvent.set(key, []);
        byEvent.get(key).push(source.url);
    });
    return events.map((event) => ({ ...event, urls: byEvent.get(String(event._id)) || [] }));
}

async function selectedToday() {
    const day = dayKey(new Date());
    return Event.countDocuments({ selectedDay: day, state: { $nin: ['DETECTED', 'PENDING_SELECTION', 'DISCARDED'] } });
}

function lockedQuery(state) {
    const stale = new Date(Date.now() - 15 * 60 * 1000);
    return {
        state,
        $or: [{ lockedAt: null }, { lockedAt: { $lt: stale } }]
    };
}

async function claimState(state) {
    return Event.findOneAndUpdate(
        lockedQuery(state),
        { $set: { lockedAt: new Date() } },
        { sort: { score: -1, createdAt: 1 }, new: true }
    );
}

async function unlock(event) {
    event.lockedAt = null;
    await event.save();
}

module.exports = {
    nextCode,
    recordError,
    transition,
    contextFor,
    addSources,
    loadMentions,
    recentEvents,
    selectedToday,
    claimState,
    unlock,
    dayKey
};
