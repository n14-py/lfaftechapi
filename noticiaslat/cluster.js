const { fold, tokens, tokenSet, citiesIn, topicsIn, countryFromText, parseDate, clip } = require('./text');

function prepare(mention) {
    const title = String(mention.title || '').trim();
    const matchText = mention.matchText || [title, mention.summary || ''].filter(Boolean).join(' ');
    const publishedAt = parseDate(mention.publishedAt) || null;
    return {
        ...mention,
        title,
        matchText,
        publishedAt,
        country: mention.country || countryFromText(matchText),
        tokens: tokenSet(matchText),
        cities: citiesIn(matchText),
        topics: topicsIn(matchText)
    };
}

function shared(a, b) {
    const out = [];
    for (const token of a) if (b.has(token)) out.push(token);
    return out;
}

function jaccard(a, b) {
    if (!a.size || !b.size) return 0;
    const inter = shared(a, b).length;
    return inter / (a.size + b.size - inter);
}

function hoursApart(a, b) {
    if (!a || !b) return 0;
    return Math.abs(a.getTime() - b.getTime()) / 36e5;
}

function sameStory(left, right) {
    const a = left.tokens ? left : prepare(left);
    const b = right.tokens ? right : prepare(right);
    if (!a.tokens.size || !b.tokens.size) return false;
    if (hoursApart(a.publishedAt, b.publishedAt) > 72) return false;
    const score = jaccard(a.tokens, b.tokens);
    const bothCountries = a.country && b.country && a.country !== b.country;
    const commonCities = a.cities.filter((city) => b.cities.includes(city));
    const commonTopics = a.topics.filter((topic) => b.topics.includes(topic));
    if (bothCountries && !commonCities.length) return score >= 0.62;
    if (commonCities.length && commonTopics.length) return true;
    if (shared(a.tokens, b.tokens).length >= 3 && score >= 0.28) return true;
    return score >= 0.48;
}

function clusterMentions(mentions) {
    const items = mentions.map(prepare).filter((item) => item.title);
    const parent = items.map((_, index) => index);
    const find = (index) => {
        let cursor = index;
        while (parent[cursor] !== cursor) {
            parent[cursor] = parent[parent[cursor]];
            cursor = parent[cursor];
        }
        return cursor;
    };
    for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
            if (sameStory(items[i], items[j])) parent[find(i)] = find(j);
        }
    }
    const groups = new Map();
    items.forEach((item, index) => {
        const root = find(index);
        if (!groups.has(root)) groups.set(root, []);
        groups.get(root).push(item);
    });
    return [...groups.values()].map(profile);
}

function profile(mentions) {
    const articles = mentions.filter((item) => (item.kind || 'article') === 'article' && item.url);
    const base = articles.length ? articles : mentions;
    const title = base.slice().sort((a, b) => b.title.length - a.title.length)[0].title;
    const matchText = mentions.map((item) => item.title).join('\n');
    const countries = {};
    mentions.forEach((item) => {
        const country = item.country || countryFromText(item.title);
        if (country) countries[country] = (countries[country] || 0) + 1;
    });
    const country = Object.entries(countries).sort((a, b) => b[1] - a[1])[0]?.[0]
        || countryFromText(matchText);
    const dates = mentions.map((item) => item.publishedAt).filter(Boolean).sort((a, b) => a - b);
    const summarySource = articles.find((item) => item.summary) || mentions.find((item) => item.summary);
    const image = (articles.find((item) => item.image) || {}).image || '';
    const prepared = prepare({ title, matchText, country, publishedAt: dates[dates.length - 1] || null });
    return {
        title,
        matchText,
        country,
        publishedAt: dates[dates.length - 1] || null,
        startedAt: dates[0] || null,
        summary: clip(summarySource && summarySource.summary, 700),
        image,
        tokens: prepared.tokens,
        cities: prepared.cities,
        topics: prepared.topics,
        mentions
    };
}

function planUpdates(existing, clusters) {
    const used = new Set();
    return clusters.map((cluster) => {
        const urls = new Set(cluster.mentions.map((item) => item.url).filter(Boolean));
        let match = existing.find((event) => (event.urls || []).some((url) => urls.has(url)));
        if (!match) {
            match = existing.find((event) => {
                if (used.has(event.fingerprint)) return false;
                return sameStory(
                    { title: event.title, matchText: event.title, country: event.country, publishedAt: event.publishedAt },
                    cluster
                );
            });
        }
        if (match) {
            used.add(match.fingerprint);
            return { type: 'update', fingerprint: match.fingerprint, eventId: match._id, cluster };
        }
        return { type: 'create', cluster };
    });
}

function fingerprintOf(cluster, salt = '') {
    const crypto = require('crypto');
    const words = [...cluster.tokens].sort().slice(0, 8).join('-');
    const day = cluster.publishedAt ? cluster.publishedAt.toISOString().slice(0, 10) : 'sin-fecha';
    return crypto.createHash('sha256').update(`${cluster.country || 'latam'}|${day}|${words}|${salt}`).digest('hex').slice(0, 24);
}

module.exports = {
    prepare,
    jaccard,
    sameStory,
    clusterMentions,
    planUpdates,
    fingerprintOf
};
