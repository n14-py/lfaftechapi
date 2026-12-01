// Catálogos y contratos de Noticias LAT Working.
// Las categorías y países del módulo son editoriales.
// El adaptador de producción los traduce al vocabulario que ya usa el bot.

const PAISES = [
    { id: 'paraguay', nombre: 'Paraguay', iso: 'py' },
    { id: 'argentina', nombre: 'Argentina', iso: 'ar' },
    { id: 'uruguay', nombre: 'Uruguay', iso: 'uy' },
    { id: 'brasil', nombre: 'Brasil', iso: 'br' },
    { id: 'bolivia', nombre: 'Bolivia', iso: 'bo' },
    { id: 'chile', nombre: 'Chile', iso: 'cl' },
    { id: 'peru', nombre: 'Perú', iso: 'pe' },
    { id: 'ecuador', nombre: 'Ecuador', iso: 'ec' },
    { id: 'colombia', nombre: 'Colombia', iso: 'co' },
    { id: 'venezuela', nombre: 'Venezuela', iso: 've' },
    { id: 'mexico', nombre: 'México', iso: 'mx' },
    { id: 'internacional', nombre: 'Internacional', iso: 'general' }
];

const CATEGORIAS = [
    { id: 'politica', nombre: 'Política', bot: 'politica' },
    { id: 'economia', nombre: 'Economía', bot: 'economia' },
    { id: 'sociedad', nombre: 'Sociedad', bot: 'general' },
    { id: 'seguridad', nombre: 'Seguridad', bot: 'general' },
    { id: 'policiales', nombre: 'Policiales', bot: 'general' },
    { id: 'tecnologia', nombre: 'Tecnología', bot: 'tecnologia' },
    { id: 'deportes', nombre: 'Deportes', bot: 'deportes' },
    { id: 'entretenimiento', nombre: 'Entretenimiento', bot: 'entretenimiento' },
    { id: 'internacional', nombre: 'Internacional', bot: 'internacional' },
    { id: 'ciencia', nombre: 'Ciencia', bot: 'tecnologia' },
    { id: 'salud', nombre: 'Salud', bot: 'salud' },
    { id: 'viral', nombre: 'Viral', bot: 'general' },
    { id: 'otros', nombre: 'Otros', bot: 'general' }
];

const PRIORIDADES = [
    { id: 'baja', nombre: 'Baja', orden: 3 },
    { id: 'normal', nombre: 'Normal', orden: 2 },
    { id: 'alta', nombre: 'Alta', orden: 1 },
    { id: 'urgente', nombre: 'Urgente', orden: 0 }
];

// Estados que la redacción puede elegir a mano.
const ESTADOS_EDITORIALES = [
    'borrador',
    'pendiente_revision',
    'aprobada',
    'lista_produccion',
    'rechazada',
    'cancelado'
];

// Estados que escribe el seguimiento de producción, no el formulario.
const ESTADOS_SISTEMA = [
    'enviada',
    'en_cola',
    'procesando',
    'video_generado',
    'error_generacion',
    'publicado'
];

const ESTADOS = [
    { id: 'borrador', nombre: 'Borrador', grupo: 'editorial' },
    { id: 'pendiente_revision', nombre: 'Pendiente de revisión', grupo: 'editorial' },
    { id: 'aprobada', nombre: 'Aprobada', grupo: 'editorial' },
    { id: 'lista_produccion', nombre: 'Lista para producción', grupo: 'editorial' },
    { id: 'rechazada', nombre: 'Rechazada', grupo: 'editorial' },
    { id: 'enviada', nombre: 'Enviada al bot', grupo: 'sistema' },
    { id: 'en_cola', nombre: 'En cola', grupo: 'sistema' },
    { id: 'procesando', nombre: 'Procesando', grupo: 'sistema' },
    { id: 'video_generado', nombre: 'Video generado', grupo: 'sistema' },
    { id: 'error_generacion', nombre: 'Error de generación', grupo: 'sistema' },
    { id: 'publicado', nombre: 'Publicado', grupo: 'sistema' },
    { id: 'cancelado', nombre: 'Cancelado', grupo: 'editorial' }
];

const TIPOS_FUENTE = [
    { id: 'medio', nombre: 'Medio periodístico' },
    { id: 'sitio_oficial', nombre: 'Sitio oficial' },
    { id: 'gobierno', nombre: 'Gobierno' },
    { id: 'policia', nombre: 'Policía' },
    { id: 'institucion', nombre: 'Institución' },
    { id: 'tiktok', nombre: 'TikTok' },
    { id: 'facebook', nombre: 'Facebook' },
    { id: 'instagram', nombre: 'Instagram' },
    { id: 'youtube', nombre: 'YouTube' },
    { id: 'x', nombre: 'X' },
    { id: 'reddit', nombre: 'Reddit' },
    { id: 'otro', nombre: 'Otro' }
];

const MARCAS_FUENTE = [
    { id: 'principal', nombre: 'Fuente principal' },
    { id: 'secundaria', nombre: 'Fuente secundaria' },
    { id: 'oficial', nombre: 'Fuente oficial' },
    { id: 'pendiente', nombre: 'Pendiente de verificar' },
    { id: 'descartada', nombre: 'Descartada' }
];

const DERECHOS = [
    { id: 'autorizado', nombre: 'Autorizado', usable: true },
    { id: 'licencia', nombre: 'Licencia disponible', usable: true },
    { id: 'condicionado', nombre: 'Uso permitido bajo condiciones documentadas', usable: true },
    { id: 'pendiente', nombre: 'Pendiente de autorización', usable: false },
    { id: 'solo_referencia', nombre: 'Solo referencia', usable: false },
    { id: 'no_utilizar', nombre: 'No utilizar', usable: false }
];

const PLATAFORMAS_VIDEO = [
    { id: 'archivo', nombre: 'Archivo propio' },
    { id: 'tiktok', nombre: 'TikTok' },
    { id: 'facebook', nombre: 'Facebook' },
    { id: 'youtube', nombre: 'YouTube' },
    { id: 'instagram', nombre: 'Instagram' },
    { id: 'x', nombre: 'X' },
    { id: 'otra', nombre: 'Otra plataforma' }
];

const ASPECTOS = {
    '16:9': [16, 9],
    '9:16': [9, 16],
    '1:1': [1, 1],
    '4:5': [4, 5],
    '4:3': [4, 3]
};

const CANALES_YOUTUBE = [
    { indice: 0, archivo: 'token_0.json', nombre: 'Noticias Lat' },
    { indice: 1, archivo: 'token_1.json', nombre: 'Noticias Lat Última Hora' },
    { indice: 2, archivo: 'token_2.json', nombre: 'Noticias Lat Ahora' },
    { indice: 3, archivo: 'token_3.json', nombre: 'Noticias Lat Hoy' }
];

const MIME_POR_EXTENSION = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4'
};

const EXTENSIONES_IMAGEN = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const EXTENSIONES_VIDEO = ['mp4', 'mov', 'webm'];
const EXTENSIONES_AUDIO = ['mp3', 'wav', 'ogg', 'flac', 'm4a'];

function porId(lista, id) {
    return lista.find((item) => item.id === id) || null;
}

function catalogo() {
    return {
        paises: PAISES,
        categorias: CATEGORIAS,
        prioridades: PRIORIDADES,
        estados: ESTADOS,
        estadosEditoriales: ESTADOS_EDITORIALES,
        tiposFuente: TIPOS_FUENTE,
        marcasFuente: MARCAS_FUENTE,
        derechos: DERECHOS,
        plataformas: PLATAFORMAS_VIDEO,
        aspectos: Object.keys(ASPECTOS),
        canales: CANALES_YOUTUBE.map((canal) => ({ indice: canal.indice, nombre: canal.nombre }))
    };
}

module.exports = {
    PAISES,
    CATEGORIAS,
    PRIORIDADES,
    ESTADOS,
    ESTADOS_EDITORIALES,
    ESTADOS_SISTEMA,
    TIPOS_FUENTE,
    MARCAS_FUENTE,
    DERECHOS,
    PLATAFORMAS_VIDEO,
    ASPECTOS,
    CANALES_YOUTUBE,
    MIME_POR_EXTENSION,
    EXTENSIONES_IMAGEN,
    EXTENSIONES_VIDEO,
    EXTENSIONES_AUDIO,
    porId,
    catalogo
};
