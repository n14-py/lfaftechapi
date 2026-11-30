const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { apiRouter } = require('./routes');
const { ensureDirs } = require('./paths');
const poller = require('./services/poller');
const videoEdit = require('./services/videoEdit');

ensureDirs();

const PUBLIC_DIR = path.join(__dirname, 'public');

function sendIndex(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
}

function buildRouter() {
    const router = express.Router();
    router.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', [
            "default-src 'self'",
            "img-src 'self' data: blob: https:",
            "media-src 'self' blob:",
            "style-src 'self' 'unsafe-inline'",
            "script-src 'self'",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'"
        ].join('; '));
        next();
    });
    router.use('/estaticos', express.static(PUBLIC_DIR, { index: false, maxAge: 0 }));
    router.use('/api', apiRouter());
    router.get('/', sendIndex);
    router.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/estaticos')) return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        return sendIndex(req, res);
    });
    router.use((req, res) => {
        res.status(404).type('text/plain').send('No encontrado');
    });
    return router;
}

let booted = false;

function boot() {
    if (booted) return;
    booted = true;
    const start = () => {
        poller.start();
        videoEdit.recover().catch((error) => {
            console.error('[Working] No se pudieron retomar ediciones:', error.message);
        });
        console.log('[Working] Módulo listo en /working');
    };
    if (mongoose.connection.readyState === 1) start();
    else mongoose.connection.once('connected', start);
}

module.exports = { router: buildRouter(), boot, buildRouter };
