const { Audit } = require('../models');

async function record(entry) {
    try {
        await Audit.create({
            accion: entry.accion,
            actor: entry.actor || '',
            entidad: entry.entidad || '',
            entidadId: entry.entidadId ? String(entry.entidadId) : '',
            detalle: entry.detalle ? String(entry.detalle).slice(0, 500) : '',
            ip: entry.ip || ''
        });
    } catch (error) {
        console.error('[Working] No se pudo guardar la auditoría:', error.message);
    }
}

module.exports = { record };
