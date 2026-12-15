// Catálogo inicial. Se copia a nl2_feeds una sola vez por clave.
// El panel puede editar, apagar o reemplazar cualquier fila. Este archivo no pisa esos cambios.

function row(partial) {
    return {
        language: partial.country === 'br' ? 'pt' : 'es',
        mediaType: 'diario',
        categories: ['general'],
        priority: 2,
        method: 'rss',
        active: true,
        intervalMs: 30 * 60 * 1000,
        timeoutMs: 12000,
        system: false,
        note: '',
        ...partial
    };
}

const GDELT = 'https://api.gdeltproject.org/api/v2/doc/doc';

function gdelt(key, name, query) {
    const url = `${GDELT}?query=${encodeURIComponent(query)}&mode=ArtList&maxrecords=25&format=json&sort=DateDesc`;
    return row({
        key,
        name,
        country: '',
        url,
        mediaType: 'agregador',
        method: 'gdelt',
        priority: 3,
        timeoutMs: 28000,
        intervalMs: 20 * 60 * 1000,
        system: true,
        categories: ['general']
    });
}

function trend(geo, country, everyMs) {
    return row({
        key: `trends-${geo.toLowerCase()}`,
        name: `Google Trends ${geo}`,
        country,
        url: `https://trends.google.com/trends/trendingsearches/daily/rss?geo=${geo}`,
        mediaType: 'tendencia',
        method: 'trends',
        priority: 2,
        intervalMs: everyMs,
        system: true,
        categories: ['tendencias']
    });
}

const FEED_CATALOG = [
    gdelt('gdelt-sur', 'GDELT Cono Sur y Brasil', '(sourcecountry:Argentina OR sourcecountry:Paraguay OR sourcecountry:Uruguay OR sourcecountry:Chile OR sourcecountry:Brazil) sourcelang:spa'),
    gdelt('gdelt-norte', 'GDELT México, Andes y Venezuela', '(sourcecountry:Mexico OR sourcecountry:Colombia OR sourcecountry:Peru OR sourcecountry:Ecuador OR sourcecountry:Venezuela OR sourcecountry:Bolivia) sourcelang:spa'),
    gdelt('gdelt-centro', 'GDELT Centroamérica y Caribe', '(sourcecountry:Costa Rica OR sourcecountry:Panama OR sourcecountry:Guatemala OR sourcecountry:Honduras OR sourcecountry:El Salvador OR sourcecountry:Nicaragua OR sourcecountry:Cuba OR sourcecountry:Dominican Republic) sourcelang:spa'),

    trend('AR', 'ar', 3 * 3600 * 1000),
    trend('CL', 'cl', 3 * 3600 * 1000),
    trend('MX', 'mx', 3 * 3600 * 1000),
    trend('PE', 'pe', 3 * 3600 * 1000),
    trend('CO', 'co', 3 * 3600 * 1000),
    trend('EC', 'ec', 3 * 3600 * 1000),
    trend('VE', 've', 3 * 3600 * 1000),
    trend('US', 'us', 3 * 3600 * 1000),
    trend('ES', 'es', 3 * 3600 * 1000),
    trend('PY', 'py', 6 * 3600 * 1000),
    trend('UY', 'uy', 6 * 3600 * 1000),
    trend('BO', 'bo', 6 * 3600 * 1000),
    trend('BR', 'br', 6 * 3600 * 1000),
    trend('CR', 'cr', 6 * 3600 * 1000),
    trend('PA', 'pa', 6 * 3600 * 1000),
    trend('GT', 'gt', 6 * 3600 * 1000),
    trend('PR', 'pr', 6 * 3600 * 1000),

    row({ key: 'bbc-mundo', name: 'BBC Mundo', country: '', url: 'https://feeds.bbci.co.uk/mundo/rss.xml', mediaType: 'internacional', priority: 3 }),
    row({ key: 'infobae', name: 'Infobae', country: 'ar', url: 'https://www.infobae.com/arc/outboundfeeds/rss/', priority: 3 }),
    row({ key: 'clarin', name: 'Clarín', country: 'ar', url: 'https://www.clarin.com/rss/lo-ultimo/', priority: 3 }),
    row({ key: 'lanacion-ar', name: 'La Nación', country: 'ar', url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'tn', name: 'TN', country: 'ar', url: 'https://tn.com.ar/rss.xml', mediaType: 'television', priority: 2 }),

    row({ key: 'eldeber', name: 'El Deber', country: 'bo', url: 'https://eldeber.com.bo/rss' }),
    row({ key: 'la-razon', name: 'La Razón', country: 'bo', url: 'https://www.la-razon.com/feed/', active: false, note: 'Confirmar el RSS antes de dejarla activa. Probar desde el panel.' }),
    row({ key: 'lostiempos', name: 'Los Tiempos', country: 'bo', url: 'https://www.lostiempos.com/rss.xml' }),

    row({ key: 'g1', name: 'G1', country: 'br', url: 'https://g1.globo.com/rss/g1/', priority: 3 }),
    row({ key: 'oglobo', name: 'O Globo', country: 'br', url: 'https://oglobo.globo.com/rss.xml', active: false, note: 'El RSS de O Globo cambia seguido. Probar antes de activar.' }),
    row({ key: 'uol', name: 'UOL', country: 'br', url: 'https://rss.uol.com.br/feed/noticias.xml', priority: 2 }),
    row({ key: 'folha', name: 'Folha de S.Paulo', country: 'br', url: 'https://feeds.folha.uol.com.br/emcimadahora/rss091.xml', priority: 3 }),

    row({ key: 'biobio', name: 'BioBioChile', country: 'cl', url: 'https://www.biobiochile.cl/rss/noticias.xml', mediaType: 'radio', priority: 3 }),
    row({ key: 'emol', name: 'Emol', country: 'cl', url: 'https://www.emol.com/rss/rss.asp', priority: 3 }),
    row({ key: 'latercera', name: 'La Tercera', country: 'cl', url: 'https://www.latercera.com/arc/outboundfeeds/rss/', priority: 3, active: false, note: 'El RSS de Arc respondió 404. Pegá la URL que funcione y activala desde el panel.' }),
    row({ key: 'cooperativa', name: 'Cooperativa', country: 'cl', url: 'https://www.cooperativa.cl/noticias/site/tax/port/all/rss.xml', mediaType: 'radio', active: false, note: 'La ruta histórica del RSS de Cooperativa no es estable. Probar y corregir la URL.' }),

    row({ key: 'eltiempo', name: 'El Tiempo', country: 'co', url: 'https://www.eltiempo.com/rss/colombia.xml', priority: 3 }),
    row({ key: 'semana', name: 'Semana', country: 'co', url: 'https://www.semana.com/rss/', active: false, note: 'Semana no publica un RSS único estable. Cargar la URL que responda.' }),
    row({ key: 'elespectador', name: 'El Espectador', country: 'co', url: 'https://www.elespectador.com/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'bluradio', name: 'Blu Radio', country: 'co', url: 'https://www.bluradio.com/arc/outboundfeeds/rss/', mediaType: 'radio', active: false, note: 'Probar el RSS de Blu antes de activarlo.' }),

    row({ key: 'nacion-cr', name: 'La Nación', country: 'cr', url: 'https://www.nacion.com/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'teletica', name: 'Teletica', country: 'cr', url: 'https://www.teletica.com/rss', mediaType: 'television', active: false, note: 'Teletica suele exigir una ruta de RSS concreta. Probar desde el panel.' }),
    row({ key: 'crhoy', name: 'CRHoy', country: 'cr', url: 'https://www.crhoy.com/feed/' }),

    row({ key: 'granma', name: 'Granma', country: 'cu', url: 'http://www.granma.cu/feed', active: false, note: 'Granma responde en HTTP y a veces bloquea clientes. Probar antes de activar.' }),
    row({ key: 'cubadebate', name: 'Cubadebate', country: 'cu', url: 'http://www.cubadebate.cu/feed/' }),
    row({ key: '14ymedio', name: '14ymedio', country: 'cu', url: 'https://www.14ymedio.com/rss', active: false, note: 'Confirmar que 14ymedio entregue RSS y no una página de acceso.' }),

    row({ key: 'listin', name: 'Listín Diario', country: 'do', url: 'https://listindiario.com/rss/portada.xml', active: false, note: 'Confirmar la ruta RSS de Listín Diario.' }),
    row({ key: 'diariolibre', name: 'Diario Libre', country: 'do', url: 'https://www.diariolibre.com/rss/portada.xml', active: false, note: 'Confirmar la ruta RSS de Diario Libre.' }),
    row({ key: 'noticiassin', name: 'Noticias SIN', country: 'do', url: 'https://noticiassin.com/feed/' }),

    row({ key: 'eluniverso', name: 'El Universo', country: 'ec', url: 'https://www.eluniverso.com/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'primicias', name: 'Primicias', country: 'ec', url: 'https://www.primicias.ec/feed/', priority: 2 }),
    row({ key: 'ecuavisa', name: 'Ecuavisa', country: 'ec', url: 'https://www.ecuavisa.com/rss', mediaType: 'television', active: false, note: 'Ecuavisa no siempre expone RSS. Probar o dejarla inactiva.' }),

    row({ key: 'laprensagrafica', name: 'La Prensa Gráfica', country: 'sv', url: 'https://www.laprensagrafica.com/rss/' }),
    row({ key: 'elsalvador', name: 'ElSalvador.com', country: 'sv', url: 'https://www.elsalvador.com/rss/', active: false, note: 'Confirmar el RSS de ElSalvador.com.' }),
    row({ key: 'elmundo-sv', name: 'Diario El Mundo', country: 'sv', url: 'https://diario.elmundo.sv/feed/', active: false, note: 'Confirmar el RSS de Diario El Mundo.' }),

    row({ key: 'prensalibre', name: 'Prensa Libre', country: 'gt', url: 'https://www.prensalibre.com/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'soy502', name: 'Soy502', country: 'gt', url: 'https://www.soy502.com/rss', active: false, note: 'Soy502 cambia la ruta. Probar antes de activar.' }),
    row({ key: 'publinews', name: 'Publinews', country: 'gt', url: 'https://www.publinews.gt/feed/', active: false, note: 'Confirmar el feed de Publinews.' }),

    row({ key: 'laprensa-hn', name: 'La Prensa', country: 'hn', url: 'https://www.laprensa.hn/rss', active: false, note: 'Confirmar el RSS de La Prensa de Honduras.' }),
    row({ key: 'elheraldo', name: 'El Heraldo', country: 'hn', url: 'https://www.elheraldo.hn/rss', active: false, note: 'Confirmar el RSS de El Heraldo.' }),
    row({ key: 'proceso-hn', name: 'Proceso Digital', country: 'hn', url: 'https://proceso.hn/feed/' }),

    row({ key: 'eluniversal', name: 'El Universal', country: 'mx', url: 'https://www.eluniversal.com.mx/rss.xml', priority: 3 }),
    row({ key: 'milenio', name: 'Milenio', country: 'mx', url: 'https://www.milenio.com/rss', priority: 3 }),
    row({ key: 'reforma', name: 'Reforma', country: 'mx', url: '', method: 'unavailable', active: false, note: 'Reforma no ofrece un RSS público utilizable. No se consulta hasta cargar un método válido.' }),
    row({ key: 'excelsior', name: 'Excélsior', country: 'mx', url: 'https://www.excelsior.com.mx/rss.xml', priority: 2 }),

    row({ key: 'laprensa-ni', name: 'La Prensa', country: 'ni', url: 'https://www.laprensani.com/feed/' }),
    row({ key: 'confidencial', name: 'Confidencial', country: 'ni', url: 'https://confidencial.digital/feed/', priority: 2 }),
    row({ key: '100noticias', name: '100% Noticias', country: 'ni', url: 'https://100noticias.com.ni/feed/', mediaType: 'television', active: false, note: 'Confirmar el feed de 100% Noticias.' }),

    row({ key: 'prensa-pa', name: 'La Prensa', country: 'pa', url: 'https://www.prensa.com/arc/outboundfeeds/rss/', priority: 3 }),
    row({ key: 'tvn', name: 'TVN', country: 'pa', url: 'https://www.tvn-2.com/rss', mediaType: 'television', active: false, note: 'TVN Noticias no publica un RSS estable conocido. Probar la URL.' }),
    row({ key: 'laestrella', name: 'La Estrella de Panamá', country: 'pa', url: 'https://www.laestrella.com.pa/arc/outboundfeeds/rss/', priority: 2 }),

    row({ key: 'abc', name: 'ABC Color', country: 'py', url: 'https://www.abc.com.py/rss/', priority: 3 }),
    row({ key: 'ultimahora', name: 'Última Hora', country: 'py', url: 'https://www.ultimahora.com/rss.xml', priority: 3 }),
    row({ key: 'telefuturo', name: 'Telefuturo', country: 'py', url: '', method: 'unavailable', mediaType: 'television', active: false, note: 'Telefuturo no tiene un RSS público confirmado. No se consulta hasta definir el método.' }),
    row({ key: 'npy', name: 'NPY', country: 'py', url: '', method: 'unavailable', mediaType: 'television', active: false, note: 'NPY no tiene un RSS público confirmado.' }),
    row({ key: 'ip-paraguay', name: 'IP Paraguay', country: 'py', url: 'https://www.ip.gov.py/ip/feed/', mediaType: 'agencia', active: false, note: 'Confirmar el feed de Información Pública.' }),

    row({ key: 'elcomercio', name: 'El Comercio', country: 'pe', url: 'https://elcomercio.pe/arc/outboundfeeds/rss/?outputType=xml', priority: 3 }),
    row({ key: 'rpp', name: 'RPP', country: 'pe', url: 'https://rpp.pe/rss', mediaType: 'radio', active: false, note: 'RPP cambia la ruta del RSS. Probar antes de activar.' }),
    row({ key: 'larepublica', name: 'La República', country: 'pe', url: 'https://larepublica.pe/rss', priority: 2 }),
    row({ key: 'latina', name: 'Latina', country: 'pe', url: '', method: 'unavailable', mediaType: 'television', active: false, note: 'Latina no tiene un RSS público confirmado.' }),

    row({ key: 'elpais-uy', name: 'El País', country: 'uy', url: 'https://www.elpais.com.uy/rss/elpais.xml', priority: 3 }),
    row({ key: 'montevideo', name: 'Montevideo Portal', country: 'uy', url: 'https://www.montevideo.com.uy/anxml.aspx?58', mediaType: 'digital', active: false, note: 'Montevideo Portal usa un XML propio. Probar la URL.' }),
    row({ key: 'elobservador', name: 'El Observador', country: 'uy', url: 'https://www.elobservador.com.uy/rss/home.xml', priority: 3 }),
    row({ key: 'subrayado', name: 'Subrayado', country: 'uy', url: 'https://www.subrayado.com.uy/rss/pages/uy.xml', mediaType: 'television', active: false, note: 'Confirmar el RSS de Subrayado.' }),

    row({ key: 'elnacional', name: 'El Nacional', country: 've', url: 'https://www.elnacional.com/feed/', priority: 2 }),
    row({ key: 'efectococuyo', name: 'Efecto Cocuyo', country: 've', url: 'https://efectococuyo.com/feed/', priority: 3 }),
    row({ key: 'talcual', name: 'TalCual', country: 've', url: 'https://talcualdigital.com/feed/', priority: 2 }),
    row({ key: 'runrun', name: 'Runrun.es', country: 've', url: 'https://runrun.es/feed/', priority: 2 }),

    row({ key: 'univision', name: 'Univision', country: 'us', url: 'https://www.univision.com/rss/noticias', mediaType: 'television', active: false, note: 'Univision suele entregar la portada por otra ruta. Probar y guardar la que responda.' }),
    row({ key: 'telemundo', name: 'Telemundo', country: 'us', url: 'https://www.telemundo.com/rss', mediaType: 'television', active: false, note: 'Telemundo no publica un RSS único estable. No se consulta hasta confirmar la URL.' }),
    row({ key: 'cnn-es', name: 'CNN en Español', country: 'us', url: 'https://cnnespanol.cnn.com/feed/', mediaType: 'television', priority: 3, active: false, note: 'El feed bloquea o no responde al cliente del radar. Probar otra URL antes de activarla.' }),

    row({ key: 'elpais-es', name: 'El País', country: 'es', url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada', mediaType: 'diario', priority: 3 }),
    row({ key: 'rtve', name: 'RTVE', country: 'es', url: 'https://www.rtve.es/rss/temas_noticias.xml', mediaType: 'television', priority: 2 }),
    row({ key: 'efe', name: 'EFE', country: 'es', url: 'https://efe.com/feed/', mediaType: 'agencia', active: false, note: 'EFE limita el acceso automático. Probar. Si responde 401 o 403, dejarla inactiva.' }),
    row({ key: 'elmundo-es', name: 'El Mundo', country: 'es', url: 'https://e00-elmundo.uecdn.es/elmundo/rss/portada.xml', priority: 2 }),

    row({ key: 'elnuevodia', name: 'El Nuevo Día', country: 'pr', url: 'https://www.elnuevodia.com/arc/outboundfeeds/rss/', priority: 3 }),
    row({ key: 'primerahora', name: 'Primera Hora', country: 'pr', url: 'https://www.primerahora.com/arc/outboundfeeds/rss/', priority: 2 }),
    row({ key: 'wapa', name: 'WAPA', country: 'pr', url: '', method: 'unavailable', mediaType: 'television', active: false, note: 'WAPA no tiene un RSS público confirmado.' })
];

module.exports = { FEED_CATALOG };
