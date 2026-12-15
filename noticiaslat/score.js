const { topicsIn, citiesIn, countryName, words, fold, clip } = require('./text');

const FACTORS = [
    ['tendenciaBusqueda', 12],
    ['crecimiento', 10],
    ['difusionRedes', 10],
    ['fuentesPeriodisticas', 16],
    ['importancia', 20],
    ['actualidad', 12],
    ['impactoSocial', 8],
    ['interesInternacional', 6],
    ['informacionVerificable', 6]
];

const EXTRAORDINARY = ['terremot', 'sismo', 'evacu', 'emergenc', 'explos', 'asesin', 'homicid', 'fallec', 'tsunami', 'huracan', 'desbord'];
const HIGH = ['inund', 'lluvi', 'incendi', 'accident', 'choque', 'apagon', 'secuestro', 'protest', 'golpe', 'eleccion', 'crisis', 'operativ'];

function clamp(value, max) {
    return Math.max(0, Math.min(max, Math.round(value)));
}

function outletKey(item) {
    const named = fold(item && item.outlet || '').replace(/[^a-z0-9]+/g, '').replace(/(com|net|org)$/, '');
    let host = '';
    try {
        host = new URL(item.url).hostname.replace(/^www\./, '').split('.')[0];
    } catch (error) {
        host = '';
    }
    const hostKey = fold(host).replace(/[^a-z0-9]+/g, '');
    if (named && hostKey && (named.includes(hostKey) || hostKey.includes(named))) return named.length <= hostKey.length ? named : hostKey;
    return named || hostKey;
}

function distinctOutlets(articles) {
    const keys = new Set();
    articles.forEach((item) => {
        const key = outletKey(item);
        if (key) keys.add(key);
    });
    return keys;
}

function outletPoints(count) {
    if (count <= 0) return 0;
    if (count === 1) return 4;
    if (count === 2) return 8;
    if (count === 3) return 11;
    if (count === 4) return 13;
    return 16;
}

function importanceOf(text) {
    const topics = topicsIn(text);
    const extraordinary = topics.some((topic) => EXTRAORDINARY.includes(topic));
    const high = topics.some((topic) => HIGH.includes(topic));
    const politics = topics.some((topic) => ['president', 'congreso'].includes(topic));
    const sports = topics.some((topic) => ['futbol', 'mundial', 'seleccion'].includes(topic));
    let tier = 'baja';
    let score = 0;
    let impacto = 0;
    if (extraordinary) {
        tier = 'extraordinaria';
        score = 18;
        impacto = 8;
    } else if (high) {
        tier = 'alta';
        score = 12;
        impacto = 5;
    } else if (politics) {
        tier = 'media';
        score = 8;
        impacto = 3;
    } else if (sports) {
        tier = 'media';
        score = 6;
        impacto = 1;
    }
    return { score: clamp(score, 20), impacto: clamp(impacto, 8), tier };
}

function classify(total, limits) {
    const autoMin = limits.autoMin;
    const reviewMin = limits.reviewMin;
    const veryHigh = limits.veryHighMin;
    if (total >= autoMin && total >= veryHigh) return { band: 'auto', priority: 'muy_alta' };
    if (total >= autoMin) return { band: 'auto', priority: 'alta' };
    if (total >= reviewMin) return { band: 'evaluacion', priority: 'evaluacion' };
    return { band: 'bajo', priority: 'no_seleccionar' };
}

function scoreEvent(input) {
    const mentions = input.mentions || [];
    const now = input.now instanceof Date ? input.now : new Date();
    const configured = input.configured || {};
    const limits = {
        autoMin: Number.isFinite(input.autoMin) ? input.autoMin : 70,
        reviewMin: Number.isFinite(input.reviewMin) ? input.reviewMin : 55,
        veryHighMin: Number.isFinite(input.veryHighMin) ? input.veryHighMin : 85
    };
    const articles = mentions.filter((item) => (item.kind || 'article') === 'article');
    const outlets = distinctOutlets(articles);
    const trends = mentions.filter((item) => item.platform === 'trends');
    const social = mentions.filter((item) => item.platform === 'x' || item.platform === 'youtube' || item.platform === 'tiktok');
    const dates = mentions
        .map((item) => (item.publishedAt ? new Date(item.publishedAt) : null))
        .filter((date) => date && !Number.isNaN(date.getTime()))
        .sort((a, b) => a - b);
    const newest = dates[dates.length - 1] || now;
    const oldest = dates[0] || newest;
    const ageHours = Math.max(0, (now.getTime() - newest.getTime()) / 36e5);
    const spanHours = Math.max(0, (newest.getTime() - oldest.getTime()) / 36e5);
    const text = mentions.map((item) => `${item.title || ''} ${item.summary || ''}`).join('\n');
    const countries = new Set(mentions.map((item) => item.country).filter(Boolean));
    const weight = importanceOf(text);

    const tendenciaBusqueda = trends.length ? clamp(4 + trends.length * 3, 12) : 0;
    let crecimiento = outlets.size ? 2 : 0;
    if (outlets.size >= 4 && spanHours <= 18) crecimiento = 10;
    else if (outlets.size >= 3 && spanHours <= 24) crecimiento = 8;
    else if (outlets.size >= 2 && spanHours <= 36) crecimiento = 5;
    const reach = social.reduce((sum, item) => sum + Number(item.reach || 0), 0);
    const difusionRedes = social.length ? clamp(3 + social.length * 2 + (reach > 10000 ? 3 : 0), 10) : 0;
    const fuentesPeriodisticas = outletPoints(outlets.size);
    let actualidad = 1;
    if (ageHours <= 6) actualidad = 12;
    else if (ageHours <= 12) actualidad = 9;
    else if (ageHours <= 24) actualidad = 6;
    else if (ageHours <= 48) actualidad = 3;
    const interesInternacional = countries.size > 1 ? 6 : (countries.size === 1 ? 3 : 1);
    let informacionVerificable = 0;
    const rich = articles.filter((item) => item.url && outletKey(item) && item.publishedAt && words(item.summary).length >= 8);
    if (rich.length >= 2) informacionVerificable = 6;
    else if (rich.length === 1) informacionVerificable = 4;
    else if (articles.some((item) => item.url && outletKey(item))) informacionVerificable = 2;

    const raw = tendenciaBusqueda + crecimiento + difusionRedes + fuentesPeriodisticas
        + weight.score + actualidad + weight.impacto + interesInternacional + informacionVerificable;
    let total = raw;
    const socialHeavy = (difusionRedes >= 6 || tendenciaBusqueda >= 6) && weight.tier === 'baja' && outlets.size < 2;
    if (socialHeavy) total = Math.min(total, limits.autoMin - 1);
    const verifiable = informacionVerificable >= 2;
    if (verifiable && ageHours <= 36) {
        if (weight.tier === 'extraordinaria' && outlets.size >= 2) total = Math.max(total, Math.min(100, limits.autoMin + 8));
        else if (weight.tier === 'alta' && outlets.size >= 2) total = Math.max(total, limits.autoMin);
        else if (weight.tier === 'extraordinaria' && outlets.size >= 4) total = Math.max(total, limits.autoMin);
        else if (outlets.size >= 4 && ageHours <= 24) total = Math.max(total, limits.autoMin);
        else if (weight.tier === 'extraordinaria' && outlets.size >= 1) {
            total = Math.max(total, Math.min(limits.autoMin - 1, Math.max(limits.reviewMin, 58)));
        }
    }
    total = clamp(total, 100);
    const classified = classify(total, limits);
    const ajusteSeleccion = total - raw;

    const breakdown = {
        tendenciaBusqueda,
        crecimiento,
        difusionRedes,
        fuentesPeriodisticas,
        importancia: weight.score,
        actualidad,
        impactoSocial: weight.impacto,
        interesInternacional,
        informacionVerificable,
        ajusteSeleccion
    };
    const socialReady = Boolean(configured.youtube || configured.x || configured.tiktok);
    const notes = {
        tendenciaBusqueda: trends.length
            ? `${trends.length} señal(es) de Google Trends.`
            : (configured.trends === false ? 'Google Trends no respondió en este ciclo.' : 'No hubo una tendencia de búsqueda asociada.'),
        crecimiento: `${outlets.size} medio(s) en una ventana de ${Math.round(spanHours)} h. Las repeticiones del mismo medio no suman.`,
        difusionRedes: social.length
            ? `${social.length} señal(es) en redes o video.`
            : (socialReady ? 'Las redes configuradas no mostraron este acontecimiento.' : 'X, YouTube o TikTok no están configurados. El factor queda en cero.'),
        fuentesPeriodisticas: `${outlets.size} medio(s) distinto(s).`,
        importancia: weight.tier === 'extraordinaria'
            ? 'Hecho de importancia extraordinaria. No depende de que sea viral.'
            : 'Peso editorial del acontecimiento. No mide si el relato es verdadero.',
        actualidad: `La mención más reciente tiene ${Math.round(ageHours)} h.`,
        impactoSocial: weight.impacto
            ? 'El acontecimiento tiene impacto público más allá de la repetición en portales.'
            : 'No se reconoció un impacto social marcado.',
        interesInternacional: countries.size > 1 ? 'Aparece en más de un país.' : countryName([...countries][0] || ''),
        informacionVerificable: rich.length
            ? `${rich.length} fuente(s) con URL, medio, fecha y resumen.`
            : 'Faltan URL, medio, fecha o un resumen utilizable.',
        ajusteSeleccion: ajusteSeleccion > 0
            ? 'Prioridad editorial por importancia o por cobertura de varios medios, sin exigir viralidad.'
            : (ajusteSeleccion < 0
                ? 'Se recortó el puntaje: la viralidad sin medios no alcanza para seleccionar.'
                : 'Sin ajuste de umbral.')
    };
    let veracityNote = '';
    if ((difusionRedes >= 6 || tendenciaBusqueda >= 8) && outlets.size < 2) {
        veracityNote = 'Hay interés alto y pocas fuentes periodísticas. La popularidad no confirma el hecho.';
    }
    const where = citiesIn(text)[0] || '';
    return {
        total,
        breakdown,
        notes,
        veracityNote,
        outlets: [...outlets],
        where,
        ageHours,
        tier: weight.tier,
        band: classified.band,
        priority: classified.priority
    };
}

function selectionReason(scored, cluster) {
    const parts = [`Puntuación ${scored.total}/100 (${scored.priority || scored.band}).`];
    if (scored.outlets.length) parts.push(`Medios: ${scored.outlets.slice(0, 6).join(', ')}.`);
    if (scored.where) parts.push(`Lugar reconocido: ${scored.where}.`);
    if (scored.veracityNote) parts.push(scored.veracityNote);
    if (scored.band === 'evaluacion') parts.push('Queda para evaluación editorial. No entra solo a Grok.');
    if (scored.band === 'bajo') parts.push('No alcanza el umbral de selección automática.');
    parts.push(clip(cluster.summary || cluster.title, 220));
    return parts.join(' ');
}

function categoryOf(text) {
    const topics = topicsIn(text);
    const blob = topics.join(' ');
    if (/inund|lluvi|terremot|sismo|huracan|incendio|tornado|granizo|apagon|desliz|desbord|tsunami|alerta/.test(blob)) return 'clima';
    if (/futbol|mundial|seleccion/.test(blob)) return 'deportes';
    if (/president|eleccion|congreso|golpe|crisis/.test(blob)) return 'politica';
    if (/dengue/.test(blob)) return 'salud';
    if (/secuestro|asesin|homicid|choque|accident|explos|operativ|fallec/.test(blob)) return 'sucesos';
    return 'sucesos';
}

module.exports = {
    FACTORS,
    scoreEvent,
    selectionReason,
    categoryOf,
    importanceOf,
    classify,
    outletKey,
    distinctOutlets
};
