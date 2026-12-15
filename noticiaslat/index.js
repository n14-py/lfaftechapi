const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { router: buildRouter } = require('./routes');
const { ensure } = require('./paths');
const { config } = require('./mode');

ensure();

let booted = false;

function boot() {
    if (booted || !config().worker) return;
    booted = true;
    const start = () => {
        const { cycle } = require('./radar');
        const { tick } = require('./pipeline');
        const { ensureCatalog } = require('./feeds');
        const limits = config();
        ensureCatalog().catch((error) => console.error('[Noticias.lat 2] Fuentes:', error.message));
        const radarTimer = setInterval(() => {
            cycle().catch((error) => console.error('[LATAM RADAR]', error.message));
        }, limits.radarMs);
        const pipeTimer = setInterval(() => {
            tick().catch((error) => console.error('[Noticias.lat 2]', error.message));
        }, limits.pipelineMs);
        if (radarTimer.unref) radarTimer.unref();
        if (pipeTimer.unref) pipeTimer.unref();
        const first = setTimeout(() => {
            cycle().catch((error) => console.error('[LATAM RADAR]', error.message));
        }, 20000);
        if (first.unref) first.unref();
        console.log(`[Noticias.lat 2] Radar y pipeline activos. Panel en /noticiaslat`);
    };
    if (mongoose.connection.readyState === 1) start();
    else mongoose.connection.once('connected', start);
}

module.exports = { router: buildRouter(), boot, buildRouter };
