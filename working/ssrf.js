const dns = require('dns').promises;
const net = require('net');
const { HttpError } = require('./errors');

function isPrivateAddress(ip) {
    if (!ip) return true;
    let normalized = String(ip).toLowerCase().trim();
    if (normalized.startsWith('[') && normalized.endsWith(']')) {
        normalized = normalized.slice(1, -1);
    }
    if (normalized.startsWith('::ffff:')) normalized = normalized.slice(7);
    if (normalized === '::1' || normalized === '::' || normalized === '0.0.0.0') return true;

    if (net.isIP(normalized) === 4) {
        const parts = normalized.split('.').map((part) => Number(part));
        if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
        const [a, b, c] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        if (a === 192 && b === 0 && c === 2) return true;
        if (a === 198 && (b === 18 || b === 19)) return true;
        if (a === 198 && b === 51 && c === 100) return true;
        if (a === 203 && b === 0 && c === 113) return true;
        if (a >= 224) return true;
        return false;
    }

    if (net.isIP(normalized) === 6) {
        const head = normalized.split(':')[0] || '';
        if (head.startsWith('fc') || head.startsWith('fd') || head.startsWith('fe8') || head.startsWith('fe9') || head.startsWith('fea') || head.startsWith('feb')) {
            return true;
        }
        return false;
    }
    return true;
}

function parsePublicUrl(raw) {
    let url;
    try {
        url = new URL(String(raw || '').trim());
    } catch (error) {
        throw new HttpError(400, 'La URL no es válida.', 'URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new HttpError(400, 'Solo se aceptan URLs http o https.', 'URL');
    }
    if (url.username || url.password) {
        throw new HttpError(400, 'La URL no puede incluir usuario ni contraseña.', 'URL');
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!hostname) throw new HttpError(400, 'La URL no tiene dominio.', 'URL');
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
        throw new HttpError(400, 'Esa dirección no se puede consultar desde el servidor.', 'SSRF');
    }
    if (/^\d+$/.test(hostname)) {
        throw new HttpError(400, 'Esa dirección no se puede consultar desde el servidor.', 'SSRF');
    }
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    if (port !== '80' && port !== '443') {
        throw new HttpError(400, 'Solo se consultan los puertos 80 y 443.', 'SSRF');
    }
    if (net.isIP(hostname) && isPrivateAddress(hostname)) {
        throw new HttpError(400, 'Esa dirección no se puede consultar desde el servidor.', 'SSRF');
    }
    return url;
}

async function assertSafeUrl(raw, lookup) {
    const url = parsePublicUrl(raw);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (net.isIP(hostname)) return url;
    const resolver = lookup || ((host) => dns.lookup(host, { all: true, verbatim: true }));
    let records;
    try {
        records = await resolver(hostname);
    } catch (error) {
        throw new HttpError(422, 'No se pudo resolver el dominio. Cargá los datos a mano.', 'DNS');
    }
    if (!records || !records.length || records.some((record) => isPrivateAddress(record.address))) {
        throw new HttpError(400, 'Esa dirección no se puede consultar desde el servidor.', 'SSRF');
    }
    return url;
}

module.exports = { isPrivateAddress, parsePublicUrl, assertSafeUrl };
