// Archivo: lfaftechapi/models/article.js
const mongoose = require('mongoose');

// Este es el "molde" universal para todos los artículos
const ArticleSchema = new mongoose.Schema({
    titulo: { type: String, required: true },
    descripcion: { type: String, required: true },
    imagen: { type: String, required: true },
    
    // 'categoria' será "general", "deportes", "tecnologia", etc.
    // (Gracias a bedrockClient.js, ahora siempre llegará limpia y en minúsculas)
    categoria: { type: String, required: true, index: true }, 
    
    // 'sitio' será "noticias.lat", etc.
    sitio: { type: String, required: true, index: true }, 

    // 'pais' (ej. 'py', 'cl', 'ar', o null si es regional)
    pais: { type: String, index: true, sparse: true },
    
    // El artículo largo generado por la IA
    articuloGenerado: { type: String, required: true }, 

    // Este campo nos dirá si el bot de Telegram ya lo publicó.
    telegramPosted: { type: Boolean, default: false, index: true },

    // --- CAMPOS PARA EL BOT DE YOUTUBE ---
    // 'pending': Esperando turno
    // 'processing': El bot de Python lo está creando
    // 'complete': Ya existe en YouTube
    // 'failed': Algo salió mal
    videoProcessingStatus: { 
        type: String, 
        // ¡Agregamos los estados exclusivos para Shorts!
        enum: ['pending', 'processing', 'complete', 'failed', 'pending_short', 'processing_short', 'rejected_policy', 'skipped_once', 'tts_ready'], 
        default: 'pending', 
        index: true 
    },
// El ID del video de YouTube (ej: dQw4w9WgXcQ)

    youtubeId: { type: String, default: null },
    videoUrl: { type: String, default: null }, // Nuevo: URL del video en Cloudflare
    audioUrl: { type: String, default: null }, // Nuevo: URL del audio en Cloudflare
    aiSummary: { type: String, default: null }, // ¡AQUÍ GUARDAMOS EL RESUMEN ADELANTADO!
    escenasJSON: { type: Object, default: null },
    adId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ad', default: null },

    fuente: String,

    fuente: String,
    enlaceOriginal: { type: String, unique: true }, // 'unique:true' evita duplicados
    fecha: { type: Date, default: Date.now },
    // Solo lo escribe Noticias LAT Working. 1 = carga manual y sale primera.
    // Las noticias de la API no traen este campo y siguen en el orden de siempre.
    prioridadCola: { type: Number },
    // Lo escribe Noticias.lat 2.0. Las noticias anteriores no tienen este campo.
    nl2Codigo: { type: String }
}, { timestamps: true });


// =========================================================
// 🚀 OPTIMIZACIÓN DE ÍNDICES (Estrategia "Máximo Espacio")
// =========================================================

// 1. ÍNDICE DE BÚSQUEDA DE TEXTO (Vital para el buscador)
// Esto permite buscar palabras dentro del título y descripción.
ArticleSchema.index({ 
    titulo: 'text', 
    descripcion: 'text' 
});

// 2. ÍNDICES COMPUESTOS (Para velocidad en la Home y Filtros)
// Ayudan a mostrar "Lo último de Política" o "Lo último de Argentina" rapidísimo.
ArticleSchema.index({ sitio: 1, fecha: -1 });
ArticleSchema.index({ pais: 1, fecha: -1 });
ArticleSchema.index({ categoria: 1, fecha: -1 });
ArticleSchema.index({ nl2Codigo: 1 }, { unique: true, sparse: true });

// Exportamos el modelo
module.exports = mongoose.model('Article', ArticleSchema);