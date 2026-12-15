const crypto = require('crypto');

const GROK_COOKIE = 'nl2_grok';
const ADMIN_COOKIE = 'nl2_admin';

function secret() {
    return process.env.NL2_SESSION_SECRET || process.env.ADMIN_API_KEY || process.env.NL2_GROK_TOKEN || '';
}

function safeEqual(left, right) {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    if (a.length !== b.length) {
        crypto.timingSafeEqual(a, a);
        return false;
    }
    return crypto.timingSafeEqual(a, b);
}

function sign(payload) {
    const key = secret();
    if (!key) return '';
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const mac = crypto.createHmac('sha256', key).update(body).digest('base64url');
    return `${body}.${mac}`;
}

function read(token) {
    if (!token || !token.includes('.')) return null;
    const key = secret();
    if (!key) return null;
    const [body, mac] = token.split('.');
    const expected = crypto.createHmac('sha256', key).update(body).digest('base64url');
    if (!safeEqual(mac, expected)) return null;
    try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        if (!payload.exp || payload.exp < Date.now()) return null;
        return payload;
    } catch (error) {
        return null;
    }
}

function cookie(req, name) {
    const header = req.headers.cookie || '';
    const parts = header.split(';').map((part) => part.trim());
    const found = parts.find((part) => part.startsWith(`${name}=`));
    return found ? decodeURIComponent(found.slice(name.length + 1)) : '';
}

function setCookie(res, name, value, req) {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const bits = [
        `${name}=${encodeURIComponent(value)}`,
        'HttpOnly',
        'Path=/noticiaslat',
        'SameSite=Lax',
        'Max-Age=43200'
    ];
    if (secure) bits.push('Secure');
    res.append('Set-Cookie', bits.join('; '));
}

function clearCookie(res, name) {
    res.append('Set-Cookie', `${name}=; HttpOnly; Path=/noticiaslat; Max-Age=0; SameSite=Lax`);
}

function grokToken() {
    return process.env.NL2_GROK_TOKEN || '';
}

function adminToken() {
    return process.env.NL2_ADMIN_TOKEN || process.env.ADMIN_API_KEY || '';
}

function bearer(req) {
    const header = req.headers.authorization || '';
    return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

function actorGrok(req) {
    const presented = bearer(req) || req.headers['x-grok-token'] || '';
    if (presented && grokToken() && safeEqual(presented, grokToken())) {
        return { sub: 'grok', rol: 'grok', origen: 'token' };
    }
    const session = read(cookie(req, GROK_COOKIE));
    if (session && session.rol === 'grok') return session;
    return null;
}

function actorAdmin(req) {
    const presented = bearer(req) || req.headers['x-api-key'] || '';
    if (presented && adminToken() && safeEqual(presented, adminToken())) {
        return { sub: 'admin', rol: 'admin', origen: 'token' };
    }
    const session = read(cookie(req, ADMIN_COOKIE));
    if (session && session.rol === 'admin') return session;
    return null;
}

module.exports = {
    GROK_COOKIE,
    ADMIN_COOKIE,
    safeEqual,
    sign,
    read,
    setCookie,
    clearCookie,
    grokToken,
    adminToken,
    actorGrok,
    actorAdmin
};
