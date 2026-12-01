// Material original de una carga manual. No toca el guion de las noticias que llegan por la API.

const TIPOS_ESCENA = new Set(['intro', 'body', 'pexels', 'mapa', 'ad_video', 'ad_mencion']);

const TEXTO_IMAGEN = 'Esta imagen muestra el material original de la cobertura y acompaña el relato con lo que se ve en el lugar de los hechos.';
const TEXTO_COMPLETO = 'Ahora vemos el video completo, tal como fue cargado, para mostrar lo que ocurrió sin cortar el registro original.';
const TEXTO_FRAGMENTO = 'En este tramo se ve un fragmento del video original, el momento que la redacción marcó para acompañar la noticia.';

function esCargaManual(article) {
    return Number(article && article.prioridadCola) === 1;
}

function usoDesdeDescripcion(texto) {
    const t = String(texto || '').toLowerCase();
    if (/video completo|el video entero|nota completa|sin cortar|dej(a|á)(r|mos)? el video|mostrar el video completo|se ve completo|completo de la nota/.test(t)) {
        return 'completo';
    }
    return 'fragmento';
}

function usoDe(item) {
    if (item && item.referencia) return 'referencia';
    if (item && item.uso === 'completo') return 'completo';
    return usoDesdeDescripcion(item && item.descripcion);
}

function bloqueMaterial(material) {
    const lista = (Array.isArray(material) ? material : []).filter((item) => item && (item.url || item.descripcion));
    if (!lista.length) return '';
    const filas = lista.slice(0, 20).map((item, index) => {
        const desc = String(item.descripcion || '').replace(/\s+/g, ' ').trim().slice(0, 400);
        return `${index + 1}. tipo=${item.tipo || 'archivo'}; uso_sugerido=${usoDe(item)}; sin_sonido=${item.sinSonido ? 'si' : 'no'}; referencia=${item.referencia ? 'si' : 'no'}; url=${item.url || ''}; descripcion=${desc}`;
    });
    return `
EXCEPCIÓN PARA ESTA NOTICIA MANUAL. TRAE EL MATERIAL ORIGINAL QUE CARGÓ LA REDACCIÓN.
Estas variables extra están permitidas, además del diccionario, y solo en escenas de la noticia: "material_url", "material_tipo", "material_uso", "material_descripcion", "video_url", "audio_url", "sin_sonido".
El "type" sigue siendo uno de la lista. Nunca inventes un type nuevo. Nunca pongas la URL de un video en "image_url".
Cada imagen y cada video con referencia=no tiene que aparecer en al menos una escena.
- Imagen: escena "type": "body", "image_url" y "material_url" con esa URL, "material_tipo": "imagen", "material_uso" según la descripción y "material_descripcion" con la descripción.
- Video: escena "type": "body" con "image_url" de una imagen real de esta noticia. Agregá "video_url" con la URL del video, "material_tipo": "video", "material_uso": "completo" o "fragmento", "sin_sonido" y "material_descripcion". Si la descripción dice que es el video completo, el locutor dice, con naturalidad, que ahora se ve el video completo. Si es un fragmento, el locutor cuenta ese tramo.
- Audio: no armes una escena muda. Poné "audio_url" en una escena normal y usá la descripción en lo que se dice.
- referencia=si es contexto. No la descargues ni la pongas como archivo.
- No inventes URLs. El campo "text" es solo lo que se dice, nunca estas reglas.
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
    const usadas = new Set();
    const principal = String(imagenPrincipal || '');
    const primeraImagen = (lista.find((item) => item.tipo === 'imagen' && item.url && !item.referencia) || {}).url || '';
    const imagenFallback = principal || primeraImagen;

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
        const conocido = porUrl.get(escena.video_url) || porUrl.get(escena.material_url) || porUrl.get(escena.audio_url) || porUrl.get(escena.image_url);
        if (escena.video_url && (!conocido || conocido.referencia || conocido.tipo !== 'video')) delete escena.video_url;
        if (escena.audio_url && (!(porUrl.get(escena.audio_url)) || porUrl.get(escena.audio_url).tipo !== 'audio')) delete escena.audio_url;
        if (!TIPOS_ESCENA.has(escena.type)) {
            escena.type = 'body';
            if (!escena.image_url) escena.image_url = imagenFallback;
        }
        const item = porUrl.get(escena.video_url) || porUrl.get(escena.audio_url) || porUrl.get(escena.image_url);
        if (!item || item.referencia || !item.url) continue;
        usadas.add(item.url);
        if (item.tipo === 'video' && escena.video_url === item.url) {
            if (escena.type !== 'ad_video' && escena.type !== 'ad_mencion') escena.type = 'body';
            if (!escena.image_url || videos.has(escena.image_url)) escena.image_url = imagenFallback;
            escena.material_tipo = 'video';
            escena.material_url = item.url;
            escena.material_uso = escena.material_uso === 'completo' || escena.material_uso === 'fragmento'
                ? escena.material_uso
                : usoDe(item);
            escena.material_descripcion = String(item.descripcion || '').slice(0, 400);
            escena.sin_sonido = Boolean(item.sinSonido);
            const foto = porUrl.get(escena.image_url);
            if (foto && foto.tipo === 'imagen' && !foto.referencia) usadas.add(foto.url);
        } else if (item.tipo === 'imagen' && escena.image_url === item.url) {
            escena.material_tipo = 'imagen';
            escena.material_url = item.url;
            escena.material_uso = escena.material_uso === 'completo' ? 'completo' : 'fragmento';
            escena.material_descripcion = String(item.descripcion || '').slice(0, 400);
        } else if (item.tipo === 'audio' && escena.audio_url === item.url) {
            escena.material_tipo = escena.material_tipo || 'audio';
            escena.material_descripcion = escena.material_descripcion || String(item.descripcion || '').slice(0, 400);
        }
    }

    for (const item of lista) {
        if (!item.url || item.referencia || usadas.has(item.url)) continue;
        if (item.tipo === 'imagen') {
            payload.scenes.push(escenaBody(item.url, {
                text: TEXTO_IMAGEN,
                material_url: item.url,
                material_tipo: 'imagen',
                material_uso: 'fragmento',
                material_descripcion: String(item.descripcion || '').slice(0, 400)
            }));
            usadas.add(item.url);
        } else if (item.tipo === 'video' && imagenFallback) {
            const uso = usoDe(item);
            payload.scenes.push(escenaBody(imagenFallback, {
                text: uso === 'completo' ? TEXTO_COMPLETO : TEXTO_FRAGMENTO,
                video_url: item.url,
                material_url: item.url,
                material_tipo: 'video',
                material_uso: uso,
                material_descripcion: String(item.descripcion || '').slice(0, 400),
                sin_sonido: Boolean(item.sinSonido)
            }));
            usadas.add(item.url);
        } else if (item.tipo === 'audio') {
            const destino = payload.scenes.find((escena) => escena && (escena.type === 'body' || escena.type === 'intro') && !escena.audio_url);
            if (destino) {
                destino.audio_url = item.url;
                destino.material_descripcion = destino.material_descripcion || String(item.descripcion || '').slice(0, 400);
                usadas.add(item.url);
            }
        }
    }

    payload.material_original = lista.map((item) => ({
        tipo: item.tipo || '',
        url: item.url || '',
        descripcion: String(item.descripcion || '').slice(0, 400),
        uso: usoDe(item),
        sin_sonido: Boolean(item.sinSonido),
        referencia: Boolean(item.referencia)
    }));
    return payload;
}

module.exports = {
    esCargaManual,
    usoDesdeDescripcion,
    bloqueMaterial,
    integrarMaterial,
    TEXTO_IMAGEN,
    TEXTO_COMPLETO,
    TEXTO_FRAGMENTO
};
