const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Production, Asset } = require('../models');
const { publicBase, publicPath, storagePath, ensureDirs } = require('../paths');
const { publishStill } = require('./assets');
const { silencioDe } = require('../../utils/materialEscenas');

const EXTENSIONES = new Set(['mp4', 'mov', 'webm', 'mkv', 'm4v', 'mp3', 'm4a', 'wav', 'aac', 'ogg']);

function basePublica(imagen) {
    const configurada = publicBase(null);
    if (configurada) return configurada;
    const url = String(imagen || '');
    const marca = '/uploads/working-public/';
    const indice = url.indexOf(marca);
    if (indice > 0) return url.slice(0, indice).replace(/\/$/, '');
    return '';
}

async function publicarArchivo(asset, base) {
    if (!asset || !asset.rutaRelativa || !base) return '';
    const source = storagePath(asset.rutaRelativa);
    if (!source || !fs.existsSync(source)) return '';
    let ext = String(asset.extension || path.extname(source).slice(1)).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!EXTENSIONES.has(ext)) ext = asset.tipo === 'audio' ? 'mp3' : 'mp4';
    const semilla = String(asset.sha256 || crypto.randomBytes(8).toString('hex')).replace(/[^a-f0-9]/gi, '').slice(0, 40);
    const filename = `${semilla || crypto.randomBytes(8).toString('hex')}.${ext}`;
    ensureDirs();
    const target = publicPath(filename);
    if (!fs.existsSync(target)) await fs.promises.copyFile(source, target);
    return `${base}/uploads/working-public/${filename}`;
}

async function archivoParaVideo(asset) {
    if (!asset || !asset.sinSonido || asset.reproducirCompleto) return asset;
    const copia = await Asset.findOne({
        derivadoDe: asset._id,
        esDerivado: true,
        eliminadoEn: null,
        'edicion.silenciar': true
    }).sort({ createdAt: -1 }).lean();
    return copia || asset;
}

async function catalogoParaArticulo(articleId, imagen) {
    if (!articleId) return [];
    const produccion = await Production.findOne({ articleId, active: true }).sort({ createdAt: -1 }).lean();
    if (!produccion) return [];
    const assets = await Asset.find({
        investigacionId: produccion.investigacionId,
        eliminadoEn: null,
        esDerivado: { $ne: true }
    }).sort({ orden: 1, createdAt: 1 }).lean();
    const base = basePublica(imagen);
    if (!base) {
        console.warn('[Working] Sin URL pública para el material manual. Definí WORKING_PUBLIC_BASE_URL.');
    }
    const salida = [];
    for (const asset of assets) {
        if (!asset || asset.derechos === 'no_utilizar') continue;
        const descripcion = String(asset.descripcion || '').slice(0, 400);
        const externo = !asset.rutaRelativa && asset.urlExterna;
        const referencia = asset.derechos === 'solo_referencia' || (externo && asset.tipo !== 'imagen');
        if (referencia) {
            salida.push({
                tipo: asset.tipo,
                url: asset.urlExterna || '',
                descripcion,
                uso: 'referencia',
                sinSonido: Boolean(asset.sinSonido),
                referencia: true
            });
            continue;
        }
        const ficha = {
            tipo: asset.tipo,
            descripcion,
            sinSonido: Boolean(asset.sinSonido),
            reproducirCompleto: Boolean(asset.reproducirCompleto),
            referencia: false
        };
        let url = '';
        if (asset.tipo === 'imagen') {
            url = await publishStill(asset, null, { permitirAdjunto: true, base, nombreEstable: true });
        } else if (asset.tipo === 'video' || asset.tipo === 'audio') {
            const mudo = asset.tipo === 'video' && silencioDe(ficha);
            const fuente = mudo ? await archivoParaVideo(Object.assign({}, asset, { sinSonido: true, reproducirCompleto: false })) : asset;
            url = await publicarArchivo(fuente, base);
        }
        salida.push(Object.assign(ficha, { url }));
    }
    return salida.filter((item) => item.descripcion || item.url);
}

module.exports = { catalogoParaArticulo, basePublica };
