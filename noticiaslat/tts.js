const { words } = require('./text');

function splitNarration(text, count) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!count) return [];
    const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sentences.length >= count) {
        const size = Math.ceil(sentences.length / count);
        return Array.from({ length: count }, (_, index) => sentences.slice(index * size, (index + 1) * size).join(' ')).filter(Boolean);
    }
    const parts = words(clean);
    const size = Math.max(1, Math.ceil(parts.length / count));
    return Array.from({ length: count }, (_, index) => parts.slice(index * size, (index + 1) * size).join(' ')).filter(Boolean);
}

function buildPackage(input) {
    const assets = (input.assets || []).filter((asset) => !asset.linkOnly && asset.rightsStatus !== 'do_not_use' && !asset.superseded);
    const narration = String(input.narration || input.body || '').trim();
    const fragments = splitNarration(narration, assets.length);
    const scenes = assets.map((asset, index) => {
        const illustrative = Boolean(asset.illustrative || asset.archive);
        return {
            orden: index + 1,
            asset_id: String(asset.assetId || asset._id || ''),
            tipo: asset.type,
            archivo: asset.filename,
            r2_key: asset.r2Key || '',
            url: asset.publicUrl || '',
            descripcion: asset.description,
            fragmento_narracion: fragments[index] || '',
            indicacion_visual: illustrative
                ? 'Usar como material ilustrativo o de archivo. No presentarlo como el registro del momento.'
                : (asset.locationVerified
                    ? 'El material está ubicado por la investigación. Se puede mostrar junto con el tramo correspondiente.'
                    : 'Mostrar el material junto con su descripción. No afirmar el instante exacto si no está verificado.'),
            efecto_sugerido: asset.type === 'video' ? 'reproducir' : 'ken_burns',
            transicion: index === 0 ? 'corte' : (asset.type === 'video' ? 'corte' : 'fundido'),
            subtitulos: fragments[index] || '',
            ilustrativa: illustrative,
            archivo_de_archivo: Boolean(asset.archive),
            procedencia: {
                source_url: asset.sourceUrl || '',
                source_name: asset.sourceName || '',
                rights_status: asset.rightsStatus || 'pending_verification',
                location: asset.location || '',
                location_verified: Boolean(asset.locationVerified)
            }
        };
    });
    return {
        version: 1,
        generator: 'noticiaslat-2',
        news_id: input.code,
        article_id: input.articleId ? String(input.articleId) : '',
        titulo: input.title,
        narracion: narration,
        duracion_objetivo_seg: 180,
        pais: input.country || '',
        categoria: input.category || '',
        publicado_en: input.publishedAt || null,
        omitir_youtube: Boolean(input.omitirYoutube),
        escenas: scenes,
        fuentes: input.sources || [],
        notas: [
            'Paquete de entrada para TTS-FMPEG 2.0. Esta versión no llama a ese sistema.',
            'Cada escena apunta a un archivo concreto cuando el material existe en R2.'
        ]
    };
}

module.exports = { splitNarration, buildPackage };
