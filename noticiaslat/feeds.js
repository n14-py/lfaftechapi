const crypto = require('crypto');
const { Feed } = require('./models');
const { FEED_CATALOG } = require('./catalog');
const { loadSettings } = require('./settings');
const { getText, UA } = require('./http');
const ssrf = require('../working/ssrf');

const hostTails = new Map();

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function onHost(url, job) {
    let host = 'desconocido';
    try { host = new URL(url).host; } catch (error) { host = 'desconocido'; }
    const previous = hostTails.get(host) || Promise.resolve();
    const run = previous.then(job, job);
    hostTails.set(host, run.then(() => {}, () => {}));
    return run;
}

function decideCircuit(failures, status, settings) {
    const hard = status === 404 || status === 410 || status === 401 || status === 403;
    const limit = hard ? Math.min(2, settings.circuitFailures) : settings.circuitFailures;
    if (failures < limit) return 0;
    const steps = Math.min(8, failures);
    return settings.circuitCooldownMs * steps;
}

function statusOf(error) {
    if (error && error.response && error.response.status) return error.response.status;
    if (error && error.status) return error.status;
    return 0;
}

function hashItems(items) {
    const body = items.map((item) => `${item.url || ''}|${item.title || ''}`).join('\n');
    return crypto.createHash('sha256').update(body).digest('hex').slice(0, 24);
}

function compact(items) {
    return items.slice(0, 15).map((item) => ({
        kind: item.kind || 'article',
        platform: item.platform || '',
        title: item.title || '',
        url: item.url || '',
        outlet: item.outlet || '',
        country: item.country || '',
        publishedAt: item.publishedAt || null,
        summary: item.summary || '',
        image: item.image || ''
    }));
}

async function ensureCatalog() {
    const existing = new Set((await Feed.find().select('key').lean()).map((item) => item.key));
    const missing = FEED_CATALOG.filter((item) => !existing.has(item.key));
    if (!missing.length) return { inserted: 0 };
    const now = Date.now();
    await Feed.insertMany(missing.map((item, index) => ({
        ...item,
        nextDueAt: new Date(now + (index % 12) * 60 * 1000)
    })));
    return { inserted: missing.length };
}

async function dueFeeds(now = new Date()) {
    await ensureCatalog();
    return Feed.find({
        active: true,
        method: { $ne: 'unavailable' },
        url: { $ne: '' },
        $and: [
            { $or: [{ nextDueAt: null }, { nextDueAt: { $lte: now } }] },
            { $or: [{ circuitOpenUntil: null }, { circuitOpenUntil: { $lte: now } }] }
        ]
    }).sort({ priority: -1, nextDueAt: 1 });
}

async function parseBody(feed, text) {
    const sources = require('./sources');
    if (feed.method === 'gdelt') {
        const payload = JSON.parse(text);
        return sources.normalizeGdelt(payload).map((item) => ({ ...item, outlet: item.outlet || feed.name, country: item.country || feed.country }));
    }
    if (feed.method === 'trends') {
        const geo = (feed.country || 'mx').toUpperCase();
        return sources.normalizeTrends(text, geo);
    }
    if (feed.method === 'json') {
        const payload = JSON.parse(text);
        const rows = Array.isArray(payload) ? payload : (payload.items || []);
        return rows.slice(0, 20).map((row) => sources.mention({
            kind: 'signal',
            platform: 'json',
            title: row.title || row.query,
            url: row.url || '',
            outlet: feed.name,
            country: row.country || feed.country,
            publishedAt: row.published_at || new Date(),
            summary: row.summary || '',
            reach: row.reach || 0
        })).filter(Boolean);
    }
    const Parser = require('rss-parser');
    const parser = new Parser({ timeout: feed.timeoutMs || 12000, headers: { 'User-Agent': UA } });
    const parsed = await parser.parseString(text);
    return sources.normalizeRss(parsed, { outlet: feed.name, country: feed.country || '' });
}

async function remember(feed, patch) {
    Object.assign(feed, patch);
    feed.nextDueAt = new Date(Date.now() + (feed.intervalMs || 30 * 60 * 1000));
    await feed.save();
}

async function markFailure(feed, error, settings) {
    const status = statusOf(error);
    const failures = (feed.consecutiveFailures || 0) + 1;
    const wait = decideCircuit(failures, status, settings);
    const entry = {
        at: new Date(),
        status: status || '',
        message: String(error && error.message || error).slice(0, 300)
    };
    await remember(feed, {
        lastQueryAt: new Date(),
        lastStatus: status ? String(status) : 'error',
        lastError: entry.message,
        consecutiveFailures: failures,
        circuitOpenUntil: wait ? new Date(Date.now() + wait) : feed.circuitOpenUntil,
        recentErrors: [entry, ...(feed.recentErrors || [])].slice(0, 8)
    });
    return entry;
}

async function fetchFeed(feed, settings) {
    if (!feed.url || feed.method === 'unavailable') {
        return { mentions: [], error: null, skipped: true };
    }
    try {
        await ssrf.assertSafeUrl(feed.url);
    } catch (error) {
        const entry = await markFailure(feed, error, settings);
        return { mentions: [], error: { source: feed.name, message: entry.message, status: entry.status } };
    }
    const attempts = settings.fetchRetries;
    let lastError = null;
    for (let attempt = 0; attempt <= attempts; attempt += 1) {
        try {
            const body = await getText(feed.url, {
                timeout: feed.timeoutMs || settings.sourceTimeoutMs,
                maxBytes: feed.method === 'gdelt' ? 2500000 : 1500000
            });
            const previousHash = feed.lastHash;
            const mentions = await parseBody(feed, body.text);
            const items = compact(mentions);
            const hash = hashItems(items);
            const cached = Boolean(previousHash) && previousHash === hash;
            await remember(feed, {
                lastQueryAt: new Date(),
                lastSuccessAt: new Date(),
                lastStatus: '200',
                lastError: '',
                lastCount: items.length,
                lastHash: hash,
                lastItems: cached && feed.lastItems && feed.lastItems.length ? feed.lastItems : items,
                consecutiveFailures: 0,
                circuitOpenUntil: null
            });
            return { mentions: cached && feed.lastItems && feed.lastItems.length ? feed.lastItems : mentions, error: null, cached };
        } catch (error) {
            lastError = error;
            const status = statusOf(error);
            if (status === 404 || status === 410 || status === 401 || status === 403) break;
            if (attempt < attempts) await sleep(400 * (2 ** attempt));
        }
    }
    const entry = await markFailure(feed, lastError, settings);
    return { mentions: [], error: { source: feed.name, message: entry.message, status: entry.status } };
}

async function mapLimit(items, limit, worker) {
    const out = new Array(items.length);
    let cursor = 0;
    async function run() {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            out[index] = await worker(items[index], index);
        }
    }
    const width = Math.max(1, Math.min(limit, items.length || 1));
    await Promise.all(Array.from({ length: items.length ? width : 0 }, run));
    return out;
}

async function collectDue() {
    const settings = await loadSettings();
    const feeds = await dueFeeds();
    const mentions = [];
    const errors = [];
    const bySource = [];
    const results = await mapLimit(feeds, settings.fetchConcurrency, (feed) => onHost(feed.url, () => fetchFeed(feed, settings)));
    results.forEach((result, index) => {
        const feed = feeds[index];
        if (!result) return;
        mentions.push(...result.mentions);
        if (result.error) errors.push(result.error);
        bySource.push({
            name: feed.name,
            country: feed.country,
            method: feed.method,
            mentions: result.mentions.length,
            cached: Boolean(result.cached),
            error: result.error ? result.error.message : ''
        });
    });
    return { mentions, errors, bySource, consulted: feeds.length };
}

async function testFeed(id) {
    const feed = await Feed.findById(id);
    if (!feed) return null;
    const settings = await loadSettings();
    feed.circuitOpenUntil = null;
    const result = await fetchFeed(feed, { ...settings, fetchRetries: 0 });
    return { feed, ...result };
}

module.exports = {
    ensureCatalog,
    dueFeeds,
    collectDue,
    testFeed,
    decideCircuit,
    hashItems
};
