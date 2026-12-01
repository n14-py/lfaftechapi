// Material original de una carga manual. No toca el guion de las noticias que llegan por la API.

const TIPOS_ESCENA = new Set(['intro', 'body', 'pexels', 'mapa', 'ad_video', 'ad_mencion']);
const PARAR = new Set(['para', 'como', 'esta', 'este', 'esto', 'desde', 'sobre', 'entre', 'donde', 'cuando', 'porque', 'tiene', 'haber', 'sido', 'son', 'las', 'los', 'una', 'uno', 'del', 'que', 'con', 'por', 'sus', 'ella', 'ellos', 'todo', 'toda', 'muy', 'mas', 'pero', 'ante', 'tras', 'sin', 'hay', 'imagen', 'video', 'material', 'original', 'nota', 'escena', 'aca', 'aqui', 'donde', 'despues', 'mientras', 'sigue', 'este', 'esta']);

function esCargaManual(article) {
    return Number(article && article.prioridadCola) === 1;
}

function usoDesdeDescripcion(texto) {
    const t = String(texto || '').toLowerCase();
    if (/material de apoyo|solo apoyo|sin sonido|sin audio|en silencio|de fondo|mientras narra/.test(t)) return 'fragmento';
    if (/video completo|el video entero|nota completa|sin cortar|dej(a|á)(r|mos)? el video|mostrar el video completo|se ve completo|completo de la nota|confes|que se escuche|se escucha|que se oiga|audio original|con su audio|con el audio|con audio|reproducir completo|reproducilo|testimonio|declar|lo que le suced|lo que le pas/.test(t)) {
        return 'completo';
    }
    return 'fragmento';
}

function usoDe(item) {
    if (!item || item.referencia) return 'referencia';
    if (item.reproducirCompleto) return 'completo';
    if (item.uso === 'completo') return 'completo';
    return usoDesdeDescripcion(item.descripcion);
}

function silencioDe(item) {
    if (!item || item.tipo !== 'video' || item.referencia) return false;
    if (item.reproducirCompleto) return false;
    if (item.sinSonido) return true;
    return usoDe(item) !== 'completo';
}

function normalizar(texto) {
    return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function tokens(texto) {
    return normalizar(texto).split(/[^a-z0-9]+/).filter((palabra) => palabra.length > 3 && !PARAR.has(palabra));
}

function tokensCompartidos(a, b) {
    const unos = new Set(tokens(a));
    let n = 0;
    for (const palabra of tokens(b)) if (unos.has(palabra)) n += 1;
    return n;
}

function esFraseGenerica(texto) {
    return /material original de la cobertura|lugar de los hechos|fragmento del video original|tal como fue cargado|esta imagen muestra/.test(normalizar(texto));
}

function limitarPalabras(frase, min, max) {
    const apoyo = ['según', 'el', 'registro', 'que', 'la', 'redacción', 'marcó', 'para', 'este', 'tramo', 'de', 'la', 'nota'];
    let partes = String(frase || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    let i = 0;
    while (partes.length < min && i < 40) {
        partes.push(apoyo[i % apoyo.length]);
        i += 1;
    }
    if (partes.length > max) partes = partes.slice(0, max);
    return partes.join(' ');
}

function relatoMaterial(item) {
    const corto = String(item && item.descripcion || '').replace(/\s+/g, ' ').trim().replace(/[.]+$/g, '').split(/\s+/).slice(0, 12).join(' ');
    const uso = usoDe(item);
    let base;
    if (item && item.tipo === 'video' && uso === 'completo') {
        base = `Acá te dejo el video con su audio original, donde ${corto}, y después seguimos con la nota.`;
    } else if (item && item.tipo === 'video') {
        base = `Mientras sigue el relato de esta parte, y sin el audio de ese archivo, se ve ${corto}.`;
    } else if (item && item.tipo === 'audio') {
        base = `En este tramo se escucha el audio original en el que ${corto}.`;
    } else {
        base = `En este momento de la nota se ve ${corto}.`;
    }
    return limitarPalabras(base, 19, 24);
}

function bloqueMaterial(material) {
    const lista = (Array.isArray(material) ? material : []).filter((item) => item && (item.url || item.descripcion));
    if (!lista.length) return '';
    const filas = lista.slice(0, 20).map((item, index) => {
        const desc = String(item.descripcion || '').replace(/\s+/g, ' ').trim().slice(0, 400);
        const uso = usoDe(item);
        return `${index + 1}. tipo=${item.tipo || 'archivo'}; uso_sugerido=${uso}; sin_sonido=${silencioDe(item) ? 'si' : 'no'}; referencia=${item.referencia ? 'si' : 'no'}; url=${item.url || ''}; descripcion=${desc}`;
    });
    return `
ESTA NOTICIA ES MANUAL Y TRAE EL MATERIAL ORIGINAL. LA REGLA DE USAR SIEMPRE LA IMAGEN PRINCIPAL NO MANDA ACÁ.
Cada archivo entra en la escena en la que el locutor está contando lo que esa descripción muestra. Si la descripción habla de una persona, esa imagen aparece cuando el relato llega a esa persona. Si habla de un lugar, de un hecho o de un momento, aparece ahí. Prohibido repetir la misma foto en todo el video. Prohibido amontonar las imágenes al final. Prohibido repetir la misma frase en dos escenas.
El campo text es lo que se dice, distinto en cada escena, entre 19 y 24 palabras, y nombra lo concreto de esa descripción. Nunca escribas "esta imagen muestra el material original" ni "lugar de los hechos".
- Imagen con referencia=no: escena "type" body, "image_url" y "material_url" con esa url, "material_tipo" imagen y "material_descripcion" con la descripción.
- Video con uso_sugerido=completo: una sola escena, en el momento que corresponde. El locutor entrega ese video con palabras de la descripción y dice que ahora se ve y se escucha. "video_url" con la url, "material_uso" completo, "sin_sonido" false. "image_url" es una imagen de la noticia, nunca la url del video.
- Video con uso_sugerido=fragmento: es apoyo visual. "sin_sonido" true. El locutor sigue narrando ese momento. "video_url", "material_uso" fragmento y "material_descripcion".
- Audio: "audio_url" en la escena de ese momento. No armes una escena muda.
- referencia=si: es contexto. No la descargues ni la pongas como archivo.
No inventes URLs. El type sigue siendo intro, body, pexels, mapa, ad_video o ad_mencion.
MATERIAL:
${filas.join('\n')}
`;
}

function escenaBody(imageUrl, extra) {
    return Object.assign({
        type: 'body',
        image_url: imageUrl,
        layout_category: 'sin_presentador',
        voice: 'hombre_1',
        bgm_mood: 'analisis',
        sfx_type: 'transiciones'
    }, extra);
}

function mejorIndice(scenes, item) {
    let mejor = -1;
    let cantidad = 0;
    scenes.forEach((escena, indice) => {
        if (!escena || escena.type === 'ad_video' || escena.type === 'ad_mencion' || escena.type === 'intro') return;
        const compartidas = tokensCompartidos(escena.text, item.descripcion);
        if (compartidas > cantidad) {
            cantidad = compartidas;
            mejor = indice;
        }
    });
    return cantidad > 0 ? mejor : -1;
}

function indiceReparto(scenes, orden, total) {
    const libres = [];
    scenes.forEach((escena, indice) => {
        if (escena && escena.type !== 'ad_video' && escena.type !== 'ad_mencion' && escena.type !== 'intro') libres.push(indice);
    });
    if (!libres.length) return Math.max(0, scenes.length - 1);
    const pos = Math.min(libres.length - 1, Math.floor(((orden + 0.5) * libres.length) / Math.max(total, 1)));
    return libres[pos];
}

function sellarImagen(escena, item) {
    escena.image_url = item.url;
    escena.material_tipo = escena.material_tipo === 'video' ? escena.material_tipo : 'imagen';
    escena.material_url = escena.material_url || item.url;
    if (escena.material_tipo === 'imagen') {
        escena.material_uso = 'fragmento';
        escena.material_descripcion = String(item.descripcion || '').slice(0, 400);
    }
    if (esFraseGenerica(escena.text)) escena.text = relatoMaterial(item);
}

function sellarVideo(escena, item, imagenFallback) {
    const uso = usoDe(item);
    if (escena.type !== 'ad_video' && escena.type !== 'ad_mencion') escena.type = 'body';
    if (!escena.image_url || escena.image_url === item.url) escena.image_url = imagenFallback;
    escena.video_url = item.url;
    escena.material_tipo = 'video';
    escena.material_url = item.url;
    escena.material_uso = uso === 'completo' ? 'completo' : 'fragmento';
    escena.material_descripcion = String(item.descripcion || '').slice(0, 400);
    escena.sin_sonido = silencioDe(item);
    if (uso === 'completo' || esFraseGenerica(escena.text)) escena.text = relatoMaterial(item);
}

function integrarMaterial(payload, material, imagenPrincipal) {
    if (!payload || typeof payload !== 'object') return payload;
    const lista = (Array.isArray(material) ? material : []).filter((item) => item && (item.url || item.descripcion));
    if (!lista.length) return payload;
    if (!Array.isArray(payload.scenes)) payload.scenes = [];

    const porUrl = new Map();
    for (const item of lista) {
        if (item.url) porUrl.set(item.url, item);
    }
    const videos = new Set(lista.filter((item) => item.tipo === 'video' && item.url && !item.referencia).map((item) => item.url));
    const principal = String(imagenPrincipal || '');
    const primeraImagen = (lista.find((item) => item.tipo === 'imagen' && item.url && !item.referencia) || {}).url || '';
    const imagenFallback = principal || primeraImagen;
    const usadas = new Set();

    const escenas = [];
    for (const escena of payload.scenes) {
        if (!escena || typeof escena !== 'object') continue;
        if (escena.image_url && videos.has(escena.image_url)) {
            escena.video_url = escena.image_url;
            escena.image_url = imagenFallback || escena.image_url;
        }
        const señalado = porUrl.get(escena.material_url);
        if (!escena.video_url && señalado && señalado.tipo === 'video' && !señalado.referencia) {
            escena.video_url = escena.material_url;
        }
        if (escena.video_url && (!porUrl.get(escena.video_url) || porUrl.get(escena.video_url).tipo !== 'video' || porUrl.get(escena.video_url).referencia)) {
            delete escena.video_url;
        }
        if (escena.audio_url && (!porUrl.get(escena.audio_url) || porUrl.get(escena.audio_url).tipo !== 'audio')) {
            delete escena.audio_url;
        }
        if (!TIPOS_ESCENA.has(escena.type)) {
            escena.type = 'body';
            if (!escena.image_url) escena.image_url = imagenFallback;
        }
        if (esFraseGenerica(escena.text)) continue;
        const video = porUrl.get(escena.video_url);
        const audio = porUrl.get(escena.audio_url);
        const imagen = porUrl.get(escena.image_url);
        if (video && !video.referencia) {
            sellarVideo(escena, video, imagenFallback);
            usadas.add(video.url);
            if (imagen && imagen.tipo === 'imagen' && !imagen.referencia) usadas.add(imagen.url);
        } else if (imagen && imagen.tipo === 'imagen' && !imagen.referencia) {
            sellarImagen(escena, imagen);
            usadas.add(imagen.url);
        }
        if (audio && audio.tipo === 'audio') {
            escena.audio_url = audio.url;
            escena.material_descripcion = escena.material_descripcion || String(audio.descripcion || '').slice(0, 400);
            usadas.add(audio.url);
        }
        escenas.push(escena);
    }
    payload.scenes = escenas;

    const pendientes = lista.filter((item) => item.url && !item.referencia && !usadas.has(item.url) && (item.tipo === 'imagen' || item.tipo === 'video' || item.tipo === 'audio'));
    pendientes.forEach((item, orden) => {
        const afin = mejorIndice(payload.scenes, item);
        const destino = afin >= 0 ? afin : indiceReparto(payload.scenes, orden, pendientes.length);
        const escena = payload.scenes[destino];
        if (item.tipo === 'audio') {
            const ancla = (escena && escena.type !== 'intro' && !escena.audio_url) ? escena : payload.scenes.find((candidata) => candidata && candidata.type === 'body' && !candidata.audio_url);
            if (ancla) {
                ancla.audio_url = item.url;
                ancla.material_descripcion = ancla.material_descripcion || String(item.descripcion || '').slice(0, 400);
                usadas.add(item.url);
            }
            return;
        }
        const imagenOcupada = escena && porUrl.get(escena.image_url) && porUrl.get(escena.image_url).tipo === 'imagen';
        const videoOcupado = escena && escena.video_url;
        if (item.tipo === 'imagen' && escena && escena.type !== 'intro' && !imagenOcupada) {
            sellarImagen(escena, item);
            usadas.add(item.url);
            return;
        }
        if (item.tipo === 'video' && escena && escena.type !== 'intro' && !videoOcupado && imagenFallback) {
            sellarVideo(escena, item, imagenFallback);
            usadas.add(item.url);
            return;
        }
        const nueva = item.tipo === 'video'
            ? escenaBody(imagenFallback, {
                text: relatoMaterial(item),
                video_url: item.url,
                material_url: item.url,
                material_tipo: 'video',
                material_uso: usoDe(item) === 'completo' ? 'completo' : 'fragmento',
                material_descripcion: String(item.descripcion || '').slice(0, 400),
                sin_sonido: silencioDe(item)
            })
            : escenaBody(item.url, {
                text: relatoMaterial(item),
                material_url: item.url,
                material_tipo: 'imagen',
                material_uso: 'fragmento',
                material_descripcion: String(item.descripcion || '').slice(0, 400)
            });
        const lugar = Math.min(payload.scenes.length, destino + 1);
        payload.scenes.splice(lugar, 0, nueva);
        usadas.add(item.url);
    });

    payload.material_original = lista.map((item) => ({
        tipo: item.tipo || '',
        url: item.url || '',
        descripcion: String(item.descripcion || '').slice(0, 400),
        uso: usoDe(item),
        sin_sonido: silencioDe(item),
        referencia: Boolean(item.referencia)
    }));
    return payload;
}

module.exports = {
    esCargaManual,
    usoDesdeDescripcion,
    usoDe,
    silencioDe,
    bloqueMaterial,
    integrarMaterial,
    relatoMaterial,
    esFraseGenerica
};
