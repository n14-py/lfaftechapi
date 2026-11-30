const { User } = require('../models');
const { HttpError } = require('../errors');
const { verifyPassword, safeEqual, DUMMY_PASSWORD } = require('../security');
const { record } = require('./audit');

async function login(body, ip) {
    const password = String(body && body.password || '');
    const email = String(body && body.email || '').trim().toLowerCase();
    if (!password || password.length > 200) {
        throw new HttpError(401, 'Credenciales incorrectas.', 'LOGIN');
    }
    if (email) {
        const user = await User.findOne({ email, activo: true });
        const hash = user ? user.passwordHash : DUMMY_PASSWORD;
        const ok = verifyPassword(password, hash);
        if (!user || !ok) {
            await record({ accion: 'login_fallido', actor: email, entidad: 'sesion', detalle: 'usuario', ip });
            throw new HttpError(401, 'Credenciales incorrectas.', 'LOGIN');
        }
        await record({ accion: 'login', actor: String(user._id), entidad: 'sesion', detalle: user.email, ip });
        return { sub: String(user._id), nombre: user.nombre, rol: user.rol, origen: 'usuario' };
    }
    const expected = process.env.WORKING_ADMIN_PASSWORD || process.env.ADMIN_API_KEY || '';
    if (!expected) {
        throw new HttpError(503, 'Falta WORKING_ADMIN_PASSWORD o ADMIN_API_KEY en el servidor.', 'SIN_CLAVE_ADMIN');
    }
    if (!safeEqual(password, expected)) {
        await record({ accion: 'login_fallido', actor: 'admin', entidad: 'sesion', detalle: 'entorno', ip });
        throw new HttpError(401, 'Credenciales incorrectas.', 'LOGIN');
    }
    await record({ accion: 'login', actor: 'admin', entidad: 'sesion', detalle: 'entorno', ip });
    return { sub: 'admin', nombre: 'Administrador', rol: 'admin', origen: 'entorno' };
}

module.exports = { login };
