// Rotación de los bots que renderizan videos largos.
// Cada ronda pregunta a los tres, en orden, y se queda solo con los que
// están libres. El que sigue arranca la próxima ronda para no clavarse
// siempre en el mismo servidor.

const VIDEO_POLL_MS = 1000;

function rotateBotUrls(urls, startIndex) {
    const list = Array.isArray(urls) ? urls : [];
    const total = list.length;
    if (total === 0) return { order: [], nextIndex: 0 };

    const start = ((Number(startIndex) || 0) % total + total) % total;
    const order = [];
    for (let i = 0; i < total; i++) order.push(list[(start + i) % total]);
    return { order, nextIndex: (start + 1) % total };
}

// GET /health de la fábrica de video:
// accepting_video_tasks true + service_state idle => puede recibir el JSON ya.
function botAcceptsLongVideo(health) {
    if (!health || typeof health !== 'object') return false;
    if (health.accepting_video_tasks !== true) return false;
    const state = typeof health.service_state === 'string' ? health.service_state.toLowerCase() : '';
    if (state && state !== 'idle') return false;
    return true;
}

function freeBotUrls(urls, startIndex, healthByUrl) {
    const rotated = rotateBotUrls(urls, startIndex);
    const health = healthByUrl || {};
    return {
        order: rotated.order,
        nextIndex: rotated.nextIndex,
        free: rotated.order.filter((url) => botAcceptsLongVideo(health[url]))
    };
}

module.exports = {
    VIDEO_POLL_MS,
    rotateBotUrls,
    botAcceptsLongVideo,
    freeBotUrls
};
