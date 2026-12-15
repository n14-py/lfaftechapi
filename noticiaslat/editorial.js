const { words, numbersIn, fold } = require('./text');
const { countryName } = require('./text');

function buildPrompt(event, assets) {
    const article = event.article || {};
    const materials = (assets || []).map((asset, index) => [
        `${index + 1}. ${asset.type === 'video' ? 'Video' : 'Foto'}: ${asset.filename || 'solo enlace'}`,
        `Descripción: ${asset.description}`,
        `Lugar declarado: ${asset.location || 'no indicado'}. Lugar verificado: ${asset.locationVerified ? 'sí' : 'no'}.`,
        `Ilustrativa: ${asset.illustrative ? 'sí' : 'no'}. Archivo: ${asset.archive ? 'sí' : 'no'}.`,
        `Procedencia: ${asset.sourceName || 'sin medio'} ${asset.sourceUrl || ''}`,
        `Derechos: ${asset.rightsStatus || 'pending_verification'}.`
    ].join('\n')).join('\n\n');
    return `Sos el editor de Noticias.lat, un medio informativo latinoamericano. Vas a escribir una noticia nueva a partir del material que te paso. No sos un asistente que resume: sos el periodista que firma la nota.

TÍTULO ORIGINAL:
${article.title || event.title}

PAÍS: ${countryName(event.country)}
CATEGORÍA INTERNA: ${event.category || 'sucesos'}
FECHA: ${article.publishedAt || event.publishedAt || 'no confirmada'}
MEDIO DE LA FUENTE PRINCIPAL: ${article.outlet || 'no indicado'}

ARTÍCULO ORIGINAL, ya limpio. Es la única base fáctica junto con las descripciones de los materiales:
${article.content || event.summary || ''}

FUENTES:
${(event.sourceLines || []).join('\n') || 'Sin listado adicional.'}

MATERIAL AUDIOVISUAL, con la descripción de cada archivo:
${materials || 'No hay materiales descritos.'}

QUÉ TENÉS QUE ENTREGAR
Un JSON único, sin markdown, con esta forma:
{
  "titulo": "titular nuevo",
  "cuerpo": "nota completa",
  "narracion": "el mismo relato, listo para ser leído en voz alta durante unos tres minutos"
}

CÓMO SE ESCRIBE
- Título nuevo, distinto del original, concreto, sin signos de exclamación y sin mayúsculas sostenidas.
- La nota tiene entrada, desarrollo y cierre. Suena a un periodista de la región, no a un resumen automático.
- Entre 420 y 560 palabras. No repitas el mismo dato con otras palabras.
- No uses estas fórmulas: "en conclusión", "cabe destacar", "es importante mencionar", "en el día de hoy", "sin lugar a dudas", "como modelo de lenguaje".
- No inventes cifras, nombres, horas ni causas. Si un dato no está en el artículo ni en las descripciones, no existe para esta nota.
- Si una foto o un video es ilustrativo o de archivo, decilo con esas palabras. No lo presentes como la grabación del momento.
- No digas que un video muestra el instante exacto del hecho salvo que ese material tenga el lugar verificado y no sea ilustrativo ni de archivo.
- Podés referirte a lo que se ve, con la descripción que ya viene: "En las imágenes se observa..." o "El registro muestra...".
- No agregues una lista de fuentes, de fotos ni de videos al final. Eso lo guarda el sistema aparte.
- No uses asteriscos ni encabezados markdown.`;
}

function parseEditorial(raw) {
    const clean = String(raw || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start === -1 || end === -1) {
        throw Object.assign(new Error('La redacción no devolvió JSON.'), { status: 422, code: 'REDACCION' });
    }
    let data;
    try {
        data = JSON.parse(clean.slice(start, end + 1));
    } catch (error) {
        throw Object.assign(new Error('La redacción devolvió un JSON ilegible.'), { status: 422, code: 'REDACCION' });
    }
    return {
        titulo: String(data.titulo || data.title || '').replace(/\s+/g, ' ').trim(),
        cuerpo: String(data.cuerpo || data.body || '').trim(),
        narracion: String(data.narracion || data.narration || data.cuerpo || data.body || '').trim()
    };
}

const FORBIDDEN = [
    /en conclusi[oó]n/i,
    /cabe destacar/i,
    /es importante mencionar/i,
    /en el d[ií]a de hoy/i,
    /sin lugar a dudas/i,
    /como modelo de lenguaje/i,
    /como inteligencia artificial/i
];

function validateEditorial(data, context) {
    const errors = [];
    const title = data.titulo || '';
    const body = data.cuerpo || '';
    const narration = data.narracion || '';
    const count = words(body).length;
    if (title.length < 15 || title.length > 140) errors.push('El título nuevo no tiene un largo usable.');
    if (fold(title) === fold(context.originalTitle || '')) errors.push('El título repite el de la fuente. Tiene que ser otro.');
    if (count < 280 || count > 760) errors.push(`La nota tiene ${count} palabras. El rango de esta etapa es 280 a 760, con objetivo de tres minutos.`);
    if (words(narration).length < 200) errors.push('La narración para voz está incompleta.');
    for (const pattern of FORBIDDEN) {
        if (pattern.test(body) || pattern.test(title)) errors.push('La nota usa una fórmula que Noticias.lat no publica.');
    }
    const corpus = `${context.corpus || ''}\n${context.originalTitle || ''}`;
    const unknown = numbersIn(`${title}\n${body}`).filter((value) => !numbersIn(corpus).includes(value));
    if (unknown.length) errors.push(`Aparecen cifras que no están en el material: ${unknown.slice(0, 6).join(', ')}.`);
    const illustrative = (context.assets || []).some((asset) => asset.illustrative || asset.archive);
    if (illustrative && !/ilustrativ|de archivo|archivo de/i.test(body)) {
        errors.push('Hay material ilustrativo o de archivo y la nota no lo identifica.');
    }
    const exact = /momento exacto|instante exacto|justo cuando ocurri[oó]|en el preciso instante/i.test(body);
    const verified = (context.assets || []).some((asset) => asset.locationVerified && !asset.illustrative && !asset.archive);
    if (exact && !verified) errors.push('La nota afirma un instante exacto sin un material que lo respalde.');
    return { ok: errors.length === 0, errors };
}

let completar = null;

function setCompletarForTests(fn) {
    completar = fn;
}

async function completarPrompt(prompt) {
    if (completar) return completar(prompt);
    const gemini = require('../utils/geminiClient');
    return gemini.completarConReintentos(prompt);
}

async function redact(event, assets) {
    const prompt = buildPrompt(event, assets);
    let lastErrors = ['La redacción no respondió.'];
    for (let attempt = 0; attempt < 2; attempt += 1) {
        let raw;
        try {
            raw = await completarPrompt(attempt === 0 ? prompt : `${prompt}\n\nLa respuesta anterior no pasó la validación: ${lastErrors.join(' ')} Corregí solo eso y devolvé el JSON.`);
        } catch (error) {
            lastErrors = [error.message || 'La redacción no respondió.'];
            continue;
        }
        let data;
        try {
            data = parseEditorial(raw);
        } catch (error) {
            lastErrors = [error.message];
            continue;
        }
        const corpus = [
            event.article && event.article.content,
            event.article && event.article.title,
            event.summary,
            ...(assets || []).map((asset) => asset.description)
        ].filter(Boolean).join('\n');
        const verdict = validateEditorial(data, {
            originalTitle: (event.article && event.article.title) || event.title,
            corpus,
            assets
        });
        if (verdict.ok) return { ...data, attempts: attempt + 1 };
        lastErrors = verdict.errors;
    }
    const error = new Error(lastErrors.join(' '));
    error.status = 422;
    error.code = 'REDACCION';
    error.details = lastErrors;
    throw error;
}

module.exports = {
    buildPrompt,
    parseEditorial,
    validateEditorial,
    redact,
    setCompletarForTests
};
