const assert = require('assert');
const bots = require('../utils/longVideoBots');

const A = 'http://185.190.140.189:3001';
const B = 'http://169.58.190.226:3001';
const C = 'http://169.58.190.226:3002';
const urls = [A, B, C];

assert.strictEqual(bots.VIDEO_POLL_MS, 1000);

const idle = { accepting_video_tasks: true, service_state: 'idle', video_phase: 'idle' };
const busy = { accepting_video_tasks: false, service_state: 'busy', video_phase: 'render' };

assert.strictEqual(bots.botAcceptsLongVideo(idle), true);
assert.strictEqual(bots.botAcceptsLongVideo(busy), false);
assert.strictEqual(bots.botAcceptsLongVideo(null), false);
assert.strictEqual(bots.botAcceptsLongVideo({ accepting_video_tasks: true }), true);
assert.strictEqual(bots.botAcceptsLongVideo({ accepting_video_tasks: true, service_state: 'render' }), false);
assert.strictEqual(bots.botAcceptsLongVideo({ accepting_video_tasks: false, service_state: 'idle' }), false);

// Una ronda pregunta bot 1, bot 2 y bot 3. El ocupado no entra.
const primera = bots.freeBotUrls(urls, 0, { [A]: busy, [B]: idle, [C]: idle });
assert.deepStrictEqual(primera.order, [A, B, C]);
assert.deepStrictEqual(primera.free, [B, C]);
assert.strictEqual(primera.nextIndex, 1);

// La ronda siguiente arranca en el siguiente, y saltea al que sigue ocupado.
const segunda = bots.freeBotUrls(urls, primera.nextIndex, { [A]: busy, [B]: busy, [C]: idle });
assert.deepStrictEqual(segunda.order, [B, C, A]);
assert.deepStrictEqual(segunda.free, [C]);
assert.strictEqual(segunda.nextIndex, 2);

const tercera = bots.freeBotUrls(urls, segunda.nextIndex, { [A]: idle, [B]: busy, [C]: busy });
assert.deepStrictEqual(tercera.order, [C, A, B]);
assert.deepStrictEqual(tercera.free, [A]);
assert.strictEqual(tercera.nextIndex, 0);

// Si los tres están libres, una sola ronda les reparte a los tres.
const todos = bots.freeBotUrls(urls, 0, { [A]: idle, [B]: idle, [C]: idle });
assert.deepStrictEqual(todos.free, [A, B, C]);

// Si los tres están ocupados, no hay a quién mandarle.
const ninguno = bots.freeBotUrls(urls, 0, { [A]: busy, [B]: busy, [C]: null });
assert.deepStrictEqual(ninguno.free, []);

// Tres vueltas seguidas, con todos libres, el primero de cada ronda rota.
let index = 0;
const primeros = [];
for (let i = 0; i < 3; i++) {
    const ronda = bots.freeBotUrls(urls, index, { [A]: idle, [B]: idle, [C]: idle });
    primeros.push(ronda.free[0]);
    index = ronda.nextIndex;
}
assert.deepStrictEqual(primeros, [A, B, C]);
assert.strictEqual(index, 0);

console.log('ok: rotacion de videos largos');
