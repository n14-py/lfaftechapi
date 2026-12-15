// Archivo: lfaftechapi/controllers/syncController.js
// --- VERSIÓN: ULTIMATE (APIs Originales + Buffer Inteligente + Gestión de Zombies + Multi-Bot) ---

const axios = require('axios');
const Article = require('../models/article');
const Ad = require('../models/ad');
// Importamos el cliente Gemini Rotativo (asegurate de haber actualizado geminiClient.js)
const { generateArticleContent, generateVideoScenesJSON, generateSummaryWithGemini } = require('../utils/geminiClient');
const { isOnceNews } = require('../utils/onceFilter');
const { esCargaManual } = require('../utils/materialEscenas');
const { legacyEditorialEnabled } = require('../noticiaslat/mode');
const { VIDEO_POLL_MS, freeBotUrls } = require('../utils/longVideoBots');
// ============================================================================
// ⚙️ 1. CONFIGURACIÓN DE LA FLOTA DE BOTS (VIDEO WORKERS) 
// ============================================================================
const VIDEO_BOT_URLS = [
    "http://185.190.140.189:3001",
    "http://169.58.190.226:3001",
    "http://169.58.190.226:3002"
    
];

// Clave para comunicar con los bots (si la usan)
const VIDEO_BOT_KEY = process.env.ADMIN_API_KEY || "123456"; 

// Índice para rotar entre los bots
let currentBotIndex = 0;

// ============================================================================
// ⚙️ 2. CONFIGURACIÓN DE LÍMITES Y BUFFER (EL CEREBRO)
// ============================================================================

// Límite de noticias por país al buscar en las APIs
const MAX_ARTICLES_PER_COUNTRY = 10;

// TIEMPO ZOMBIE: Si un video lleva 30 mins "haciéndose", asumimos que murió.
const TIMEOUT_ZOMBIES_MINUTES = 30;

// BUFFER SIZE: La clave de todo. 
// Si hay más de 15 noticias esperando video, NO buscamos más noticias ni gastamos Gemini.
const BUFFER_SIZE_LIMIT = 15;

// Variables de estado del sistema
let isNewsWorkerRunning = false;
let isFetchWorkerRunning = false;
let isQuotaExhausted = false; // Interruptor de emergencia global
let globalArticleQueue = []; // Cola en memoria temporal

// ============================================================================
// ⚙️ 3. CLAVES Y PAÍSES (TU LÓGICA ORIGINAL RESTAURADA)
// ============================================================================

// Mapeo de nombres de países a códigos ISO
const paisNewsDataMap = {
    "argentina": "ar", "bolivia": "bo", "brazil": "br", "chile": "cl", 
    "colombia": "co", "costa rica": "cr", "cuba": "cu", "ecuador": "ec", 
    "el salvador": "sv", "guatemala": "gt", "honduras": "hn", "mexico": "mx", 
    "nicaragua": "ni", "panama": "pa", "paraguay": "py", "peru": "pe", 
    "dominican republic": "do", "uruguay": "uy", "venezuela": "ve"
};

const PAISES_NEWSDATA = [
    "ar", "bo", "br", "cl", "co", "cr", "cu", "ec", "sv", 
    "gt", "hn", "mx", "ni", "pa", "py", "pe", "do", "uy", "ve"
];

const PAISES_GNEWS = [
    "ar", "br", "cl", "co", "ec", "mx", "pe", "py", "uy", "ve"
];

// Rotación de Claves para las APIs de Noticias (GNews / NewsData)
const gnewsKeys = [
    process.env.GNEWS_API_KEY, process.env.GNEWS_API_KEY_2, process.env.GNEWS_API_KEY_3, process.env.GNEWS_API_KEY_4
].filter(Boolean);

const newsDataKeys = [
    process.env.NEWSDATA_API_KEY, process.env.NEWSDATA_API_KEY_2, process.env.NEWSDATA_API_KEY_3, process.env.NEWSDATA_API_KEY_4
].filter(Boolean);

let currentGNewsKeyIndex = 0;
let currentNewsDataKeyIndex = 0;

// Utilidad para esperar
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// ============================================================================
// 🛠️ 4. HERRAMIENTAS DE MANTENIMIENTO (ZOMBIES & PING)
// ============================================================================

// Función llamada externamente si YouTube da error de cuota
exports.reportQuotaLimitReached = () => {
    if (!isQuotaExhausted) {
        isQuotaExhausted = true;
        console.error("🚨 [SEGURIDAD] Se detectó CUOTA AGOTADA en YouTube.");
        console.error("🛑 [SEGURIDAD] Sistema PAUSADO para proteger recursos.");
    }
};

// Limpiador de Zombies: Libera noticias atrapadas por bots caídos
async function _resetStuckVideos(forceAll = false) {
    try {
        let filtro = { videoProcessingStatus: 'processing' };
        
        if (!forceAll) {
            // Solo liberar las que llevan más de X minutos
            const timeLimit = new Date(Date.now() - TIMEOUT_ZOMBIES_MINUTES * 60 * 1000);
            filtro.updatedAt = { $lt: timeLimit };
        }

        const result = await Article.updateMany(
            filtro,
            { $set: { videoProcessingStatus: 'pending' } } 
        );

        if (result.modifiedCount > 0) {
            console.log(`[ZOMBIE CLEANER] 🧟 Se liberaron ${result.modifiedCount} videos que estaban colgados.`);
        }
    } catch (e) {
        console.error(`[ZOMBIE CLEANER] Error: ${e.message}`);
    }
}

// ============================================================================
// 📥 5. EL RECOLECTOR (FETCH WORKER - TUS APIS ORIGINALES)
// ============================================================================

const runNewsAPIFetch = async () => {
    if (isFetchWorkerRunning) return;
    if (isQuotaExhausted) {
        console.log("(Recolector) ⏸️ Sistema en pausa global.");
        return;
    }

    isFetchWorkerRunning = true;
    currentGNewsKeyIndex = 0;
    currentNewsDataKeyIndex = 0;

    try {
        console.log(`(Recolector) 📥 Buscando noticias frescas en APIs externas...`);
        let articulosCrudos = []; 
        
        // --- A. NEWSDATA.IO (Con Rotación) ---
        // Mezclamos países para no siempre empezar por Argentina
        const paisesNewsDataRandom = [...PAISES_NEWSDATA].sort(() => Math.random() - 0.5);
        
        for (const pais of paisesNewsDataRandom) {
            // Si ya tenemos suficientes en cola, paramos de buscar para ahorrar API
            if (articulosCrudos.length >= 10) break;

            let success = false;
            let attempts = 0;
            while (!success && attempts < newsDataKeys.length) {
                try {
                    const currentKey = newsDataKeys[currentNewsDataKeyIndex];
                    if (!currentKey) break;

                    const urlNewsData = `https://newsdata.io/api/1/news?apikey=${currentKey}&country=${pais}&language=es,pt&size=5`; // Bajé size a 5 para ahorrar
                    const response = await axios.get(urlNewsData);
                    
                    if (response.data.results) {
                        response.data.results.forEach(article => {
                            if (!article.title || !article.link || !article.image_url) return;
                            const paisNombreCompleto = article.country ? article.country[0] : 'unknown';
                            const paisCodigo = paisNewsDataMap[paisNombreCompleto.toLowerCase()] || paisNombreCompleto;
                            articulosCrudos.push({
                                title: article.title,
                                description: article.description || 'Sin descripción.',
                                image: article.image_url,
                                source: { name: article.source_id || 'Fuente Desconocida' },
                                url: article.link,
                                publishedAt: article.pubDate,
                                paisLocal: paisCodigo
                            });
                        });
                    }
                    success = true; 
                } catch (e) {
                    const status = e.response?.status;
                    if (status === 429 || status === 401 || status === 403) {
                        console.warn(`[NewsData] Key agotada. Rotando...`);
                        currentNewsDataKeyIndex = (currentNewsDataKeyIndex + 1) % newsDataKeys.length;
                        attempts++;
                        await sleep(1000); 
                    } else { break; }
                }
            } 
            await sleep(1000); // Pausa para no saturar
        }

        // --- B. GNEWS (Con Rotación) ---
        const paisesGNewsRandom = [...PAISES_GNEWS].sort(() => Math.random() - 0.5);

        for (const pais of paisesGNewsRandom) {
            if (articulosCrudos.length >= 15) break; // Límite de recolección por ciclo

            let success = false;
            let attempts = 0;
            while (!success && attempts < gnewsKeys.length) {
                try {
                    const currentKey = gnewsKeys[currentGNewsKeyIndex];
                    if (!currentKey) break;

                    const urlGNews = `https://gnews.io/api/v4/top-headlines?country=${pais}&lang=es&max=5&apikey=${currentKey}`;
                    const response = await axios.get(urlGNews);
                    
                    if (response.data.articles) {
                        response.data.articles.forEach(article => {
                            if (!article.title || !article.url || !article.image) return; 
                            articulosCrudos.push({ 
                                title: article.title,
                                description: article.description || '',
                                image: article.image,
                                source: { name: article.source.name || 'GNews' },
                                url: article.url,
                                publishedAt: article.publishedAt,
                                paisLocal: pais 
                            });
                        });
                    }
                    success = true; 
                } catch (e) {
                    const status = e.response?.status;
                    if (status === 429 || status === 403 || status === 401) {
                        console.warn(`[GNews] Key agotada. Rotando...`);
                        currentGNewsKeyIndex = (currentGNewsKeyIndex + 1) % gnewsKeys.length; 
                        attempts++;
                        await sleep(1000); 
                    } else { break; }
                }
            }
            await sleep(1000); 
        }

        // --- C. FILTRADO DE DUPLICADOS ---
        const urlsRecibidas = articulosCrudos.map(article => article.url);
        // Buscamos si ya existen en la BD
        const articulosExistentesDB = await Article.find({ enlaceOriginal: { $in: urlsRecibidas } }).select('enlaceOriginal');
        const urlsExistentesDB = new Set(articulosExistentesDB.map(a => a.enlaceOriginal));
        
        // Buscamos si ya existen en la cola en memoria
        const urlsEnFila = new Set(globalArticleQueue.map(a => a.url));

        const articulosNuevos = articulosCrudos.filter(article => {
            return !urlsExistentesDB.has(article.url) && !urlsEnFila.has(article.url);
        });
        
        if (articulosNuevos.length > 0) {
            globalArticleQueue.push(...articulosNuevos);
            console.log(`(Recolector) ✅ Se añadieron ${articulosNuevos.length} noticias NUEVAS a la cola.`);
        } else {
            console.log(`(Recolector) ⚠️ No se encontraron noticias nuevas en esta ronda.`);
        }
        
    } catch (error) {
        console.error("(Recolector) Error General:", error.message);
    } finally {
        isFetchWorkerRunning = false;
    }
};

// Exportamos la función de fetch para poder llamarla manualmente si se necesita
exports.runNewsAPIFetch = runNewsAPIFetch;


// ============================================================================
// 🤖 6. EL GESTOR DE BOTS (DISPATCHER DE VIDEOS LARGOS)
// Pregunta a los 3 servidores cada 1s. Si uno está ocupado, pasa al siguiente
// en la misma ronda. Cada servidor libre recibe un video largo en esa vuelta.
// No espera a que el worker termine de redactar la próxima noticia.
// ============================================================================

let videoDispatcherRunning = false;
let scenePrepPromise = null;
const scenePrepIds = new Set();
const scenePrepCooldownUntil = new Map();
const sceneSendCooldownUntil = new Map();
let lastBusyDispatchLog = 0;
let lastWaitJsonLog = 0;

function _cooling(map, id) {
    const until = map.get(id);
    if (!until) return false;
    if (Date.now() >= until) {
        map.delete(id);
        return false;
    }
    return true;
}

async function _readBotHealth(url) {
    try {
        const response = await axios.get(`${url}/health`, {
            timeout: 2000,
            validateStatus: () => true
        });
        if (!response.data || typeof response.data !== 'object') return null;
        return response.data;
    } catch (error) {
        return null;
    }
}

async function _freeBotsInRotation() {
    const healthEntries = await Promise.all(VIDEO_BOT_URLS.map(async (url) => {
        return [url, await _readBotHealth(url)];
    }));
    const healthByUrl = {};
    for (const [url, health] of healthEntries) healthByUrl[url] = health;

    const round = freeBotUrls(VIDEO_BOT_URLS, currentBotIndex, healthByUrl);
    currentBotIndex = round.nextIndex;
    return round.free;
}

function _payloadForBot(article, scenes) {
    const raw = JSON.parse(JSON.stringify(scenes || {}));
    const payload = {
        ...raw,
        article_id: article._id,
        scenes: Array.isArray(raw.scenes) ? raw.scenes : []
    };

    // El filtro de intros se aplica solo al envío. El JSON guardado no se toca.
    if (global.includeIntros === false && payload.scenes.length > 0) {
        const antes = payload.scenes.length;
        payload.scenes = payload.scenes.filter((escena) => escena.type !== 'intro');
        if (payload.scenes.length !== antes) {
            console.log(`[VideoBot] 🚫 Intros desactivadas desde el Admin. Se eliminó la intro de este video.`);
        }
    }
    return payload;
}

async function _markOnceSkipped(article) {
    console.log(`[VideoBot] 🚫 ONCE detectado. No se genera JSON ni se envía a YouTube: ${article.titulo || article.title}`);
    if (!article._id) return;
    await Article.updateOne(
        { _id: article._id, videoProcessingStatus: 'pending' },
        { $set: { videoProcessingStatus: 'skipped_once' } }
    );
}

async function _storeNewScenes(article) {
    const id = String(article && article._id || '');
    if (!id) return null;
    if (scenePrepIds.has(id)) return null;
    scenePrepIds.add(id);

    try {
        if (isOnceNews(article)) {
            await _markOnceSkipped(article);
            return null;
        }

        const fresh = await Article.findById(article._id);
        if (!fresh || fresh.videoProcessingStatus !== 'pending') return null;
        if (isOnceNews(fresh)) {
            await _markOnceSkipped(fresh);
            return null;
        }

        if (fresh.escenasJSON && Array.isArray(fresh.escenasJSON.scenes) && fresh.escenasJSON.scenes.length > 0) {
            console.log(`[VideoBot] ♻️ Reutilizando MEGA JSON guardado en caché para: ${fresh.titulo}`);
            return fresh.escenasJSON;
        }

        console.log(`[VideoBot] 🧠 Construyendo nuevo guion de escenas con IA para: ${fresh.titulo}...`);

        // Buscamos un anuncio activo al azar. Los de short no entran en el video largo.
        const anunciosActivos = await Ad.aggregate([
            { $match: { estado: 'activo', tipo: { $ne: 'video_incrustado_short' } } },
            { $sample: { size: 1 } }
        ]);
        const adData = anunciosActivos.length > 0 ? anunciosActivos[0] : null;
        if (adData) {
            console.log(`  [Publicidad] Anuncio seleccionado: ${adData.nombreCampana} (Tipo: ${adData.tipo})`);
        }

        // Solo la carga manual trae imágenes y videos propios. La noticia de la API sigue igual.
        let material = [];
        if (esCargaManual(fresh)) {
            try {
                const { catalogoParaArticulo } = require('../working/services/materialEscenas');
                material = await catalogoParaArticulo(fresh._id, fresh.imagen);
            } catch (error) {
                console.error(`[VideoBot] No pude leer el material de la carga manual: ${error.message}`);
                material = [];
            }
        }

        const payload = await generateVideoScenesJSON(
            fresh.titulo,
            fresh.articuloGenerado,
            fresh.imagen,
            fresh._id,
            adData,
            material
        );

        if (payload && payload.error_fatal === 'PROHIBITED_CONTENT') {
            console.error(`[VideoBot] 🗑️ Descartando noticia tóxica/censurada para no atascar el servidor.`);
            await Article.updateOne(
                { _id: fresh._id, videoProcessingStatus: 'pending' },
                { $set: { videoProcessingStatus: 'rejected_policy' } }
            );
            return null;
        }

        if (!payload || !payload.scenes || payload.scenes.length === 0) {
            console.error(`[VideoBot] ❌ Falló la generación de escenas JSON. Sigue en pendiente.`);
            scenePrepCooldownUntil.set(id, Date.now() + 30000);
            return null;
        }

        const update = { escenasJSON: payload };
        if (adData) update.adId = adData._id;
        const saved = await Article.findOneAndUpdate(
            { _id: fresh._id, videoProcessingStatus: 'pending' },
            { $set: update },
            { new: true }
        );
        if (!saved) return null;
        console.log(`[VideoBot] 💾 MEGA JSON guardado en la base de datos exitosamente.`);
        return saved.escenasJSON;
    } finally {
        scenePrepIds.delete(id);
    }
}

async function _kickScenePrep() {
    if (scenePrepPromise || isQuotaExhausted) return;

    const waiting = await Article.find({
        videoProcessingStatus: 'pending',
        telegramPosted: false,
        'escenasJSON.scenes.0': { $exists: false }
    }).sort({ prioridadCola: -1, createdAt: 1 }).limit(8);

    for (const article of waiting) {
        if (isOnceNews(article)) await _markOnceSkipped(article);
    }

    const next = waiting.find((article) => {
        return !isOnceNews(article) && !_cooling(scenePrepCooldownUntil, String(article._id));
    });
    if (!next) return;

    const id = String(next._id);
    scenePrepPromise = (async () => {
        try {
            await _storeNewScenes(next);
        } catch (error) {
            console.error(`[VideoBot] ❌ Error preparando JSON: ${error.message}`);
            scenePrepCooldownUntil.set(id, Date.now() + 30000);
        }
    })().finally(() => {
        scenePrepPromise = null;
    });
}

async function _claimPending(article) {
    const claimed = await Article.findOneAndUpdate(
        { _id: article._id, videoProcessingStatus: 'pending' },
        { $set: { videoProcessingStatus: 'processing' } },
        { new: true }
    );
    if (!claimed) {
        console.log(`[VideoBot] 🛑 La noticia ya fue tomada por otro envío. Ignorando duplicado.`);
        return null;
    }
    return claimed;
}

async function _releaseClaim(claimed) {
    try {
        claimed.videoProcessingStatus = 'pending';
        await claimed.save();
    } catch (error) {
        console.error(`[VideoBot] No pude devolver la noticia a la cola: ${error.message}`);
    }
}

async function _postClaimedVideo(claimed, targetBotUrl) {
    let payload;
    try {
        payload = _payloadForBot(claimed, claimed.escenasJSON);
    } catch (error) {
        console.error(`[VideoBot] ❌ No pude armar el JSON para ${claimed.titulo}: ${error.message}`);
        await _releaseClaim(claimed);
        return false;
    }

    if (!payload.scenes || payload.scenes.length === 0) {
        console.error(`[VideoBot] ❌ JSON sin escenas para ${claimed.titulo}. Vuelve a la cola.`);
        sceneSendCooldownUntil.set(String(claimed._id), Date.now() + 60000);
        await _releaseClaim(claimed);
        return false;
    }

    try {
        console.log(`[VideoBot] 🚀 Enviando MEGA JSON de ${payload.scenes.length} escenas a ${targetBotUrl}...`);
        const response = await axios.post(`${targetBotUrl}/generate_video`, payload, {
            headers: {
                'x-api-key': VIDEO_BOT_KEY,
                'ngrok-skip-browser-warning': 'true'
            },
            timeout: 10000
        });

        if (response.status === 200 || response.status === 202) {
            console.log(`[VideoBot] ✅ Tarea aceptada por ${targetBotUrl}. Renderizado horizontal en curso.`);
            return true;
        }
        throw new Error(`Status ${response.status}`);
    } catch (error) {
        const status = error.response ? error.response.status : 'RED';
        console.warn(`[VideoBot] ⚠️ ${targetBotUrl} no aceptó la tarea (Status: ${status}). Sigue en cola.`);
        await _releaseClaim(claimed);
        return false;
    }
}

async function _pollVideoBotsOnce() {
    if (isQuotaExhausted || VIDEO_BOT_URLS.length === 0) return;

    // El JSON se arma aunque estén ocupados, para mandarlo en el segundo en que uno se libera.
    await _kickScenePrep();

    const free = await _freeBotsInRotation();
    if (free.length === 0) {
        const now = Date.now();
        if (now - lastBusyDispatchLog > 30000) {
            const pendingCount = await Article.countDocuments({
                videoProcessingStatus: 'pending',
                telegramPosted: false
            });
            if (pendingCount > 0) {
                lastBusyDispatchLog = now;
                console.log(`[VideoBot] Hay ${pendingCount} videos largos en cola. Los ${VIDEO_BOT_URLS.length} bots están ocupados. Sigo preguntando cada 1s.`);
            }
        }
        return;
    }

    const ready = await Article.find({
        videoProcessingStatus: 'pending',
        telegramPosted: false,
        'escenasJSON.scenes.0': { $exists: true }
    }).sort({ prioridadCola: -1, createdAt: 1 }).limit(10);

    const queue = [];
    for (const article of ready) {
        if (isOnceNews(article)) {
            await _markOnceSkipped(article);
            continue;
        }
        if (_cooling(sceneSendCooldownUntil, String(article._id))) continue;
        queue.push(article);
    }

    if (queue.length === 0) {
        const now = Date.now();
        if (now - lastWaitJsonLog > 30000) {
            const waitingJson = await Article.countDocuments({
                videoProcessingStatus: 'pending',
                telegramPosted: false,
                'escenasJSON.scenes.0': { $exists: false }
            });
            if (waitingJson > 0) {
                lastWaitJsonLog = now;
                console.log(`[VideoBot] Hay bot libre, pero el próximo JSON de video largo todavía se está armando.`);
            }
        }
        return;
    }

    const assignments = [];
    for (const url of free) {
        while (queue.length > 0) {
            const candidate = queue.shift();
            const claimed = await _claimPending(candidate);
            if (!claimed) continue;
            assignments.push({ claimed, url });
            break;
        }
    }

    await Promise.all(assignments.map(({ claimed, url }) => _postClaimedVideo(claimed, url)));
}

function _startLongVideoDispatcher() {
    if (videoDispatcherRunning) return;
    if (VIDEO_BOT_URLS.length === 0) {
        console.warn(`[VideoBot] ⚠️ ERROR: No hay URLs de bots configuradas.`);
        return;
    }
    videoDispatcherRunning = true;
    console.log(`[VideoBot] 🟢 Despacho de videos largos: pregunto a los ${VIDEO_BOT_URLS.length} bots cada 1s. Si uno está ocupado, paso al siguiente.`);
    _runLongVideoDispatcher();
}

async function _runLongVideoDispatcher() {
    while (videoDispatcherRunning) {
        const started = Date.now();
        try {
            await _pollVideoBotsOnce();
        } catch (error) {
            console.error(`[VideoBot] Error en el despacho: ${error.message}`);
        }
        const wait = Math.max(0, VIDEO_POLL_MS - (Date.now() - started));
        if (wait > 0) await sleep(wait);
    }
}

async function _triggerVideoBotWithRotation(article) {
    if (!article || !article._id) return;
    if (isQuotaExhausted) return;
    if (VIDEO_BOT_URLS.length === 0) {
        console.warn(`[VideoBot] ⚠️ ERROR: No hay URLs de bots configuradas.`);
        return;
    }
    if (isOnceNews(article)) {
        await _markOnceSkipped(article);
        return;
    }

    const scenes = await _storeNewScenes(article);
    if (!scenes || !scenes.scenes || scenes.scenes.length === 0) return;

    const fresh = await Article.findById(article._id);
    if (!fresh || fresh.videoProcessingStatus !== 'pending') return;

    const free = await _freeBotsInRotation();
    if (free.length === 0) {
        console.log(`[VideoBot] Todos los bots están ocupados. Queda en cola y se reintenta en 1s.`);
        return;
    }

    for (const url of free) {
        const current = await Article.findById(article._id);
        if (!current || current.videoProcessingStatus !== 'pending') return;
        const claimed = await _claimPending(current);
        if (!claimed) return;
        const accepted = await _postClaimedVideo(claimed, url);
        if (accepted) return;
    }

    console.error(`[VideoBot] ❌ Ningún bot aceptó la tarea. Queda en 'pending' y se reintenta en 1s.`);
}




// ============================================================================
// 🎧 MICROSERVICIO: PEDIR AUDIO A PYTHON
// ============================================================================
async function _triggerAudioBot(article) {
    if (isOnceNews(article)) return;
    if (VIDEO_BOT_URLS.length === 0) return;
    
    // Usamos el mismo bot rotativo o el primero
    const targetBotUrl = VIDEO_BOT_URLS[0]; 
    
    try {
        const payload = {
            articleId: article._id,
            texto: article.articuloGenerado
        };
        console.log(`[AudioBot] 🎙️ Solicitando locución MP3 a ${targetBotUrl}...`);
        
        await axios.post(`${targetBotUrl}/api/tasks/audio`, payload, {
            headers: { 
                'x-api-key': VIDEO_BOT_KEY,
                'ngrok-skip-browser-warning': 'true'
            },
            timeout: 5000 // Solo esperamos que acepte la tarea (retorna 202)
        });
    } catch (e) {
        console.error(`[AudioBot] ⚠️ Error enviando solicitud de audio: ${e.message}`);
    }
}



// ============================================================================
// 🏭 7. EL WORKER PRINCIPAL (CONTROL DE FLUJO)
// ============================================================================

exports.startNewsWorker = async () => {
    if (isNewsWorkerRunning) return;
    
    console.log(`[News Worker] 🟢 INICIANDO WORKER MAESTRO...`);
    
    // Solo suelta zombies viejos. Un video que un bot está renderizando ahora
    // sigue en 'processing' hasta que ese bot avisa que terminó.
    await _resetStuckVideos(false); 

    isNewsWorkerRunning = true;
    _startLongVideoDispatcher();
    if (legacyEditorialEnabled()) {
        _runNewsWorker();
        return;
    }
    console.log('[News Worker] El flujo editorial automático anterior está en pausa. Produce Noticias.lat 2.0 (/noticiaslat). El despachador de videos largos sigue activo. Para volver al recolector de GNews y NewsData: NOTICIAS_LAT_PIPELINE=legacy.');
    const zombieTimer = setInterval(() => {
        _resetStuckVideos(false).catch((error) => console.error('[ZOMBIE CLEANER]', error.message));
    }, 60 * 1000);
    if (zombieTimer.unref) zombieTimer.unref();
};

async function _runNewsWorker() {
    while (isNewsWorkerRunning) {
        try {
            // 0. LIMPIEZA PERIÓDICA DE ZOMBIES
            await _resetStuckVideos(false);

            // 1. CHEQUEO DE SEGURIDAD (CUOTA AGOTADA)
            if (isQuotaExhausted) {
                console.log(`[News Worker] 🛑 SISTEMA EN PAUSA (Cuota Agotada). Reintentando en 5 min...`);
                await sleep(5 * 60 * 1000); 
                continue; 
            }

            // 2. CHEQUEO DE BUFFER (LA LÓGICA NUEVA)
            // Contamos cuántas noticias están esperando o haciéndose
            const pendingCount = await Article.countDocuments({
                $or: [
                    { videoProcessingStatus: 'pending', telegramPosted: false }, // Pendientes de video
                    { videoProcessingStatus: 'processing' } // Haciéndose
                ]
            });

            console.log(`[News Worker] 📊 Estado del Buffer: ${pendingCount} / ${BUFFER_SIZE_LIMIT}`);

            // SI EL BUFFER ESTÁ LLENO, NO GENERAMOS MÁS (Ahorro de Gemini y APIs)
            if (pendingCount >= BUFFER_SIZE_LIMIT) {
                console.log(`[News Worker] ✋ Buffer lleno. Pausa de generación de texto. Los videos largos se siguen repartiendo cada 1s.`);
                await sleep(10 * 1000);
                continue;
            }

            // 3. SI EL BUFFER ESTÁ VACÍO, NECESITAMOS MATERIA PRIMA
            if (globalArticleQueue.length === 0) {
                await runNewsAPIFetch();
                
                // Si tras buscar sigue vacío, dormimos un rato largo
                if (globalArticleQueue.length === 0) {
                    console.log("[News Worker] 💤 No hay noticias en las APIs. Durmiendo 2 min...");
                    await sleep(2 * 60 * 1000); 
                    continue;
                }
            }

            // 4. PROCESAR SIGUIENTE NOTICIA DE LA COLA
            const articleToProcess = globalArticleQueue.shift(); 
            console.log(`[News Worker] 🔨 Procesando con IA: ${articleToProcess.title.substring(0, 30)}...`);

            // --- LLAMADA A GEMINI (Cerebro) ---
            const resultadoIA = await generateArticleContent({
                url: articleToProcess.url,
                title: articleToProcess.title,
                description: articleToProcess.description
            });

 if (resultadoIA && resultadoIA.articuloGenerado) {
                const { categoria, tituloViral, articuloGenerado, textoImagen } = resultadoIA;
                
                // --- NUEVO: GENERAR RESUMEN IA AL INSTANTE ---
                console.log(`[News Worker] 🤖 Generando resumen instantáneo para: ${tituloViral || articleToProcess.title}`);
                const resumenIA = await generateSummaryWithGemini(articuloGenerado);

                // Guardamos en Base de Datos
                const esOnce = isOnceNews({
                    titulo: tituloViral || articleToProcess.title,
                    title: articleToProcess.title,
                    descripcion: articleToProcess.description,
                    articuloGenerado,
                    enlaceOriginal: articleToProcess.url,
                    url: articleToProcess.url,
                    fuente: articleToProcess.source && articleToProcess.source.name
                });

                const newArticle = new Article({
                    titulo: tituloViral || articleToProcess.title, 
                    descripcion: articleToProcess.description,
                    imagen: articleToProcess.image || 'https://via.placeholder.com/800x600', 
                    sitio: 'noticias.lat',
                    categoria: categoria,
                    pais: resultadoIA.pais && resultadoIA.pais !== 'general' ? resultadoIA.pais : articleToProcess.paisLocal,
                    fuente: articleToProcess.source.name,
                    enlaceOriginal: articleToProcess.url,
                    fecha: new Date(articleToProcess.publishedAt || Date.now()),
                    articuloGenerado: articuloGenerado,
                    imageText: textoImagen, // Guardamos el texto para la miniatura
                    aiSummary: resumenIA, // <--- GUARDAMOS EL RESUMEN AQUÍ
                    telegramPosted: false,
                    videoProcessingStatus: esOnce ? 'skipped_once' : 'pending'
                });
                
                await newArticle.save();
                console.log(`[News Worker] 💾 Guardada en DB (Con Resumen IA): ${newArticle.titulo}`);
                
                if (esOnce) {
                    console.log(`[News Worker] 🚫 ONCE: se publica en la web, no se genera JSON ni se envía a YouTube. Pasando a otra noticia.`);
                } else {
                    // 5. El audio se pide acá. El video largo lo toma el despachador,
                    // que pregunta a los 3 bots cada 1 segundo.
                    _triggerAudioBot(newArticle);
                }
                
            } else {
                console.warn(`[News Worker] ⚠️ Fallo IA Texto. Saltando.`);
            }
            
            // Pausa entre generaciones para no saturar Gemini (aunque tenemos rotación)
            await sleep(2000); 

        } catch (error) {
            console.error(`[News Worker] Error Ciclo Principal: ${error.message}`);
            await sleep(10 * 1000); // Pausa de error
        }
    }
}


// ============================================================================
// 🎮 8. CONTROL MANUAL Y ENDPOINTS
// ============================================================================

exports.syncNewsAPIs = async (req, res) => {
    if (!legacyEditorialEnabled()) {
        require('../noticiaslat/radar').requestCycle();
        return res.json({ message: 'LATAM RADAR disparado en segundo plano.', pipeline: 'v2' });
    }
    runNewsAPIFetch();
    res.json({ message: "Búsqueda de noticias APIs disparada en segundo plano." });
};

// Endpoint para reintentar videos trabados manualmente
exports.retryVideos = async (req, res) => {
    console.log("Manual: Reseteando videos zombies...");
    await _resetStuckVideos(true);
    res.json({ message: 'Videos reseteados y puestos en cola.' });
};

exports.createManualArticle = async (req, res) => {
    if (!legacyEditorialEnabled()) {
        return res.status(409).json({
            error: 'La generación automática de guiones está apagada. En Noticias.lat 2.0 la redacción empieza después de que Grok entrega los materiales.',
            pipeline: 'v2'
        });
    }
    // También bloqueamos la creación manual si no hay cuota
    if (isQuotaExhausted) {
        return res.status(503).json({ error: "🛑 SISTEMA EN PAUSA: La cuota de YouTube se ha agotado." });
    }

    try {
        const { titulo, enlaceOriginal, imagen } = req.body;
        console.log(`[Manual] Creando noticia: ${titulo}`);

        // Usamos Gemini para expandir la noticia manual
        const iaData = await generateArticleContent({ 
            url: enlaceOriginal, 
            title: titulo || "Noticia Manual",
            description: "Noticia generada manualmente por el administrador."
        });
        
        if (!iaData) return res.status(500).json({ error: "Error IA Texto: No se pudo generar." });

        const esOnce = isOnceNews({
            titulo: iaData.tituloViral,
            title: titulo,
            descripcion: 'Noticia Manual',
            articuloGenerado: iaData.articuloGenerado,
            enlaceOriginal,
            url: enlaceOriginal
        });

        const newArticle = new Article({
            titulo: iaData.tituloViral, 
            descripcion: 'Noticia Manual',
            imagen: imagen || 'https://via.placeholder.com/800x600',
            sitio: 'noticias.lat',
            enlaceOriginal: enlaceOriginal || `manual-${Date.now()}`,
            articuloGenerado: iaData.articuloGenerado,
            categoria: iaData.categoria,
            pais: 'general',
            telegramPosted: false,
            videoProcessingStatus: esOnce ? 'skipped_once' : 'pending'
        });

        await newArticle.save();
        
        if (esOnce) {
            console.log(`[Manual] 🚫 ONCE: se guarda en la web, no se genera JSON ni se envía a YouTube.`);
        } else {
            // Enviamos al bot
            _triggerVideoBotWithRotation(newArticle);
        }
        
        res.status(201).json(newArticle);
    } catch (error) { 
        console.error("Error manual:", error);
        res.status(500).json({ error: error.message });
    }
};