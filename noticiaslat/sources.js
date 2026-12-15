const { parseDate, countryFromText, clip } = require('./text');
const { getText } = require('./http');

const FEEDS = [
    { url: 'https://feeds.bbci.co.uk/mundo/rss.xml', outlet: 'BBC Mundo', country: '' },
    { url: 'https://www.infobae.com/arc/outboundfeeds/rss/', outlet: 'Infobae', country: 'ar' },
    { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml', outlet: 'La Nación', country: 'ar' },
    { url: 'https://www.clarin.com/rss/lo-ultimo/', outlet: 'Clarín', country: 'ar' },
    { url: 'https://www.abc.com.py/rss/', outlet: 'ABC Color', country: 'py' },
    { url: 'https://www.ultimahora.com/rss.xml', outlet: 'Última Hora', country: 'py' },
    { url: 'https://elpais.com/rss/america.xml', outlet: 'El País América', country: '' },
    { url: 'https://cnnespanol.cnn.com/feed/', outlet: 'CNN en Español', country: '' },
    { url: 'https://www.eltiempo.com/rss/mundo_latinoamerica.xml', outlet: 'El Tiempo', country: 'co' },
    { url: 'https://www.latercera.com/arc/outboundfeeds/rss/', outlet: 'La Tercera', country: 'cl' },
    { url: 'https://www.elobservador.com.uy/rss/home.xml', outlet: 'El Observador', country: 'uy' },
    { url: 'https://www.emol.com/rss/rss.asp', outlet: 'Emol', country: 'cl' }
];

const TREND_GEOS = ['AR', 'BO', 'BR', 'CL', 'CO', 'EC', 'MX', 'PE', 'PY', 'UY', 'VE'];

const GDELT_QUERIES = [
    '(sourcecountry:Argentina OR sourcecountry:Paraguay OR sourcecountry:Uruguay OR sourcecountry:Chile OR sourcecountry:Brazil) sourcelang:spa',
    '(sourcecountry:Mexico OR sourcecountry:Colombia OR sourcecountry:Peru OR sourcecountry:Ecuador OR sourcecountry:Venezuela OR sourcecountry:Bolivia) sourcelang:spa'
];

let trendCursor = 0;

function keys(prefix, count) {
    const values = [];
    for (let i = 0; i < count; i += 1) {
        const name = i === 0 ? prefix : `${prefix}_${i + 1}`;
        if (process.env[name]) values.push(process.env[name]);
    }
    return values;
}

function mention(partial) {
    const title = clip(partial.title, 240);
    if (!title) return null;
    return {
        kind: partial.kind || 'article',
        platform: partial.platform,
        title,
        url: partial.url || '',
        outlet: partial.outlet || '',
        country: partial.country || countryFromText(`${title} ${partial.summary || ''}`),
        publishedAt: parseDate(partial.publishedAt),
        summary: clip(partial.summary, 500),
        image: partial.image || '',
        reach: Number(partial.reach || 0)
    };
}

function normalizeGdelt(payload) {
    const articles = payload && Array.isArray(payload.articles) ? payload.articles : [];
    return articles.map((article) => mention({
        platform: 'gdelt',
        title: article.title,
        url: article.url,
        outlet: article.domain || '',
        country: countryFromText(article.sourcecountry || article.title || ''),
        publishedAt: article.seendate,
        summary: article.title,
        image: article.socialimage || ''
    })).filter(Boolean);
}

function normalizeRss(feed, meta) {
    const items = feed && Array.isArray(feed.items) ? feed.items : [];
    return items.slice(0, 20).map((item) => mention({
        platform: 'rss',
        title: item.title,
        url: item.link || item.guid,
        outlet: meta.outlet,
        country: meta.country || countryFromText(`${item.title || ''} ${item.contentSnippet || ''}`),
        publishedAt: item.isoDate || item.pubDate,
        summary: item.contentSnippet || item.content || '',
        image: item.enclosure && item.enclosure.url
    })).filter(Boolean);
}

function normalizeTrends(xml, geo) {
    const titles = [...String(xml || '').matchAll(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/gi)]
        .map((match) => match[1].trim())
        .filter((title) => title && !/google trends|daily search trends|tendencias/i.test(title));
    return titles.slice(0, 12).map((title) => mention({
        kind: 'signal',
        platform: 'trends',
        title,
        country: geo.toLowerCase(),
        publishedAt: new Date(),
        summary: ''
    })).filter(Boolean);
}

function normalizeYoutube(payload, geo) {
    const items = payload && Array.isArray(payload.items) ? payload.items : [];
    return items.map((item) => {
        const snippet = item.snippet || {};
        return mention({
            kind: 'signal',
            platform: 'youtube',
            title: snippet.title,
            url: item.id ? `https://www.youtube.com/watch?v=${item.id}` : '',
            outlet: snippet.channelTitle || 'YouTube',
            country: geo.toLowerCase(),
            publishedAt: snippet.publishedAt,
            summary: snippet.description || '',
            reach: Number(item.statistics && item.statistics.viewCount || 0)
        });
    }).filter(Boolean);
}

function normalizeX(payload) {
    const tweets = payload && Array.isArray(payload.data) ? payload.data : [];
    return tweets.map((tweet) => mention({
        kind: 'signal',
        platform: 'x',
        title: clip(tweet.text, 180),
        url: tweet.id ? `https://x.com/i/web/status/${tweet.id}` : '',
        outlet: 'X',
        publishedAt: tweet.created_at,
        summary: tweet.text,
        reach: Number(tweet.public_metrics && tweet.public_metrics.like_count || 0)
    })).filter(Boolean);
}

async function mapPool(items, limit, worker) {
    const out = [];
    let cursor = 0;
    async function run() {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            out[index] = await worker(items[index], index);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return out;
}

async function collect() {
    const mentions = [];
    const errors = [];
    const capabilities = {
        gdelt: true,
        rss: true,
        trends: true,
        gnews: keys('GNEWS_API_KEY', 4).length > 0,
        newsdata: keys('NEWSDATA_API_KEY', 4).length > 0,
        youtube: Boolean(process.env.YOUTUBE_DATA_API_KEY),
        x: Boolean(process.env.X_BEARER_TOKEN),
        tiktok: Boolean(process.env.TIKTOK_TRENDS_URL)
    };
    const Parser = require('rss-parser');
    const parser = new Parser({ timeout: 12000, headers: { 'User-Agent': 'NoticiasLatRadar/2.0' } });

    await mapPool(GDELT_QUERIES, 2, async (query) => {
        const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=ArtList&maxrecords=40&format=json&sort=DateDesc`;
        try {
            const { text } = await getText(url, { timeout: 20000, maxBytes: 2500000 });
            const payload = JSON.parse(text);
            mentions.push(...normalizeGdelt(payload));
        } catch (error) {
            errors.push({ source: 'gdelt', message: error.message });
        }
    });

    await mapPool(FEEDS, 4, async (feed) => {
        try {
            const parsed = await parser.parseURL(feed.url);
            mentions.push(...normalizeRss(parsed, feed));
        } catch (error) {
            errors.push({ source: feed.outlet, message: error.message });
        }
    });

    const geos = [];
    for (let i = 0; i < 6; i += 1) {
        geos.push(TREND_GEOS[trendCursor % TREND_GEOS.length]);
        trendCursor += 1;
    }
    await mapPool(geos, 3, async (geo) => {
        const url = `https://trends.google.com/trends/trendingsearches/daily/rss?geo=${geo}`;
        try {
            const { text } = await getText(url, { timeout: 12000 });
            mentions.push(...normalizeTrends(text, geo));
        } catch (error) {
            errors.push({ source: `trends:${geo}`, message: error.message });
        }
    });

    if (capabilities.gnews) {
        const key = keys('GNEWS_API_KEY', 4)[0];
        const country = ['ar', 'mx', 'co', 'cl', 'pe', 'py'][new Date().getUTCDate() % 6];
        try {
            const { text } = await getText(`https://gnews.io/api/v4/top-headlines?country=${country}&lang=es&max=5&apikey=${key}`, { timeout: 12000 });
            const payload = JSON.parse(text);
            (payload.articles || []).forEach((article) => {
                const item = mention({
                    platform: 'gnews',
                    title: article.title,
                    url: article.url,
                    outlet: article.source && article.source.name,
                    country,
                    publishedAt: article.publishedAt,
                    summary: article.description,
                    image: article.image
                });
                if (item) mentions.push(item);
            });
        } catch (error) {
            errors.push({ source: 'gnews', message: String(error.message || '').replace(/apikey=[^&\s]+/gi, 'apikey=***') });
        }
    }

    if (capabilities.newsdata) {
        const key = keys('NEWSDATA_API_KEY', 4)[0];
        const country = ['mx', 'ar', 'co', 'br'][new Date().getUTCHours() % 4];
        try {
            const { text } = await getText(`https://newsdata.io/api/1/news?apikey=${key}&country=${country}&language=es&size=5`, { timeout: 12000 });
            const payload = JSON.parse(text);
            (payload.results || []).forEach((article) => {
                const item = mention({
                    platform: 'newsdata',
                    title: article.title,
                    url: article.link,
                    outlet: article.source_id,
                    country,
                    publishedAt: article.pubDate,
                    summary: article.description,
                    image: article.image_url
                });
                if (item) mentions.push(item);
            });
        } catch (error) {
            errors.push({ source: 'newsdata', message: String(error.message || '').replace(/apikey=[^&\s]+/gi, 'apikey=***') });
        }
    }

    if (capabilities.youtube) {
        const geo = geos[0] || 'MX';
        const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&chart=mostPopular&regionCode=${geo}&videoCategoryId=25&maxResults=8&key=${process.env.YOUTUBE_DATA_API_KEY}`;
        try {
            const { text } = await getText(url, { timeout: 12000 });
            mentions.push(...normalizeYoutube(JSON.parse(text), geo));
        } catch (error) {
            errors.push({ source: 'youtube', message: String(error.message || '').replace(/key=[^&\s]+/gi, 'key=***') });
        }
    }

    if (capabilities.x) {
        const query = encodeURIComponent('(inundación OR terremoto OR presidente OR elecciones) lang:es -is:retweet');
        const url = `https://api.twitter.com/2/tweets/search/recent?max_results=10&tweet.fields=created_at,public_metrics&query=${query}`;
        try {
            const { text } = await getText(url, { timeout: 12000, headers: { Authorization: `Bearer ${process.env.X_BEARER_TOKEN}` } });
            mentions.push(...normalizeX(JSON.parse(text)));
        } catch (error) {
            errors.push({ source: 'x', message: error.message });
        }
    }

    if (capabilities.tiktok) {
        try {
            const { text } = await getText(process.env.TIKTOK_TRENDS_URL, { timeout: 12000 });
            const payload = JSON.parse(text);
            const rows = Array.isArray(payload) ? payload : (payload.items || []);
            rows.slice(0, 20).forEach((row) => {
                const item = mention({
                    kind: 'signal',
                    platform: 'tiktok',
                    title: row.title || row.query,
                    url: row.url || '',
                    outlet: 'TikTok',
                    country: row.country || '',
                    publishedAt: row.published_at || new Date(),
                    reach: row.reach || 0
                });
                if (item) mentions.push(item);
            });
        } catch (error) {
            errors.push({ source: 'tiktok', message: error.message });
        }
    } else {
        errors.push({ source: 'tiktok', message: 'Sin TIKTOK_TRENDS_URL. No se consulta Creative Center.' });
    }

    const seen = new Set();
    const unique = [];
    for (const item of mentions) {
        const key = item.url || `${item.platform}:${item.title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(item);
        if (unique.length >= 400) break;
    }
    return { mentions: unique, errors, capabilities };
}

module.exports = {
    FEEDS,
    TREND_GEOS,
    normalizeGdelt,
    normalizeRss,
    normalizeTrends,
    normalizeYoutube,
    normalizeX,
    mention,
    collect
};
