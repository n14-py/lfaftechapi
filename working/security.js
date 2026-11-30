const crypto = require('crypto');

const DUMMY_PASSWORD = hashPassword('not-a-real-password-working');

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    let salt;
    let expected;
    try {
        salt = Buffer.from(parts[1], 'hex');
        expected = Buffer.from(parts[2], 'hex');
    } catch (error) {
        return false;
    }
    if (!salt.length || !expected.length) return false;
    const hash = crypto.scryptSync(String(password), salt, expected.length);
    if (hash.length !== expected.length) return false;
    return crypto.timingSafeEqual(hash, expected);
}

function safeEqual(left, right) {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    if (a.length !== b.length) {
        crypto.timingSafeEqual(a, a);
        return false;
    }
    return crypto.timingSafeEqual(a, b);
}

function sessionSecret() {
    return process.env.WORKING_SESSION_SECRET || process.env.ADMIN_API_KEY || process.env.WORKING_ADMIN_PASSWORD || '';
}

function signSession(actor, now) {
    const secret = sessionSecret();
    if (!secret) {
        const error = new Error('Falta la clave de sesión del módulo.');
        error.status = 503;
        error.code = 'SIN_SECRETO';
        throw error;
    }
    const payload = {
        sub: actor.sub,
        nombre: actor.nombre,
        rol: actor.rol,
        origen: actor.origen,
        exp: Math.floor(now / 1000) + 60 * 60 * 12
    };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${sig}`;
}

function readSession(token, now) {
    const secret = sessionSecret();
    if (!secret || !token || !token.includes('.')) return null;
    const [body, sig] = String(token).split('.');
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    const left = Buffer.from(sig);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
    let payload;
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch (error) {
        return null;
    }
    if (!payload || !payload.exp || payload.exp * 1000 < now) return null;
    if (!payload.sub || !payload.rol) return null;
    return payload;
}

function clientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
        return forwarded.split(',')[0].trim().slice(0, 64);
    }
    return (req.socket && req.socket.remoteAddress) || '';
}

function isHttps(req) {
    const forwarded = req.headers['x-forwarded-proto'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
        return forwarded.split(',')[0].trim() === 'https';
    }
    return Boolean(req.secure);
}

function readCookie(req, name) {
    const header = req.headers.cookie || '';
    const parts = header.split(';');
    for (const part of parts) {
        const index = part.indexOf('=');
        if (index < 0) continue;
        const key = part.slice(0, index).trim();
        if (key !== name) continue;
        try {
            return decodeURIComponent(part.slice(index + 1).trim());
        } catch (error) {
            return '';
        }
    }
    return '';
}

function sessionCookie(token, req) {
    const attrs = [
        `nlw_session=${encodeURIComponent(token)}`,
        'HttpOnly',
        'Path=/working',
        'SameSite=Lax',
        'Max-Age=43200'
    ];
    if (isHttps(req)) attrs.push('Secure');
    return attrs.join('; ');
}

function clearSessionCookie(req) {
    const attrs = [
        'nlw_session=',
        'HttpOnly',
        'Path=/working',
        'SameSite=Lax',
        'Max-Age=0'
    ];
    if (isHttps(req)) attrs.push('Secure');
    return attrs.join('; ');
}

function rateLimit({ name, limit, windowMs }) {
    const hits = new Map();
    return function limitRequest(req, res, next) {
        const now = Date.now();
        const actor = req.actor && req.actor.sub ? req.actor.sub : '';
        const key = `${name}:${clientIp(req)}:${actor}`;
        const bucket = (hits.get(key) || []).filter((stamp) => now - stamp < windowMs);
        if (bucket.length >= limit) {
            res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
            return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento.', code: 'RATE_LIMIT' });
        }
        bucket.push(now);
        hits.set(key, bucket);
        if (hits.size > 5000) {
            for (const [entry, stamps] of hits) {
                if (!stamps.some((stamp) => now - stamp < windowMs)) hits.delete(entry);
            }
        }
        return next();
    };
}

module.exports = {
    DUMMY_PASSWORD,
    hashPassword,
    verifyPassword,
    safeEqual,
    sessionSecret,
    signSession,
    readSession,
    clientIp,
    isHttps,
    readCookie,
    sessionCookie,
    clearSessionCookie,
    rateLimit
};
