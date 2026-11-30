const { Notification } = require('../models');

const channels = [];

function registerChannel(name, deliver) {
    channels.push({ name, deliver });
}

async function notify(entry) {
    const doc = await Notification.create({
        tipo: entry.tipo,
        titulo: entry.titulo || '',
        detalle: entry.detalle || '',
        investigacionId: entry.investigacionId || null,
        destinatario: entry.destinatario || '',
        meta: entry.meta || null
    });
    for (const channel of channels) {
        try {
            const result = await channel.deliver(doc.toObject());
            if (result && result.skipped) {
                // El canal queda preparado y no es obligatorio.
            }
        } catch (error) {
            console.error(`[Working] Canal ${channel.name}:`, error.message);
        }
    }
    return doc;
}

async function deliverTelegram(notification) {
    const token = process.env.WORKING_TELEGRAM_BOT_TOKEN;
    const chat = process.env.WORKING_TELEGRAM_CHAT_ID;
    if (!token || !chat) {
        return { skipped: true, canal: 'telegram', faltan: ['WORKING_TELEGRAM_BOT_TOKEN', 'WORKING_TELEGRAM_CHAT_ID'].filter((key) => !process.env[key]) };
    }
    const axios = require('axios');
    const text = `${notification.titulo}\n${notification.detalle || ''}`.trim();
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: chat,
        text: text.slice(0, 3500)
    }, { timeout: 8000 });
    return { skipped: false, canal: 'telegram' };
}

async function deliverEmail(notification) {
    const host = process.env.WORKING_SMTP_HOST;
    const from = process.env.WORKING_SMTP_FROM;
    const to = process.env.WORKING_NOTIFY_EMAIL;
    if (!host || !from || !to) {
        return {
            skipped: true,
            canal: 'email',
            faltan: ['WORKING_SMTP_HOST', 'WORKING_SMTP_FROM', 'WORKING_NOTIFY_EMAIL'].filter((key) => !process.env[key])
        };
    }
    return {
        skipped: true,
        canal: 'email',
        motivo: 'El correo está declarado, pero esta versión no abre conexiones SMTP. Los datos quedan en el centro de notificaciones.'
    };
}

registerChannel('telegram', deliverTelegram);
registerChannel('email', deliverEmail);

module.exports = { notify, registerChannel, deliverTelegram, deliverEmail };
