// Interruptor de la transición. El despachador de video, shorts y la web no dependen de esto.

function pipelineMode() {
    return String(process.env.NOTICIAS_LAT_PIPELINE || 'v2').trim().toLowerCase();
}

function legacyEditorialEnabled() {
    const mode = pipelineMode();
    return mode === 'legacy' || mode === 'v1';
}

function intEnv(name, fallback, { allowZero = false } = {}) {
    const raw = process.env[name];
    if (raw == null || String(raw).trim() === '') return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) return fallback;
    if (!allowZero && value <= 0) return fallback;
    if (allowZero && value < 0) return fallback;
    return value;
}

function flag(name, fallback) {
    const raw = process.env[name];
    if (raw == null || String(raw).trim() === '') return fallback;
    const value = String(raw).trim().toLowerCase();
    if (value === '1' || value === 'true' || value === 'si' || value === 'sí') return true;
    if (value === '0' || value === 'false' || value === 'no') return false;
    return fallback;
}

function config() {
    return {
        mode: pipelineMode(),
        legacy: legacyEditorialEnabled(),
        dailyTarget: intEnv('NL2_DAILY_TARGET', 20),
        minScore: intEnv('NL2_MIN_SCORE', 45, { allowZero: true }),
        autoSelectMin: intEnv('NL2_AUTO_SELECT_MIN', 70, { allowZero: true }),
        reviewMin: intEnv('NL2_REVIEW_MIN', 55, { allowZero: true }),
        veryHighMin: intEnv('NL2_VERY_HIGH_MIN', 85, { allowZero: true }),
        fetchConcurrency: intEnv('NL2_FETCH_CONCURRENCY', 4),
        sourceTimeoutMs: intEnv('NL2_SOURCE_TIMEOUT_MS', 12000),
        circuitFailures: intEnv('NL2_CIRCUIT_FAILURES', 3),
        circuitCooldownMs: intEnv('NL2_CIRCUIT_COOLDOWN_MS', 30 * 60 * 1000),
        fetchRetries: intEnv('NL2_FETCH_RETRIES', 2, { allowZero: true }),
        minImages: intEnv('NL2_MIN_IMAGES', 3, { allowZero: true }),
        minVideos: intEnv('NL2_MIN_VIDEOS', 3, { allowZero: true }),
        minDescription: intEnv('NL2_MIN_DESCRIPTION', 80),
        maxZipMb: intEnv('NL2_MAX_ZIP_MB', 1536),
        maxImageMb: intEnv('NL2_MAX_IMAGE_MB', 20),
        maxVideoMb: intEnv('NL2_MAX_VIDEO_MB', 512),
        maxUnzipMb: intEnv('NL2_MAX_UNZIP_MB', 2048),
        radarMs: intEnv('NL2_RADAR_MS', 5 * 60 * 1000),
        pipelineMs: intEnv('NL2_PIPELINE_MS', 60 * 1000),
        autoEditorial: flag('NL2_AUTO_EDITORIAL', true),
        requireR2: flag('NL2_REQUIRE_R2', true),
        storeSourceImages: flag('NL2_STORE_SOURCE_IMAGES', true),
        worker: flag('NL2_WORKER', true)
    };
}

module.exports = { pipelineMode, legacyEditorialEnabled, intEnv, flag, config };
