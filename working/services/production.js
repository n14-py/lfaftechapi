const Article = require('../../models/article');
const { Production, AiRun, YoutubeLink } = require('../models');
const { HttpError } = require('../errors');
const { findInvestigation, loadDossier } = require('./dossier');
const { record } = require('./audit');
const { notify } = require('./notify');
const { publishStill } = require('./assets');
const { generateArticleContent, generateSummaryWithGemini, textoNoticiaPublica } = require('../../utils/geminiClient');
const {
    camposArticulo,
    noticiaCruda,
    listoParaEnviar,
    revisarFiltroOnce,
    mapArticleStatus,
    excerpt,
    hashText,
    nombreEstado,
    prioridadOrden
} = require('../domain');

let redactorDePrueba = null;

function setRedactorForTests(fn) {
    redactorDePrueba = fn;
}

async function redactarPublicacion({ titulo, cuerpo }) {
    const base = textoNoticiaPublica(cuerpo);
    if (redactorDePrueba) {
        const custom = await redactorDePrueba({ titulo, cuerpo: base });
        if (custom && custom.cuerpo) {
            return {
                titulo: String(custom.titulo || titulo).trim() || titulo,
                cuerpo: textoNoticiaPublica(custom.cuerpo),
                resumen: custom.resumen || '',
                origen: 'reescrito'
            };
        }
    }
    try {
        const ia = await generateArticleContent({ url: '', title: titulo, description: base });
        const nuevo = ia && textoNoticiaPublica(ia.articuloGenerado);
        if (nuevo && nuevo.length >= 80) {
            const resumen = await generateSummaryWithGemini(nuevo);
            return {
                titulo: String((ia && ia.tituloViral) || titulo).replace(/\s+/g, ' ').trim() || titulo,
                cuerpo: nuevo,
                resumen: typeof resumen === 'string' ? resumen : '',
                origen: 'reescrito'
            };
        }
    } catch (error) {
        console.warn(`[Working] No se pudo reescribir la noticia (${error.message}). Se publica el texto pegado, sin el listado de archivos.`);
    }
    return { titulo, cuerpo: base, resumen: '', origen: 'crudo' };
}

const EN_CURSO = new Set(['preparando', 'enviada', 'en_cola', 'procesando']);

async function chooseImage(archivos, req) {
    const ordered = (archivos || [])
        .filter((item) => item.tipo === 'imagen' && !item.eliminadoEn)
        .sort((a, b) => (a.orden || 0) - (b.orden || 0));
    for (const asset of ordered) {
        const url = await publishStill(asset, req, { permitirAdjunto: true });
        if (url) return url;
    }
    return '';
}

function chooseText(investigation, dossier) {
    const fuentes = (dossier && dossier.fuentes) || [];
    const principal = fuentes.find((item) => item.marca === 'principal' && item.medio)
        || fuentes.find((item) => item.medio && item.marca !== 'descartada');
    return {
        cuerpo: noticiaCruda({
            investigacion: investigation,
            fuentes,
            archivos: dossier && dossier.archivos
        }),
        titulo: investigation.titulo,
        resumen: excerpt(investigation.textoRecopilado, 280),
        instrucciones: '',
        origen: 'crudo',
        fuente: principal && principal.medio ? principal.medio : 'Noticias LAT Working'
    };
}

async function uniqueLink(investigation, fuentes, intento) {
    const principal = (fuentes || []).find((item) => item.marca === 'principal' && item.url)
        || (fuentes || []).find((item) => item.url && item.marca !== 'descartada');
    const candidates = [];
    if (principal && /^https?:\/\//.test(principal.url)) {
        candidates.push(principal.url);
        const joiner = principal.url.includes('?') ? '&' : '?';
        candidates.push(`${principal.url}${joiner}expediente=${investigation.codigo}`);
    }
    candidates.push(`https://working.noticias.lat/expedientes/${investigation.codigo}/${intento}`);
    for (const candidate of candidates) {
        const exists = await Article.exists({ enlaceOriginal: candidate });
        if (!exists) return candidate;
    }
    return `https://working.noticias.lat/expedientes/${investigation.codigo}/${intento}-${Date.now()}`;
}

async function sendToProduction(investigationKey, body, actor, ip, req) {
    const investigation = await findInvestigation(investigationKey, actor);
    const reproceso = Boolean(body && body.reproceso);
    const active = await Production.findOne({ investigacionId: investigation._id, active: true });
    if (active && !reproceso) {
        throw new HttpError(409, 'Esta investigación ya fue enviada. No se manda dos veces por accidente.', 'YA_ENVIADA');
    }
    if (active && reproceso && EN_CURSO.has(active.estado)) {
        throw new HttpError(409, 'Hay un envío en curso. Esperá a que termine o falle antes de reprocesar.', 'EN_CURSO');
    }
    if (reproceso && (!body || body.confirmar !== true)) {
        throw new HttpError(400, 'El reproceso tiene que confirmarse.', 'CONFIRMACION');
    }
    const dossier = await loadDossier(investigation);
    const ia = dossier.ia;
    const faltan = listoParaEnviar(dossier);
    if (faltan.length) {
        throw new HttpError(400, `Antes de enviar falta ${faltan.join(', ')}.`, 'INCOMPLETA');
    }
    const texto = chooseText(investigation, dossier);
    if (!texto.cuerpo || texto.cuerpo.length < 80) {
        throw new HttpError(400, 'Falta texto suficiente para enviar a producción.', 'TEXTO');
    }
    const imagen = await chooseImage(dossier.archivos, req);
    if (!imagen) {
        const usable = (dossier.archivos || []).some((item) => item.tipo === 'imagen' && !item.eliminadoEn && require('../domain').derechosUsables(item.derechos));
        if (usable) {
            throw new HttpError(503, 'Hay una imagen con derechos válidos, pero falta una URL pública para que el bot la descargue. Configurá WORKING_PUBLIC_BASE_URL o abrí el panel desde el dominio público.', 'BASE_PUBLICA');
        }
        throw new HttpError(400, 'Hace falta una imagen con derechos autorizados, con licencia o con uso condicionado. Working no manda material pendiente, de solo referencia o marcado para no utilizar.', 'DERECHOS');
    }
    const intento = active ? active.intento + 1 : 1;
    const enlace = await uniqueLink(investigation, dossier.fuentes, intento);
    const publicado = await redactarPublicacion({ titulo: texto.titulo, cuerpo: texto.cuerpo });
    const fields = camposArticulo({
        investigacion: investigation,
        texto: Object.assign({}, texto, { titulo: publicado.titulo, cuerpo: publicado.cuerpo }),
        imagen,
        enlace,
        resumen: excerpt(publicado.cuerpo, 280)
    });
    if (publicado.resumen) fields.aiSummary = String(publicado.resumen).slice(0, 2000);
    if (revisarFiltroOnce(fields) && !(body && body.confirmarOnce === true)) {
        throw new HttpError(409, 'El filtro existente de la ONCE excluiría esta noticia de los bots de video. Confirmá el envío si igual querés publicarla en la web.', 'FILTRO_ONCE');
    }
    if (active && reproceso) {
        active.active = false;
        active.reemplazada = true;
        await active.save();
    }
    let production;
    try {
        production = await Production.create({
            investigacionId: investigation._id,
            active: true,
            intento,
            idempotencyKey: `${investigation.codigo}:${intento}`,
            estado: 'preparando',
            instrucciones: texto.instrucciones,
            textoEnviado: fields.articuloGenerado,
            textoOriginalHash: hashText(investigation.textoRecopilado || ''),
            fuentesSnapshot: dossier.fuentes,
            archivosSnapshot: (dossier.archivos || []).map((item) => ({
                id: item._id,
                tipo: item.tipo,
                descripcion: item.descripcion,
                derechos: item.derechos,
                autor: item.autor,
                sha256: item.sha256,
                urlExterna: item.urlExterna
            })),
            corridaIaId: ia ? ia._id : null,
            actor: actor.sub
        });
    } catch (error) {
        if (error && error.code === 11000) {
            throw new HttpError(409, 'Ya hay un envío activo para esta investigación.', 'YA_ENVIADA');
        }
        throw error;
    }
    try {
        const article = await Article.create(fields);
        const mapped = mapArticleStatus(article);
        production.articleId = article._id;
        production.estado = mapped.estado;
        production.detalle = mapped.detalle;
        production.enviadoEn = new Date();
        production.respuesta = {
            articleId: String(article._id),
            videoProcessingStatus: article.videoProcessingStatus,
            enlaceOriginal: article.enlaceOriginal,
            categoria: article.categoria,
            pais: article.pais,
            origenTexto: publicado.origen,
            nota: publicado.origen === 'reescrito'
                ? 'Se publicó una redacción nueva del título y del cuerpo. El listado de fuentes, imágenes y videos no entra en ese texto.'
                : 'La redacción no respondió. Se publicó el texto pegado, sin el listado de archivos.'
        };
        production.ultimoEstadoNotificado = mapped.estado;
        await production.save();
        investigation.estado = mapped.estado;
        investigation.prioridad = 'urgente';
        investigation.prioridadOrden = prioridadOrden('urgente');
        investigation.actualizadoPor = actor.sub;
        await investigation.save();
        await notify({
            tipo: 'enviada',
            titulo: 'Investigación enviada al bot',
            detalle: `${investigation.codigo} · ${article.titulo}`,
            investigacionId: investigation._id,
            meta: { articleId: String(article._id) }
        });
        await record({
            accion: reproceso ? 'reprocesar' : 'enviar',
            actor: actor.sub,
            entidad: 'produccion',
            entidadId: production._id,
            detalle: investigation.codigo,
            ip
        });
        return production.toObject();
    } catch (error) {
        production.active = false;
        production.estado = 'error_generacion';
        production.error = error.message || 'No se pudo crear el artículo.';
        await production.save();
        throw new HttpError(500, production.error, 'PRODUCCION');
    }
}

async function getProduction(investigationKey, actor) {
    const investigation = await findInvestigation(investigationKey, actor);
    const items = await Production.find({ investigacionId: investigation._id }).sort({ createdAt: -1 }).lean();
    return { items, activa: items.find((item) => item.active) || null };
}

async function refreshLinked(limit) {
    const active = await Production.find({
        active: true,
        articleId: { $ne: null },
        estado: { $nin: ['publicado', 'cancelado'] }
    }).sort({ updatedAt: 1 }).limit(limit || 40);
    let changes = 0;
    for (const production of active) {
        const article = await Article.findById(production.articleId)
            .select('videoProcessingStatus youtubeId videoUrl titulo escenasJSON updatedAt')
            .lean();
        if (!article) continue;
        const mapped = mapArticleStatus(article);
        const previous = production.estado;
        if (previous === mapped.estado && production.youtubeId === (mapped.youtubeId || '') && production.rutaArchivo === (mapped.videoUrl || '')) {
            continue;
        }
        production.estado = mapped.estado;
        production.detalle = mapped.detalle;
        production.error = mapped.error || '';
        if (mapped.videoUrl) production.rutaArchivo = mapped.videoUrl;
        if (mapped.youtubeId) production.youtubeId = mapped.youtubeId;
        if (mapped.estado === 'video_generado' && !production.generadoEn) production.generadoEn = new Date();
        if (mapped.estado === 'publicado' && !production.publicadoEn) production.publicadoEn = new Date();
        await production.save();
        const { Investigation } = require('../models');
        await Investigation.updateOne({ _id: production.investigacionId }, { $set: { estado: mapped.estado } });
        if (production.ultimoEstadoNotificado !== mapped.estado) {
            production.ultimoEstadoNotificado = mapped.estado;
            await production.save();
            await notifyTransition(production, mapped, article);
        }
        if (mapped.youtubeId) await ensureLink(production, mapped.youtubeId);
        changes += 1;
    }
    await markStale();
    return { actualizadas: changes };
}

async function notifyTransition(production, mapped, article) {
    const tipo = mapped.estado === 'error_generacion'
        ? 'error_generacion'
        : mapped.estado === 'publicado'
            ? 'publicado'
            : mapped.estado === 'video_generado'
                ? 'video_generado'
                : mapped.estado === 'procesando' || mapped.estado === 'en_cola'
                    ? 'en_produccion'
                    : '';
    if (!tipo) return;
    const titulos = {
        error_generacion: 'Falló la generación de un video',
        publicado: 'Se publicó un video',
        video_generado: 'Se generó un video',
        en_produccion: 'Una noticia entró en producción'
    };
    await notify({
        tipo,
        titulo: titulos[tipo],
        detalle: `${article.titulo || production.articleId}. ${mapped.detalle || mapped.error || ''} Estado: ${nombreEstado(mapped.estado)}`,
        investigacionId: production.investigacionId,
        meta: { articleId: String(production.articleId), youtubeId: mapped.youtubeId || '' }
    });
}

async function ensureLink(production, youtubeId) {
    const exists = await YoutubeLink.findOne({ investigacionId: production.investigacionId, videoId: youtubeId });
    if (exists) {
        if (!exists.produccionId) {
            exists.produccionId = production._id;
            await exists.save();
        }
        return exists;
    }
    return YoutubeLink.create({
        investigacionId: production.investigacionId,
        produccionId: production._id,
        videoId: youtubeId,
        url: `https://www.youtube.com/watch?v=${youtubeId}`,
        manual: false,
        naturalezaIngreso: 'no_disponible'
    });
}

async function markStale() {
    const hours = Number(process.env.WORKING_STALE_HOURS) || 6;
    const limit = new Date(Date.now() - hours * 60 * 60 * 1000);
    const stale = await Production.find({
        active: true,
        estado: { $in: ['enviada', 'en_cola', 'procesando'] },
        enviadoEn: { $lt: limit },
        $or: [{ alertaEstancadaEn: null }, { alertaEstancadaEn: { $lt: new Date(Date.now() - 12 * 60 * 60 * 1000) } }]
    }).limit(20);
    for (const production of stale) {
        production.alertaEstancadaEn = new Date();
        await production.save();
        await notify({
            tipo: 'estancada',
            titulo: 'Una investigación lleva demasiado tiempo sin avanzar',
            detalle: `Sigue en ${nombreEstado(production.estado)} desde el envío.`,
            investigacionId: production.investigacionId
        });
    }
}

module.exports = {
    sendToProduction,
    getProduction,
    refreshLinked,
    chooseText,
    chooseImage,
    redactarPublicacion,
    setRedactorForTests
};
