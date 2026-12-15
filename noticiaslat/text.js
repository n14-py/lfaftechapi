const { COUNTRIES } = require('./constants');

const STOP = new Set(`a al algo algunas algunos ante antes aquel aquella aquellas aquellos como con contra cual cuando de del desde donde dos el ella ellas ellos en entre era es esa esas ese eso esos esta estas este estos fue fueron ha han hasta hay la las le les lo los mas más me mi mis muy ni no nos o os para pero poco por porque que quien se sin sobre su sus te tiene ti tu un una unas unos y ya the of and to in for on at from by this that with as it or an be are was were not
de da do das dos uma umas uns para com como mais foi sao são nao não em por uma ele ela eles elas seu sua seus suas uma dos das uma`.split(/\s+/).filter(Boolean));

const CITIES = {
    asuncion: 'py',
    luque: 'py',
    lambare: 'py',
    'ciudad del este': 'py',
    encarnacion: 'py',
    'buenos aires': 'ar',
    cordoba: 'ar',
    rosario: 'ar',
    mendoza: 'ar',
    montevideo: 'uy',
    santiago: 'cl',
    valparaiso: 'cl',
    'sao paulo': 'br',
    'rio de janeiro': 'br',
    brasilia: 'br',
    'la paz': 'bo',
    'santa cruz': 'bo',
    lima: 'pe',
    arequipa: 'pe',
    bogota: 'co',
    medellin: 'co',
    cali: 'co',
    quito: 'ec',
    guayaquil: 'ec',
    caracas: 've',
    'ciudad de mexico': 'mx',
    guadalajara: 'mx',
    monterrey: 'mx',
    'ciudad de panamá': 'pa',
    'panama': 'pa',
    'san jose': 'cr',
    'san salvador': 'sv',
    guatemala: 'gt',
    tegucigalpa: 'hn',
    managua: 'ni',
    'santo domingo': 'do',
    habana: 'cu',
    'la habana': 'cu',
    madrid: 'es',
    barcelona: 'es',
    miami: 'us',
    'san juan': 'pr'
};

const CITY_KEYS = Object.keys(CITIES).sort((a, b) => b.length - a.length);

const TOPIC_STEMS = [
    'inund', 'lluvi', 'aneg', 'crecid', 'terremot', 'sismo', 'temblor', 'huracan',
    'incendio', 'apagon', 'dengue', 'explos', 'secuestro', 'asesin', 'homicid',
    'choque', 'accident', 'eleccion', 'balotaje', 'president', 'congreso', 'golpe',
    'protest', 'granizo', 'tornado', 'desliz', 'alud', 'futbol', 'mundial',
    'seleccion', 'apag', 'evacu', 'desbord', 'emergenc', 'tsunami', 'fallec',
    'operativ', 'crisis'
];

const COUNTRY_ALIASES = [
    ['paraguay', 'py'], ['argentina', 'ar'], ['uruguay', 'uy'], ['brasil', 'br'], ['brazil', 'br'],
    ['bolivia', 'bo'], ['chile', 'cl'], ['peru', 'pe'], ['perú', 'pe'], ['ecuador', 'ec'],
    ['colombia', 'co'], ['venezuela', 've'], ['mexico', 'mx'], ['méxico', 'mx'],
    ['costa rica', 'cr'], ['cuba', 'cu'], ['guatemala', 'gt'], ['honduras', 'hn'],
    ['nicaragua', 'ni'], ['panama', 'pa'], ['panamá', 'pa'], ['el salvador', 'sv'],
    ['republica dominicana', 'do'], ['república dominicana', 'do'], ['dominican republic', 'do'],
    ['estados unidos', 'us'], ['united states', 'us'], ['puerto rico', 'pr'],
    ['espana', 'es'], ['españa', 'es']
];

function fold(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ñ/g, 'n');
}

function tokens(value) {
    return fold(value)
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word));
}

function tokenSet(value) {
    return new Set(tokens(value));
}

function citiesIn(value) {
    const text = fold(value);
    const found = [];
    for (const city of CITY_KEYS) {
        if (text.includes(city)) found.push(city);
    }
    return found;
}

function topicsIn(value) {
    const words = tokens(value);
    const found = new Set();
    for (const word of words) {
        for (const stem of TOPIC_STEMS) {
            if (word.startsWith(stem)) found.add(stem);
        }
    }
    return [...found];
}

function countryFromText(value) {
    const text = fold(value);
    const cities = citiesIn(text);
    if (cities.length) return CITIES[cities[0]];
    for (const [name, id] of COUNTRY_ALIASES) {
        if (text.includes(fold(name))) return id;
    }
    return '';
}

function countryName(id) {
    const found = COUNTRIES.find((item) => item.id === id);
    return found ? found.nombre : (id ? String(id).toUpperCase() : 'Latinoamérica');
}

function dayKey(value) {
    const date = value instanceof Date ? value : new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
    return date.toISOString().slice(0, 10);
}

function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    const text = String(value).trim();
    const gdelt = text.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    const date = gdelt
        ? new Date(Date.UTC(+gdelt[1], +gdelt[2] - 1, +gdelt[3], +gdelt[4], +gdelt[5], +gdelt[6]))
        : new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
}

function clip(value, max) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    return text.slice(0, max - 1).trim() + '…';
}

function words(value) {
    return String(value || '').trim().split(/\s+/).filter(Boolean);
}

function numbersIn(value) {
    return String(value || '').match(/\d+(?:[.,]\d+)*/g) || [];
}

module.exports = {
    STOP,
    CITIES,
    fold,
    tokens,
    tokenSet,
    citiesIn,
    topicsIn,
    countryFromText,
    countryName,
    dayKey,
    parseDate,
    clip,
    words,
    numbersIn
};
