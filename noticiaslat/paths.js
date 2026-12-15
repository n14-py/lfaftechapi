const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'storage', 'nl2');

function ensure() {
    for (const dir of ['incoming', 'extract', 'library', 'objects']) {
        fs.mkdirSync(path.join(ROOT, dir), { recursive: true });
    }
}

function incoming(name) {
    ensure();
    return path.join(ROOT, 'incoming', name);
}

function extractDir(name) {
    ensure();
    return path.join(ROOT, 'extract', name);
}

function library(code) {
    ensure();
    return path.join(ROOT, 'library', code);
}

module.exports = { ROOT, ensure, incoming, extractDir, library };
