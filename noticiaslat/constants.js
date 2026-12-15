const STATES = [
    'DETECTED',
    'PENDING_SELECTION',
    'SELECTED',
    'ARTICLE_EXTRACTING',
    'ARTICLE_READY',
    'PENDING_GROK',
    'GROK_WORKING',
    'MATERIAL_UPLOADING',
    'MATERIAL_UPLOADED',
    'ASSET_VALIDATION',
    'READY_FOR_WRITING',
    'WRITING',
    'EDITORIAL_VALIDATION',
    'READY_TO_PUBLISH',
    'PUBLISHED',
    'TTS_READY',
    'FAILED',
    'REVIEW_REQUIRED',
    'DISCARDED'
];

const STATE_LABELS = {
    DETECTED: 'Detectada',
    PENDING_SELECTION: 'Pendiente de selección',
    SELECTED: 'Seleccionada',
    ARTICLE_EXTRACTING: 'Extrayendo artículo',
    ARTICLE_READY: 'Artículo listo',
    PENDING_GROK: 'Pendiente de investigación',
    GROK_WORKING: 'En investigación',
    MATERIAL_UPLOADING: 'Subiendo materiales',
    MATERIAL_UPLOADED: 'Materiales recibidos',
    ASSET_VALIDATION: 'Validando materiales',
    READY_FOR_WRITING: 'Lista para redacción',
    WRITING: 'Redactando',
    EDITORIAL_VALIDATION: 'Validando redacción',
    READY_TO_PUBLISH: 'Lista para publicar',
    PUBLISHED: 'Publicada',
    TTS_READY: 'Lista para TTS-FMPEG',
    FAILED: 'Error',
    REVIEW_REQUIRED: 'Requiere revisión',
    DISCARDED: 'Descartada'
};

const COUNTRIES = [
    { id: 'ar', nombre: 'Argentina' },
    { id: 'bo', nombre: 'Bolivia' },
    { id: 'br', nombre: 'Brasil' },
    { id: 'cl', nombre: 'Chile' },
    { id: 'co', nombre: 'Colombia' },
    { id: 'cr', nombre: 'Costa Rica' },
    { id: 'cu', nombre: 'Cuba' },
    { id: 'do', nombre: 'República Dominicana' },
    { id: 'ec', nombre: 'Ecuador' },
    { id: 'gt', nombre: 'Guatemala' },
    { id: 'hn', nombre: 'Honduras' },
    { id: 'mx', nombre: 'México' },
    { id: 'ni', nombre: 'Nicaragua' },
    { id: 'pa', nombre: 'Panamá' },
    { id: 'pe', nombre: 'Perú' },
    { id: 'py', nombre: 'Paraguay' },
    { id: 'sv', nombre: 'El Salvador' },
    { id: 'uy', nombre: 'Uruguay' },
    { id: 've', nombre: 'Venezuela' },
    { id: 'us', nombre: 'Estados Unidos' },
    { id: 'es', nombre: 'España' },
    { id: 'pr', nombre: 'Puerto Rico' }
];

const CATEGORIES = [
    { id: 'sucesos', nombre: 'Sucesos', bot: 'general' },
    { id: 'clima', nombre: 'Clima', bot: 'general' },
    { id: 'politica', nombre: 'Política', bot: 'politica' },
    { id: 'economia', nombre: 'Economía', bot: 'economia' },
    { id: 'sociedad', nombre: 'Sociedad', bot: 'general' },
    { id: 'deportes', nombre: 'Deportes', bot: 'deportes' },
    { id: 'tecnologia', nombre: 'Tecnología', bot: 'tecnologia' },
    { id: 'salud', nombre: 'Salud', bot: 'salud' },
    { id: 'cultura', nombre: 'Cultura', bot: 'entretenimiento' },
    { id: 'internacional', nombre: 'Internacional', bot: 'internacional' }
];

const RIGHTS = [
    'pending_verification',
    'public_domain',
    'licensed',
    'press_embed',
    'link_only',
    'user_generated',
    'unknown',
    'do_not_use'
];

const METADATA_EXAMPLE = {
    version: 1,
    news_id: 'NL2-2026-000001',
    research_agent: 'grok',
    investigation_status: 'completed',
    event_summary: 'Las lluvias acumuladas anegaron avenidas de Asunción. Los medios coinciden en las dificultades de circulación. No hay todavía un parte oficial con el número de evacuados.',
    confirmed: ['Varios medios describen calles anegadas en Asunción después de lluvias intensas.'],
    unconfirmed: ['Cifras de evacuados que circulan en redes y no aparecen en los artículos extraídos.'],
    assets: [
        {
            filename: 'fotos/foto1.jpg',
            type: 'image',
            description: 'Fotografía de una avenida de Asunción con agua acumulada sobre la calzada y vehículos avanzando despacio. Se ven veredas cubiertas y el cielo nublado. El encuadre corresponde al temporal descrito por los medios, no a un archivo genérico de lluvia.',
            source_url: 'https://ejemplo.noticias.lat/nota',
            source_name: 'Medio original',
            published_at: null,
            location: 'Asunción, Paraguay',
            location_verified: false,
            rights_status: 'pending_verification',
            illustrative: false,
            archive: false
        }
    ]
};

function byId(list, id) {
    return list.find((item) => item.id === id) || null;
}

module.exports = {
    STATES,
    STATE_LABELS,
    COUNTRIES,
    CATEGORIES,
    RIGHTS,
    METADATA_EXAMPLE,
    byId
};
