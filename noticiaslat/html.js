const cheerio = require('cheerio');

const JUNK = [
    'script', 'style', 'noscript', 'iframe', 'svg', 'form', 'nav', 'footer', 'header', 'aside',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '.ads', '.ad', '.advert', '.menu', '.sidebar', '.related', '.newsletter', '.share', '.social',
    '.tags', '.comments', '.comment', '.cookie', '.breadcrumb', '.outbrain', '.taboola',
    '[class*="advert"]', '[id*="advert"]', '[class*="related"]', '[class*="recommend"]',
    '[class*="newsletter"]', '[class*="cookie"]', '[class*="share"]', '[class*="sidebar"]',
    '[class*="menu"]', '[id*="menu"]', '[class*="recom"]'
].join(', ');

function clean(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
}

function boilerplate(text) {
    const value = text.toLowerCase();
    return /suscrib|newsletter|cookies|leer también|leé también|lee también|te puede interesar|más noticias|mas noticias|compartí esta|compartir esta|síguenos|siguenos|todos los derechos|aviso legal|publicidad|recomendad|registrate|regístrate|descargá la app|descarga la app/.test(value);
}

function absolutize(value, pageUrl) {
    const raw = clean(value);
    if (!raw) return '';
    try {
        return new URL(raw, pageUrl).href;
    } catch (error) {
        return '';
    }
}

function extractArticle(html, pageUrl) {
    const $ = cheerio.load(String(html || ''));
    const limitations = [];
    $(JUNK).remove();
    const title = clean(
        $('meta[property="og:title"]').attr('content')
        || $('meta[name="twitter:title"]').attr('content')
        || $('h1').first().text()
        || $('title').text()
    );
    const image = absolutize(
        $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content') || '',
        pageUrl
    );
    const publishedAt = clean(
        $('meta[property="article:published_time"]').attr('content')
        || $('meta[name="pubdate"]').attr('content')
        || $('time').attr('datetime')
        || ''
    );
    const outlet = clean($('meta[property="og:site_name"]').attr('content') || '');
    let root = $('article').first();
    if (!root.length) root = $('[itemprop="articleBody"]').first();
    if (!root.length) root = $('.article-body, .entry-content, .nota-body, .post-content, .story-body, .cuerpo').first();
    if (!root.length) root = $('body');
    const paragraphs = [];
    const seen = new Set();
    root.find('p, h2').each((_, el) => {
        const text = clean($(el).text());
        if (text.length < 40) return;
        if (boilerplate(text)) return;
        const key = text.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        paragraphs.push(text);
    });
    const content = paragraphs.join('\n\n');
    if (content.length < 400) {
        limitations.push({
            code: 'CUERPO_INCOMPLETO',
            detail: `El cuerpo accesible tiene ${content.length} caracteres. No se completó con texto inventado.`
        });
    }
    if (!image) {
        limitations.push({ code: 'SIN_IMAGEN', detail: 'La página no expuso una imagen principal.' });
    }
    if (!content) {
        limitations.push({ code: 'SIN_CUERPO', detail: 'No se pudo separar el cuerpo de la noticia.' });
    }
    return { title, content, image, publishedAt: publishedAt || null, outlet, limitations };
}

module.exports = { extractArticle, boilerplate };
