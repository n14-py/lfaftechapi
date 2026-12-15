const { Setting } = require('./models');
const { config } = require('./mode');

let cache = null;
let cachedAt = 0;

function defaults() {
    const base = config();
    const reviewMin = Math.min(base.reviewMin, base.autoSelectMin);
    return {
        dailyTarget: base.dailyTarget,
        autoSelectMin: base.autoSelectMin,
        reviewMin,
        veryHighMin: Math.max(base.veryHighMin, base.autoSelectMin),
        fetchConcurrency: Math.min(8, Math.max(1, base.fetchConcurrency)),
        sourceTimeoutMs: base.sourceTimeoutMs,
        circuitFailures: base.circuitFailures,
        circuitCooldownMs: base.circuitCooldownMs,
        fetchRetries: base.fetchRetries
    };
}

function clampSettings(input) {
    const base = defaults();
    const merged = { ...base, ...(input || {}) };
    merged.dailyTarget = clampInt(merged.dailyTarget, 1, 100, base.dailyTarget);
    merged.autoSelectMin = clampInt(merged.autoSelectMin, 1, 100, base.autoSelectMin);
    merged.reviewMin = clampInt(merged.reviewMin, 0, merged.autoSelectMin, Math.min(base.reviewMin, merged.autoSelectMin));
    merged.veryHighMin = clampInt(merged.veryHighMin, merged.autoSelectMin, 100, Math.max(merged.autoSelectMin, base.veryHighMin));
    merged.fetchConcurrency = clampInt(merged.fetchConcurrency, 1, 8, base.fetchConcurrency);
    merged.sourceTimeoutMs = clampInt(merged.sourceTimeoutMs, 3000, 60000, base.sourceTimeoutMs);
    merged.circuitFailures = clampInt(merged.circuitFailures, 1, 10, base.circuitFailures);
    merged.circuitCooldownMs = clampInt(merged.circuitCooldownMs, 60000, 24 * 3600 * 1000, base.circuitCooldownMs);
    merged.fetchRetries = clampInt(merged.fetchRetries, 0, 4, base.fetchRetries);
    return merged;
}

function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
}

async function loadSettings() {
    if (cache && Date.now() - cachedAt < 5000) return cache;
    const base = defaults();
    let stored = {};
    try {
        const doc = await Setting.findById('pipeline').lean();
        stored = doc && doc.values ? doc.values : {};
    } catch (error) {
        stored = {};
    }
    cache = clampSettings({ ...base, ...stored });
    cachedAt = Date.now();
    return cache;
}

async function saveSettings(input) {
    const values = clampSettings(input);
    await Setting.findByIdAndUpdate('pipeline', { values }, { upsert: true, new: true });
    cache = values;
    cachedAt = Date.now();
    return values;
}

function clearSettingsCache() {
    cache = null;
    cachedAt = 0;
}

module.exports = { defaults, clampSettings, loadSettings, saveSettings, clearSettingsCache };
