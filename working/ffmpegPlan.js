const { spawn } = require('child_process');
const { ASPECTOS } = require('./constants');
const { HttpError } = require('./errors');

function numberIn(value, fallback, min, max) {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
}

function sanitizeEdit(body) {
    const input = body || {};
    let aspecto = ASPECTOS[input.aspecto] ? input.aspecto : '';
    const recorte = ['ninguno', 'horizontal', 'vertical'].includes(input.recorte) ? input.recorte : 'ninguno';
    if (!aspecto && recorte === 'horizontal') aspecto = '16:9';
    if (!aspecto && recorte === 'vertical') aspecto = '9:16';
    if (!aspecto) aspecto = '16:9';
    if (recorte === 'horizontal') aspecto = '16:9';
    if (recorte === 'vertical') aspecto = '9:16';
    const rotacion = [0, 90, 180, 270].includes(Number(input.rotacion)) ? Number(input.rotacion) : 0;
    const inicio = numberIn(input.inicio, 0, 0, 60 * 60 * 6);
    const fin = numberIn(input.fin, 0, 0, 60 * 60 * 6);
    if (!(fin > inicio)) {
        throw new HttpError(400, 'El final del recorte tiene que ser posterior al inicio.', 'EDICION');
    }
    if (fin - inicio < 0.2) {
        throw new HttpError(400, 'El fragmento es demasiado corto.', 'EDICION');
    }
    if (fin - inicio > 60 * 30) {
        throw new HttpError(400, 'El recorte máximo de esta herramienta es de 30 minutos.', 'EDICION');
    }
    return {
        inicio: Number(inicio.toFixed(3)),
        fin: Number(fin.toFixed(3)),
        zoom: Number(numberIn(input.zoom, 1, 1, 3).toFixed(3)),
        panX: Number(numberIn(input.panX, 0, -1, 1).toFixed(3)),
        panY: Number(numberIn(input.panY, 0, -1, 1).toFixed(3)),
        rotacion,
        aspecto,
        recorte,
        silenciar: Boolean(input.silenciar)
    };
}

function ffmpegArgs(input, output, edit) {
    const safe = sanitizeEdit(edit);
    const [aw, ah] = ASPECTOS[safe.aspecto];
    const filters = [];
    if (safe.rotacion === 90) filters.push('transpose=1');
    else if (safe.rotacion === 270) filters.push('transpose=2');
    else if (safe.rotacion === 180) filters.push('hflip,vflip');
    const zoom = safe.zoom.toFixed(3);
    const panX = safe.panX.toFixed(3);
    const panY = safe.panY.toFixed(3);
    filters.push(`scale=trunc(iw*${zoom}/2)*2:trunc(ih*${zoom}/2)*2`);
    const targetW = safe.aspecto === '9:16' || safe.aspecto === '4:5' ? 720 : 1280;
    const targetH = Math.round(targetW * ah / aw / 2) * 2;
    filters.push(`scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos`);
    filters.push(`crop=${targetW}:${targetH}:(in_w-${targetW})/2*(1+${panX}):(in_h-${targetH})/2*(1+${panY})`);
    const args = [
        '-hide_banner',
        '-loglevel', 'error',
        '-y',
        '-ss', safe.inicio.toFixed(3),
        '-to', safe.fin.toFixed(3),
        '-i', input,
        '-vf', filters.join(','),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart'
    ];
    if (safe.silenciar) args.push('-an');
    else args.push('-c:a', 'aac', '-b:a', '128k');
    args.push(output);
    return args;
}

function runProcess(command, args, timeoutMs) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
        }, timeoutMs);
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
            if (stderr.length > 4000) stderr = stderr.slice(-4000);
        });
        child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(stderr);
            else reject(new Error(stderr.trim() || `${command} terminó con código ${code}`));
        });
    });
}

function runCapture(command, args, timeoutMs) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(stdout.trim());
            else reject(new Error(stderr.trim() || `${command} terminó con código ${code}`));
        });
    });
}

async function durationOf(filePath) {
    const output = await runCapture('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        filePath
    ], 20000);
    const duration = Number(output);
    return Number.isFinite(duration) ? duration : null;
}

function ffmpegAvailable() {
    return new Promise((resolve) => {
        const child = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
        child.on('error', () => resolve(false));
        child.on('close', (code) => resolve(code === 0));
    });
}

module.exports = {
    sanitizeEdit,
    ffmpegArgs,
    runProcess,
    runCapture,
    durationOf,
    ffmpegAvailable
};
