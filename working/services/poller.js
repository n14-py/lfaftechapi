const { refreshLinked } = require('./production');

let timer = null;
let running = false;

async function tick() {
    if (running) return;
    running = true;
    try {
        await refreshLinked(40);
    } catch (error) {
        console.error('[Working] Seguimiento de producción:', error.message);
    } finally {
        running = false;
    }
}

function start() {
    if (process.env.WORKING_POLLER === '0') return;
    if (timer) return;
    const every = Math.max(10000, Number(process.env.WORKING_POLL_MS) || 20000);
    timer = setInterval(tick, every);
    if (typeof timer.unref === 'function') timer.unref();
    tick();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

module.exports = { start, stop, tick };
