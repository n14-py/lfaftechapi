const mongoose = require('mongoose');

function model(name, schema, collection) {
    return mongoose.models[name] || mongoose.model(name, schema, collection);
}

const investigationSchema = new mongoose.Schema({
    codigo: { type: String, required: true, unique: true, index: true },
    titulo: { type: String, default: 'Sin título' },
    pais: { type: String, default: '', index: true },
    ciudad: { type: String, default: '' },
    categoria: { type: String, default: '', index: true },
    fechaAcontecimiento: { type: Date, default: null },
    fechaPublicacionFuente: { type: Date, default: null },
    prioridad: { type: String, default: 'normal', index: true },
    prioridadOrden: { type: Number, default: 2 },
    etiquetas: { type: [String], default: [] },
    observaciones: { type: String, default: '' },
    textoRecopilado: { type: String, default: '' },
    textoHash: { type: String, default: '' },
    estado: { type: String, default: 'borrador', index: true },
    archivada: { type: Boolean, default: false, index: true },
    eliminadoEn: { type: Date, default: null, index: true },
    asignadoA: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingUser', default: null },
    creadoPor: { type: String, default: '' },
    actualizadoPor: { type: String, default: '' },
    ultimoAutoguardado: { type: Date, default: null },
    alertasDuplicado: { type: [Object], default: [] },
    tieneAnalisisIa: { type: Boolean, default: false },
    notas: {
        type: [{
            texto: String,
            autor: String,
            creadoEn: { type: Date, default: Date.now }
        }],
        default: []
    }
}, { timestamps: true });

investigationSchema.index({ titulo: 1, pais: 1 });
investigationSchema.index({ createdAt: -1 });

const sourceSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true, index: true },
    medio: { type: String, default: '' },
    url: { type: String, default: '', index: true },
    titulo: { type: String, default: '' },
    autor: { type: String, default: '' },
    fechaPublicacion: { type: Date, default: null },
    fragmento: { type: String, default: '' },
    tipo: { type: String, default: 'otro' },
    observaciones: { type: String, default: '' },
    marca: { type: String, default: 'secundaria' },
    verificacion: { type: String, default: 'pendiente' },
    metadatos: { type: Object, default: null },
    orden: { type: Number, default: 0 }
}, { timestamps: true });

const assetSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', default: null, index: true },
    tipo: { type: String, enum: ['imagen', 'video', 'audio'], required: true, index: true },
    origenCarga: { type: String, default: 'archivo' },
    nombreOriginal: { type: String, default: '' },
    mime: { type: String, default: '' },
    extension: { type: String, default: '' },
    bytes: { type: Number, default: 0 },
    sha256: { type: String, default: '', index: true },
    rutaRelativa: { type: String, default: '' },
    urlExterna: { type: String, default: '' },
    miniaturaRelativa: { type: String, default: '' },
    descripcion: { type: String, default: '' },
    procedencia: { type: String, default: '' },
    autor: { type: String, default: '' },
    licencia: { type: String, default: '' },
    derechos: { type: String, default: 'pendiente', index: true },
    pais: { type: String, default: '', index: true },
    categoria: { type: String, default: '', index: true },
    fuenteId: { type: mongoose.Schema.Types.ObjectId, default: null },
    ancho: { type: Number, default: null },
    alto: { type: Number, default: null },
    duracionSeg: { type: Number, default: null },
    fechaCaptura: { type: Date, default: null },
    ubicacion: { type: String, default: '' },
    plataforma: { type: String, default: 'archivo' },
    orden: { type: Number, default: 0 },
    eliminadoEn: { type: Date, default: null, index: true },
    esDerivado: { type: Boolean, default: false },
    derivadoDe: { type: mongoose.Schema.Types.ObjectId, default: null },
    edicion: { type: Object, default: null },
    notaDescarga: { type: String, default: '' },
    sinSonido: { type: Boolean, default: false },
    reproducirCompleto: { type: Boolean, default: false }
}, { timestamps: true });

const clipSchema = new mongoose.Schema({
    archivoId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingAsset', required: true, index: true },
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true, index: true },
    inicio: { type: Number, required: true },
    fin: { type: Number, required: true },
    descripcion: { type: String, default: '' },
    prioridad: { type: String, default: 'normal' },
    observaciones: { type: String, default: '' },
    autorizacion: { type: String, default: 'pendiente' },
    orden: { type: Number, default: 0 },
    rutaRender: { type: String, default: '' },
    estadoRender: { type: String, default: '' }
}, { timestamps: true });

const revisionSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true, index: true },
    numero: { type: Number, default: 1 },
    campos: { type: [String], default: [] },
    antes: { type: Object, default: {} },
    despues: { type: Object, default: {} },
    autoguardado: { type: Boolean, default: false },
    actor: { type: String, default: '' }
}, { timestamps: true });

const aiRunSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true, index: true },
    estado: { type: String, default: 'lista', index: true },
    paquete: { type: Object, default: {} },
    resultado: { type: Object, default: null },
    modelo: { type: String, default: '' },
    error: { type: String, default: '' },
    textoOriginalHash: { type: String, default: '' },
    actor: { type: String, default: '' }
}, { timestamps: true });

const productionSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true },
    articleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', default: null, index: true },
    active: { type: Boolean, default: true, index: true },
    intento: { type: Number, default: 1 },
    idempotencyKey: { type: String, default: '' },
    estado: { type: String, default: 'preparando', index: true },
    enviadoEn: { type: Date, default: null },
    generadoEn: { type: Date, default: null },
    publicadoEn: { type: Date, default: null },
    respuesta: { type: Object, default: null },
    error: { type: String, default: '' },
    rutaArchivo: { type: String, default: '' },
    youtubeId: { type: String, default: '' },
    detalle: { type: String, default: '' },
    ultimoEstadoNotificado: { type: String, default: '' },
    alertaEstancadaEn: { type: Date, default: null },
    instrucciones: { type: String, default: '' },
    textoEnviado: { type: String, default: '' },
    textoOriginalHash: { type: String, default: '' },
    fuentesSnapshot: { type: [Object], default: [] },
    archivosSnapshot: { type: [Object], default: [] },
    corridaIaId: { type: mongoose.Schema.Types.ObjectId, default: null },
    actor: { type: String, default: '' },
    reemplazada: { type: Boolean, default: false }
}, { timestamps: true });

productionSchema.index({ investigacionId: 1, createdAt: -1 });
productionSchema.index(
    { investigacionId: 1 },
    { unique: true, partialFilterExpression: { active: true } }
);

const youtubeSchema = new mongoose.Schema({
    investigacionId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingInvestigation', required: true, index: true },
    produccionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    canalIndice: { type: Number, default: null },
    canalNombre: { type: String, default: '' },
    canalId: { type: String, default: '' },
    videoId: { type: String, required: true, index: true },
    url: { type: String, default: '' },
    tituloPublicado: { type: String, default: '' },
    publicadoEn: { type: Date, default: null },
    duracionSeg: { type: Number, default: null },
    vistas: { type: Number, default: null },
    meGusta: { type: Number, default: null },
    comentarios: { type: Number, default: null },
    minutosReproducidos: { type: Number, default: null },
    duracionMediaSeg: { type: Number, default: null },
    impresiones: { type: Number, default: null },
    ctrImpresiones: { type: Number, default: null },
    ingresosEstimados: { type: Number, default: null },
    ingresosFinalizados: { type: Number, default: null },
    naturalezaIngreso: { type: String, default: 'no_disponible' },
    rpm: { type: Number, default: null },
    cpm: { type: Number, default: null },
    moneda: { type: String, default: 'USD' },
    ultimaActualizacion: { type: Date, default: null },
    errorSincronizacion: { type: String, default: '' },
    metricasDisponibles: { type: [String], default: [] },
    manual: { type: Boolean, default: false },
    propietarioCanal: { type: Boolean, default: false }
}, { timestamps: true });

const metricSchema = new mongoose.Schema({
    enlaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingYoutubeLink', required: true, index: true },
    videoId: { type: String, required: true, index: true },
    fecha: { type: String, required: true },
    alcance: { type: String, default: 'video' },
    vistas: { type: Number, default: null },
    ingresosEstimados: { type: Number, default: null },
    meGusta: { type: Number, default: null },
    comentarios: { type: Number, default: null },
    minutosReproducidos: { type: Number, default: null },
    duracionMediaSeg: { type: Number, default: null }
}, { timestamps: true });

metricSchema.index({ enlaceId: 1, fecha: 1 }, { unique: true });

const notificationSchema = new mongoose.Schema({
    tipo: { type: String, required: true, index: true },
    titulo: { type: String, default: '' },
    detalle: { type: String, default: '' },
    investigacionId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
    leidaEn: { type: Date, default: null, index: true },
    destinatario: { type: String, default: '' },
    meta: { type: Object, default: null }
}, { timestamps: true });

const auditSchema = new mongoose.Schema({
    accion: { type: String, required: true, index: true },
    actor: { type: String, default: '' },
    entidad: { type: String, default: '' },
    entidadId: { type: String, default: '' },
    detalle: { type: String, default: '' },
    ip: { type: String, default: '' }
}, { timestamps: true });

const userSchema = new mongoose.Schema({
    nombre: { type: String, required: true },
    email: { type: String, required: true, unique: true, index: true },
    rol: { type: String, enum: ['admin', 'investigador'], default: 'investigador' },
    passwordHash: { type: String, required: true },
    activo: { type: Boolean, default: true }
}, { timestamps: true });

const counterSchema = new mongoose.Schema({
    _id: String,
    seq: { type: Number, default: 0 }
});

const editJobSchema = new mongoose.Schema({
    archivoId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkingAsset', required: true, index: true },
    investigacionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    parametros: { type: Object, default: {} },
    estado: { type: String, default: 'en_cola', index: true },
    archivoResultadoId: { type: mongoose.Schema.Types.ObjectId, default: null },
    error: { type: String, default: '' },
    iniciadoEn: { type: Date, default: null },
    terminadoEn: { type: Date, default: null }
}, { timestamps: true });

const tagSchema = new mongoose.Schema({
    nombre: { type: String, required: true, unique: true }
}, { timestamps: true });

module.exports = {
    Investigation: model('WorkingInvestigation', investigationSchema, 'working_investigations'),
    Source: model('WorkingSource', sourceSchema, 'working_sources'),
    Asset: model('WorkingAsset', assetSchema, 'working_assets'),
    Clip: model('WorkingClip', clipSchema, 'working_clips'),
    Revision: model('WorkingRevision', revisionSchema, 'working_revisions'),
    AiRun: model('WorkingAiRun', aiRunSchema, 'working_ai_runs'),
    Production: model('WorkingProduction', productionSchema, 'working_productions'),
    YoutubeLink: model('WorkingYoutubeLink', youtubeSchema, 'working_youtube_links'),
    Metric: model('WorkingMetric', metricSchema, 'working_metrics'),
    Notification: model('WorkingNotification', notificationSchema, 'working_notifications'),
    Audit: model('WorkingAudit', auditSchema, 'working_audits'),
    User: model('WorkingUser', userSchema, 'working_users'),
    Counter: model('WorkingCounter', counterSchema, 'working_counters'),
    EditJob: model('WorkingEditJob', editJobSchema, 'working_edit_jobs'),
    Tag: model('WorkingTag', tagSchema, 'working_tags')
};
