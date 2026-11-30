const axios = require('axios');
const cheerio = require('cheerio');
const { assertSafeUrl } = require('../ssrf');
const { cleanLine } = require('../domain');

function absolute(value, base) {
    if (!value) return '';
    try {
        const url = new URL(value, base);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
        return url.toString();
    } catch (error) {
        return '';
    }
}

function readHtml(html, pageUrl) {
    const $ = cheerio.load(html || '');
    const meta = (selector) => cleanLine($(selector).attr('content'), 2000);
    const titulo = cleanLine(meta('meta[property="og:title"]') || $('title').first().text(), 300);
    const descripcion = cleanLine(
        meta('meta[property="og:description"]') || meta('meta[name="description"]') || meta('meta[name="twitter:description"]'),
        2000
    );
    const imagen = absolute(
        meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]'),
        pageUrl
    );
    const sitio = cleanLine(meta('meta[property="og:site_name"]'), 180);
    const fecha = cleanLine(
        meta('meta[property="article:published_time"]') || meta('meta[name="date"]') || meta('meta[itemprop="datePublished"]'),
        80
    );
    const autor = cleanLine(meta('meta[name="author"]') || meta('meta[property="article:author"]'), 180);
    return { titulo, descripcion, imagen, sitio, fechaPublicacion: fecha, autor };
}

async function fetchMetadata(rawUrl) {
    const url = await assertSafeUrl(rawUrl);
    try {
        const response = await axios.get(url.toString(), {
            timeout: 8000,
            maxRedirects: 0,
            maxContentLength: 1500000,
            responseType: 'text',
            headers: {
                'User-Agent': 'NoticiasLATWorking/1.0 (metadata; +https://noticias.lat)',
                Accept: 'text/html,application/xhtml+xml'
            },
            validateStatus: (status) => status >= 200 && status < 300
        });
        const contentType = String(response.headers['content-type'] || '');
        if (contentType && !contentType.includes('html') && !contentType.includes('text')) {
            return { obtenido: false, motivo: 'La URL no devolvió una página HTML. Completá los campos a mano.', url: url.toString() };
        }
        const datos = readHtml(String(response.data || '').slice(0, 1500000), url.toString());
        if (!datos.titulo && !datos.descripcion && !datos.sitio) {
            return { obtenido: false, motivo: 'La página no publicó título ni descripción. Completá los campos a mano.', url: url.toString() };
        }
        return { obtenido: true, url: url.toString(), ...datos };
    } catch (error) {
        const status = error.response && error.response.status;
        if (status && status >= 300 && status < 400) {
            return { obtenido: false, motivo: 'El sitio redirige y no se siguió la redirección. Completá los campos a mano.', url: url.toString() };
        }
        return { obtenido: false, motivo: 'No se pudo leer la página. Completá los campos a mano.', url: url.toString() };
    }
}

module.exports = { fetchMetadata, readHtml };
