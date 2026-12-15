const mongoose = require('mongoose');
const { STATES } = require('./constants');

function model(name, schema, collection) {
    return mongoose.models[name] || mongoose.model(name, schema, collection);
}

const eventSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true, index: true },
    fingerprint: { type: String, required: true, unique: true, index: true },
    state: { type: String, enum: STATES, default: 'DETECTED', index: true },
    title: { type: String, default: '' },
    summary: { type: String, default: '' },
    country: { type: String, default: '', index: true },
    category: { type: String, default: 'sucesos', index: true },
    score: { type: Number, default: 0, index: true },
    scoreBreakdown: { type: Object, default: {} },
    scoreNotes: { type: Object, default: {} },
    veracityNote: { type: String, default: '' },
    selectionBand: { type: String, default: '', index: true },
    priority: { type: String, default: '' },
    kind: { type: String, default: 'acontecimiento' },
    parentEventId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    selectionReason: { type: String, default: '' },
    selectedDay: { type: String, default: '', index: true },
    context: { type: Object, default: {} },
    article: { type: Object, default: null },
    limitations: { type: [Object], default: [] },
    claimedBy: { type: String, default: '' },
    claimedAt: { type: Date, default: null },
    editorial: { type: Object, default: null },
    articleId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    failedFrom: { type: String, default: '' },
    discardedReason: { type: String, default: '' },
    history: { type: [Object], default: [] },
    fallos: { type: [Object], default: [] },
    sourceCount: { type: Number, default: 0 },
    publishedAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    lockedAt: { type: Date, default: null }
}, { timestamps: true });

const sourceSchema = new mongoose.Schema({
    eventId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    kind: { type: String, default: 'article', index: true },
    platform: { type: String, default: '', index: true },
    title: { type: String, default: '' },
    url: { type: String, default: '', index: true },
    outlet: { type: String, default: '' },
    country: { type: String, default: '' },
    publishedAt: { type: Date, default: null },
    summary: { type: String, default: '' },
    image: { type: String, default: '' },
    reach: { type: Number, default: 0 },
    primary: { type: Boolean, default: false }
}, { timestamps: true });

sourceSchema.index({ eventId: 1, url: 1 });

const assetSchema = new mongoose.Schema({
    eventId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    filename: { type: String, default: '' },
    type: { type: String, default: '' },
    description: { type: String, default: '' },
    sourceUrl: { type: String, default: '' },
    sourceName: { type: String, default: '' },
    publishedAt: { type: Date, default: null },
    location: { type: String, default: '' },
    locationVerified: { type: Boolean, default: false },
    rightsStatus: { type: String, default: 'pending_verification', index: true },
    illustrative: { type: Boolean, default: false },
    archive: { type: Boolean, default: false },
    linkOnly: { type: Boolean, default: false },
    r2Key: { type: String, default: '' },
    publicUrl: { type: String, default: '' },
    localPath: { type: String, default: '' },
    sha256: { type: String, default: '', index: true },
    bytes: { type: Number, default: 0 },
    mime: { type: String, default: '' },
    storage: { type: String, default: 'local' },
    superseded: { type: Boolean, default: false, index: true },
    uploadId: { type: String, default: '' }
}, { timestamps: true });

const uploadSchema = new mongoose.Schema({
    eventId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    uploadId: { type: String, required: true, unique: true, index: true },
    filename: { type: String, default: '' },
    expectedSize: { type: Number, default: 0 },
    received: { type: Number, default: 0 },
    sha256: { type: String, default: '' },
    state: { type: String, default: 'receiving', index: true },
    path: { type: String, default: '' },
    error: { type: String, default: '' },
    storedKeys: { type: [String], default: [] }
}, { timestamps: true });

const runSchema = new mongoose.Schema({
    kind: { type: String, default: 'radar', index: true },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: null },
    mentions: { type: Number, default: 0 },
    clusters: { type: Number, default: 0 },
    selected: { type: Number, default: 0 },
    avisos: { type: [Object], default: [] },
    capabilities: { type: Object, default: {} },
    bands: { type: Object, default: {} },
    byCountry: { type: [Object], default: [] },
    bySource: { type: [Object], default: [] }
}, { timestamps: true });

const feedSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, index: true },
    name: { type: String, default: '' },
    country: { type: String, default: '', index: true },
    language: { type: String, default: 'es' },
    url: { type: String, default: '' },
    mediaType: { type: String, default: 'diario' },
    categories: { type: [String], default: [] },
    priority: { type: Number, default: 2 },
    method: { type: String, default: 'rss', index: true },
    active: { type: Boolean, default: true, index: true },
    intervalMs: { type: Number, default: 30 * 60 * 1000 },
    timeoutMs: { type: Number, default: 12000 },
    system: { type: Boolean, default: false },
    note: { type: String, default: '' },
    lastQueryAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastStatus: { type: String, default: '' },
    lastError: { type: String, default: '' },
    lastCount: { type: Number, default: 0 },
    lastHash: { type: String, default: '' },
    lastItems: { type: [Object], default: [] },
    etag: { type: String, default: '' },
    consecutiveFailures: { type: Number, default: 0 },
    circuitOpenUntil: { type: Date, default: null },
    recentErrors: { type: [Object], default: [] },
    nextDueAt: { type: Date, default: null, index: true }
}, { timestamps: true });

const settingSchema = new mongoose.Schema({
    _id: String,
    values: { type: Object, default: {} }
}, { timestamps: true });

const errorSchema = new mongoose.Schema({
    eventId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    code: { type: String, default: '' },
    stage: { type: String, default: '', index: true },
    message: { type: String, default: '' },
    detail: { type: Object, default: null }
}, { timestamps: true });

const packageSchema = new mongoose.Schema({
    eventId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    code: { type: String, default: '', index: true },
    active: { type: Boolean, default: true, index: true },
    payload: { type: Object, default: {} }
}, { timestamps: true });

const counterSchema = new mongoose.Schema({
    _id: String,
    seq: { type: Number, default: 0 }
});

module.exports = {
    Event: model('Nl2Event', eventSchema, 'nl2_events'),
    Source: model('Nl2Source', sourceSchema, 'nl2_sources'),
    Asset: model('Nl2Asset', assetSchema, 'nl2_assets'),
    Upload: model('Nl2Upload', uploadSchema, 'nl2_uploads'),
    Run: model('Nl2Run', runSchema, 'nl2_runs'),
    Failure: model('Nl2Failure', errorSchema, 'nl2_errors'),
    Package: model('Nl2Package', packageSchema, 'nl2_packages'),
    Counter: model('Nl2Counter', counterSchema, 'nl2_counters'),
    Feed: model('Nl2Feed', feedSchema, 'nl2_feeds'),
    Setting: model('Nl2Setting', settingSchema, 'nl2_settings')
};
