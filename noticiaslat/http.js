const axios = require('axios');
const ssrf = require('../working/ssrf');

const UA = 'NoticiasLatRadar/2.0 (+https://noticias.lat)';

function assertRedirect(options) {
    const protocol = options.protocol || 'https:';
    const host = options.hostname || options.host;
    ssrf.parsePublicUrl(`${protocol}//${host}/`);
}

async function getBuffer(url, { timeout = 12000, headers = {}, maxBytes = 1500000 } = {}) {
    await ssrf.assertSafeUrl(url);
    const response = await axios.get(url, {
        timeout,
        responseType: 'arraybuffer',
        maxRedirects: 2,
        maxContentLength: maxBytes,
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        beforeRedirect: (options) => assertRedirect(options),
        validateStatus: (status) => status >= 200 && status < 300
    });
    return { data: Buffer.from(response.data), headers: response.headers, finalUrl: response.request?.res?.responseUrl || url };
}

async function getText(url, options = {}) {
    const result = await getBuffer(url, options);
    return { text: result.data.toString('utf8'), headers: result.headers, finalUrl: result.finalUrl };
}

module.exports = { UA, getBuffer, getText, assertRedirect };
