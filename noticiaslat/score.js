const { topicsIn, citiesIn, countryName, words, clip } = require('./text');

const FACTORS = [
    ['tendenciaBusqueda', 15],
    ['crecimiento', 10],
    ['difusionRedes', 15],
    ['fuentesPeriodisticas', 20],
    ['importancia', 15],
    ['actualidad', 15],
    ['interesRegional', 5],
    ['informacionVerificable', 5]
];

function clamp(value, max) {
    return Math.max(0, Math.min(max, Math.round(value)));
}

function importanceOf(text, outlets) {
    const topics = topicsIn(text);
    let score = 0;
    if (topics.some((topic) => ['asesin', 'homicid', 'secuestro', 'evacu', 'desbord', 'explos'].includes(topic))) score += 6;
    if (topics.some((topic) => ['inund', 'lluvi', 'terremot', 'sismo', 'huracan', 'incendio', 'apagon', 'tornado'].includes(topic))) score += 5;
    if (topics.some((topic) => ['president', 'eleccion', 'congreso', 'golpe'].includes(topic))) score += 5;
    if (topics.some((topic) => ['futbol', 'mundial', 'seleccion'].includes(topic))) score += 3;
    if (outlets >= 4) score += 4;
    else if (outlets >= 2) score += 2;
    return clamp(score, 15);
}

function scoreEvent(input) {
    const mentions = input.mentions || [];
    const now = input.now instanceof Date ? input.now : new Date();
    const configured = input.configured || {};
    const articles = mentions.filter((item) => (item.kind || 'article') === 'article');
    const outlets = new Set(articles.map((item) => item.outlet).filter(Boolean));
    const trends = mentions.filter((item) => item.platform === 'trends');
    const social = mentions.filter((item) => item.platform === 'x' || item.platform === 'youtube' || item.platform === 'tiktok');
    const dates = mentions
        .map((item) => (item.publishedAt ? new Date(item.publishedAt) : null))
        .filter((date) => date && !Number.isNaN(date.getTime()))
        .sort((a, b) => a - b);
    const newest = dates[dates.length - 1] || now;
    const oldest = dates[0] || newest;
    const ageHours = (now.getTime() - newest.getTime()) / 36e5;
    const spanHours = (newest.getTime() - oldest.getTime()) / 36e5;
    const text = mentions.map((item) => `${item.title || ''} ${item.summary || ''}`).join('\n');
    const countries = new Set(mentions.map((item) => item.country).filter(Boolean));

    const tendenciaBusqueda = trends.length ? clamp(6 + trends.length * 3, 15) : 0;
    let crecimiento = 2;
    if (articles.length >= 4 && spanHours <= 12) crecimiento = 10;
    else if (articles.length >= 3 && spanHours <= 18) crecimiento = 8;
    else if (articles.length >= 2 && spanHours <= 24) crecimiento = 5;
    const reach = social.reduce((sum, item) => sum + Number(item.reach || 0), 0);
    const difusionRedes = social.length ? clamp(4 + social.length * 3 + (reach > 10000 ? 4 : 0), 15) : 0;
    const fuentesPeriodisticas = clamp(outlets.size * 4, 20);
    const importancia = importanceOf(text, outlets.size);
    let actualidad = 2;
    if (ageHours <= 6) actualidad = 15;
    else if (ageHours <= 12) actualidad = 12;
    else if (ageHours <= 24) actualidad = 9;
    else if (ageHours <= 48) actualidad = 5;
    const interesRegional = countries.size > 1 ? 5 : (countries.size === 1 ? 3 : 1);
    let informacionVerificable = 0;
    const rich = articles.filter((item) => item.url && item.outlet && item.publishedAt && words(item.summary).length >= 8);
    if (rich.length >= 1) informacionVerificable = 3;
    if (rich.length >= 2) informacionVerificable = 5;
    else if (articles.some((item) => item.url && item.outlet)) informacionVerificable = Math.max(informacionVerificable, 2);

    const breakdown = {
        tendenciaBusqueda,
        crecimiento,
        difusionRedes,
        fuentesPeriodisticas,
        importancia,
        actualidad,
        interesRegional,
        informacionVerificable
    };
    const total = FACTORS.reduce((sum, [key]) => sum + breakdown[key], 0);
    const socialReady = Boolean(configured.youtube || configured.x || configured.tiktok);
    const notes = {
        tendenciaBusqueda: trends.length
            ? `${trends.length} señal(es) de Google Trends.`
            : (configured.trends === false ? 'Google Trends no respondió en este ciclo.' : 'No hubo una tendencia de búsqueda asociada.'),
        crecimiento: `${articles.length} artículos en una ventana de ${Math.round(spanHours)} h.`,
        difusionRedes: social.length
            ? `${social.length} señal(es) en redes o video.`
            : (socialReady ? 'Las redes configuradas no mostraron este acontecimiento.' : 'X, YouTube o TikTok no están configurados. El factor queda en cero.'),
        fuentesPeriodisticas: `${outlets.size} medio(s) distinto(s).`,
        importancia: 'Peso editorial del acontecimiento. No mide si el relato es verdadero.',
        actualidad: `La mención más reciente tiene ${Math.max(0, Math.round(ageHours))} h.`,
        interesRegional: countries.size > 1 ? 'Aparece en más de un país.' : countryName([...countries][0] || ''),
        informacionVerificable: rich.length
            ? `${rich.length} fuente(s) con URL, medio, fecha y resumen.`
            : 'Faltan URL, medio, fecha o un resumen utilizable.'
    };
    let veracityNote = '';
    if ((difusionRedes >= 8 || tendenciaBusqueda >= 9) && outlets.size < 2) {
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
        ageHours
    };
}

function selectionReason(scored, cluster) {
    const parts = [`Puntuación ${scored.total}/100.`];
    if (scored.outlets.length) parts.push(`Medios: ${scored.outlets.slice(0, 6).join(', ')}.`);
    if (scored.where) parts.push(`Lugar reconocido: ${scored.where}.`);
    if (scored.veracityNote) parts.push(scored.veracityNote);
    parts.push(clip(cluster.summary || cluster.title, 220));
    return parts.join(' ');
}

function categoryOf(text) {
    const topics = topicsIn(text);
    const blob = topics.join(' ');
    if (/inund|lluvi|terremot|sismo|huracan|incendio|tornado|granizo|apagon|desliz|desbord/.test(blob)) return 'clima';
    if (/futbol|mundial|seleccion/.test(blob)) return 'deportes';
    if (/president|eleccion|congreso|golpe/.test(blob)) return 'politica';
    if (/dengue/.test(blob)) return 'salud';
    if (/secuestro|asesin|homicid|choque|accident|explos/.test(blob)) return 'sucesos';
    return 'sucesos';
}

module.exports = { FACTORS, scoreEvent, selectionReason, categoryOf, importanceOf };
