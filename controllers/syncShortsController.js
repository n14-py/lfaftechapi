// Archivo: lfaftechapi/controllers/syncShortsController.js
// --- VERSIÓN: ULTIMATE SHORTS (Clon 1:1 del Original + Buffer Inteligente + Gestión de Zombies + Bot Vertical) ---

const axios = require('axios');
const Article = require('../models/article');
const Ad = require('../models/ad'); // IMPORTAMOS EL MODELO DE ANUNCIOS
// Importamos el cliente Gemini Rotativo adaptado para Shorts
// Importamos el cliente Gemini Rotativo adaptado para Shorts
// Importamos el cliente Gemini Rotativo adaptado para Shorts
const { generateShortArticleContent, generateShortVideoScenesJSON, generateSummaryWithGemini } = require('../utils/geminiClient');
const { isOnceNews } = require('../utils/onceFilter');
const { legacyEditorialEnabled } = require('../noticiaslat/mode');
// ============================================================================
// ⚙️ 1. CONFIGURACIÓN DE LA FLOTA DE BOTS (VIDEO WORKERS PARA SHORTS)
// ============================================================================
const SHORT_BOT_URLS = [
    "" // IP DE TU SERVIDOR EXCLUSIVO DE SHORTS
];

// Clave para comunicar con los bots (si la usan)
const VIDEO_BOT_KEY = process.env.ADMIN_API_KEY || "123456"; 

// Índice para rotar entre los bots de Shorts (por si luego agregas más)
let currentShortBotIndex = 0;

// ============================================================================
// ⚙️ 2. CONFIGURACIÓN DE LÍMITES Y BUFFER (EL CEREBRO SHORTS)
// ============================================================================

// Límite de noticias por país al buscar en las APIs
const MAX_ARTICLES_PER_COUNTRY = 10;

// TIEMPO ZOMBIE: Si un video lleva 30 mins "haciéndose", asumimos que murió.
const TIMEOUT_ZOMBIES_MINUTES = 30;

// BUFFER SIZE: La clave de todo. 
// Si hay más de 15 noticias esperando video, NO buscamos más noticias ni gastamos Gemini.
const BUFFER_SIZE_LIMIT = 15;

// Variables de estado del sistema (EXCLUSIVAS PARA SHORTS)
let isShortsWorkerRunning = false;
let isShortsFetchRunning = false;
let isShortsQuotaExhausted = false; // Interruptor de emergencia global de Shorts
let globalShortsQueue = []; // Cola en memoria temporal para Shorts

// ============================================================================
// ⚙️ 3. CLAVES Y PAÍSES (LÓGICA ORIGINAL RESTAURADA Y COMPARTIDA)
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
// 🛠️ 4. HERRAMIENTAS DE MANTENIMIENTO (ZOMBIES & PING AISLADO)
// ============================================================================

// Función llamada externamente si YouTube Shorts da error de cuota
exports.reportShortsQuotaLimitReached = () => {
    if (!isShortsQuotaExhausted) {
        isShortsQuotaExhausted = true;
        console.error("🚨 [SHORTS SEGURIDAD] Se detectó CUOTA AGOTADA en YouTube Shorts.");
        console.error("🛑 [SHORTS SEGURIDAD] Sistema PAUSADO para proteger recursos.");
    }
};

// Limpiador de Zombies: Libera noticias de Shorts atrapadas por bots caídos
async function _resetStuckShortsVideos(forceAll = false) {
    try {
        // MUY IMPORTANTE: Solo afecta a los que sean categoría Shorts
        // MUY IMPORTANTE: Solo afecta a los enlaces que terminan en #short
    let filtro = { videoProcessingStatus: 'processing_short', enlaceOriginal: { $regex: /#short$/ } };        
        if (!forceAll) {
            // Solo liberar las que llevan más de X minutos
            const timeLimit = new Date(Date.now() - TIMEOUT_ZOMBIES_MINUTES * 60 * 1000);
            filtro.updatedAt = { $lt: timeLimit };
        }

    const result = await Article.updateMany(
            filtro,
            { $set: { videoProcessingStatus: 'pending_short' } }
        );

        if (result.modifiedCount > 0) {
            console.log(`[SHORTS ZOMBIE CLEANER] 🧟 Se liberaron ${result.modifiedCount} Shorts que estaban colgados.`);
        }
    } catch (e) {
        console.error(`[SHORTS ZOMBIE CLEANER] Error: ${e.message}`);
    }
}

// Despertador de Bots de Shorts (Ping rápido)
async function _wakeUpShortBot(url) {
    // console.log(`[Ping Shorts] Comprobando bot: ${url} ...`);
    try {
        await axios.get(url, { timeout: 3000 });
        return true;
    } catch (e) {
        // Si responde 429 es que está vivo pero ocupado, eso cuenta como "despierto"
        if (e.response && e.response.status === 429) return true;
        return false;
    }
}

// ============================================================================
// 📥 5. EL RECOLECTOR DE SHORTS (FETCH WORKER)
// ============================================================================

const runShortsAPIFetch = async () => {
    if (isShortsFetchRunning) return;
    if (isShortsQuotaExhausted) {
        console.log("(Shorts Recolector) ⏸️ Sistema Shorts en pausa global.");
        return;
    }

    isShortsFetchRunning = true;
    currentGNewsKeyIndex = 0;
    currentNewsDataKeyIndex = 0;

    try {
        console.log(`(Shorts Recolector) 📥 Buscando noticias frescas para Shorts...`);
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

                    const urlNewsData = `https://newsdata.io/api/1/news?apikey=${currentKey}&country=${pais}&language=es,pt&size=5`; 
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
                        console.warn(`[Shorts NewsData] Key agotada. Rotando...`);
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
                        console.warn(`[Shorts GNews] Key agotada. Rotando...`);
                        currentGNewsKeyIndex = (currentGNewsKeyIndex + 1) % gnewsKeys.length; 
                        attempts++;
                        await sleep(1000); 
                    } else { break; }
                }
            }
            await sleep(1000); 
        }

        // --- C. FILTRADO DE DUPLICADOS PARA SHORTS (LA MAGIA DE #short) ---
        // Buscamos si ya existen en la BD agregando el sufijo #short
        const urlsRecibidas = articulosCrudos.map(article => article.url + "#short");
        const articulosExistentesDB = await Article.find({ enlaceOriginal: { $in: urlsRecibidas } }).select('enlaceOriginal');
        const urlsExistentesDB = new Set(articulosExistentesDB.map(a => a.enlaceOriginal));
        
        // Buscamos si ya existen en la cola en memoria
        const urlsEnFila = new Set(globalShortsQueue.map(a => a.url));

        const articulosNuevos = articulosCrudos.filter(article => {
            // Verificamos si en la DB ya está la versión #short, o si ya está en la cola actual
            return !urlsExistentesDB.has(article.url + "#short") && !urlsEnFila.has(article.url);
        });
        
        if (articulosNuevos.length > 0) {
            globalShortsQueue.push(...articulosNuevos);
            console.log(`(Shorts Recolector) ✅ Se añadieron ${articulosNuevos.length} noticias NUEVAS a la cola de Shorts.`);
        } else {
            console.log(`(Shorts Recolector) ⚠️ No se encontraron noticias nuevas en esta ronda de Shorts.`);
        }
        
    } catch (error) {
        console.error("(Shorts Recolector) Error General:", error.message);
    } finally {
        isShortsFetchRunning = false;
    }
};

exports.runShortsAPIFetch = runShortsAPIFetch;

// ============================================================================
// 🤖 6. EL GESTOR DE BOTS DE SHORTS (DISPATCHER)
// ============================================================================

async function _triggerShortBotWithRotation(article) {
    if (isOnceNews(article)) {
        console.log(`[ShortBot] 🚫 ONCE detectado. No se genera JSON ni se envía a YouTube Shorts: ${article.titulo || article.title}`);
        if (article._id) {
            await Article.updateOne({ _id: article._id }, { $set: { videoProcessingStatus: 'skipped_once' } });
        }
        return;
    }

    if (SHORT_BOT_URLS.length === 0) {
        console.warn(`[ShortBot] ❌ ERROR: No hay URLs de bots configuradas para Shorts.`);
        return;
    }

    // --- LA MAGIA: BLOQUEO ATÓMICO ---
    const articleCheck = await Article.findOneAndUpdate(
        { _id: article._id, videoProcessingStatus: 'pending_short' },
        { $set: { videoProcessingStatus: 'processing_short' } },
        { new: true }
    );

    if (!articleCheck) {
        console.log(`[ShortBot] ⏭️ El Short ya fue tomado por otro bot. Ignorando duplicado.`);
        return;
    }

   // --- ¡SISTEMA DE CACHÉ DE ESCENAS SHORTS! ---
    let payload_escenas;

    if (articleCheck.escenasJSON && articleCheck.escenasJSON.scenes) {
        // SI YA EXISTE, LO RECICLAMOS (Ahorramos Gemini)
        console.log(`[ShortBot] ♻️ Reutilizando MEGA JSON guardado en caché para: ${articleCheck.titulo}`);
        payload_escenas = articleCheck.escenasJSON;
        } else {
        // SI NO EXISTE, LO CREAMOS Y LO GUARDAMOS
        console.log(`[ShortBot]   Construyendo nuevo guion de escenas con IA para: ${articleCheck.titulo}...`);
        
        // ==========================================
        // SISTEMA DE PUBLICIDAD: ELEGIR ANUNCIO (PARA SHORTS)
        // ==========================================
        // Buscamos un anuncio al azar, pero EXCLUIMOS el video horizontal
        const anunciosActivos = await Ad.aggregate([
            { $match: { estado: 'activo', tipo: { $ne: 'video_incrustado' } } },
            { $sample: { size: 1 } }
        ]);
        const adData = anunciosActivos.length > 0 ? anunciosActivos[0] : null;
        
        if (adData) {
            console.log(`  [Publicidad Shorts] Anuncio seleccionado: ${adData.nombreCampana} (Tipo: ${adData.tipo})`);
        }

        payload_escenas = await generateShortVideoScenesJSON(articleCheck.titulo, articleCheck.articuloGenerado, articleCheck.imagen, articleCheck._id, adData);
        
        // --- BLINDAJE ANTI-CENSURA ---
        // --- BLINDAJE ANTI-CENSURA ---
        if (payload_escenas && payload_escenas.error_fatal === "PROHIBITED_CONTENT") {
            console.error(`[ShortBot] 🗑️ Descartando noticia tóxica/censurada para no atascar el servidor.`);
            articleCheck.videoProcessingStatus = 'rejected_policy'; // ¡Se rechaza permanentemente!
            await articleCheck.save();
            return;
        }

        if (!payload_escenas || !payload_escenas.scenes || payload_escenas.scenes.length === 0) {
            console.error(`[ShortBot] ❌ Falló la generación de escenas JSON. Regresando a pendiente.`);
            articleCheck.videoProcessingStatus = 'pending_short';
            await articleCheck.save();
            return;
        }

        // GUARDAMOS EL JSON EN LA BASE DE DATOS PARA FUTUROS INTENTOS
        articleCheck.escenasJSON = payload_escenas;

        // Vinculamos el anuncio al Short para las estad sticas y banners
        if (adData) {
            articleCheck.adId = adData._id;
        }

        await articleCheck.save();
        console.log(`[ShortBot]   MEGA JSON de Short guardado en la base de datos exitosamente.`);
    }

    // Le inyectamos el ID de la base de datos al JSON para que Python sepa a quién pertenece
    payload_escenas.article_id = articleCheck._id;

        // --- 🛡️ MAGIA DEL PANEL ADMIN: FILTRO DE INTROS (SHORTS) ---
        if (global.includeIntros === false && payload_escenas.scenes) {
            // Filtramos la lista de escenas y quitamos la que sea de tipo "intro"
            payload_escenas.scenes = payload_escenas.scenes.filter(escena => escena.type !== 'intro');
            console.log(`[ShortsBot] 🚫 Intros desactivadas desde el Admin. Se eliminó la intro de este Short.`);
        }
        // -------------------------------------------------------------------

    let attempts = 0;
    let sent = false;

    while (!sent && attempts < 3) {
        const targetBotUrl = SHORT_BOT_URLS[currentShortBotIndex];
        currentShortBotIndex = (currentShortBotIndex + 1) % SHORT_BOT_URLS.length;

        try {
            await _wakeUpShortBot(targetBotUrl);
            
            console.log(`[ShortBot] 🚀 Enviando MEGA JSON de ${payload_escenas.scenes.length} escenas a ${targetBotUrl} (Intento ${attempts+1})...`);
            
            const response = await axios.post(`${targetBotUrl}/generate_video`, payload_escenas, { 
                headers: { 
                    'x-api-key': VIDEO_BOT_KEY,
                    'ngrok-skip-browser-warning': 'true' // Heredado de la versión original
                },
                timeout: 10000 
            });

            if (response.status === 200 || response.status === 202) {
                console.log(`[ShortBot] ✅ Tarea aceptada por ${targetBotUrl}. Renderizado VERTICAL en curso.`);
                sent = true;
            }
        } catch (error) {
            const status = error.response ? error.response.status : 'RED';
            console.warn(`[ShortBot] ⚠️ Fallo en ${targetBotUrl} (Status: ${status}). Probando siguiente...`);
            attempts++;
            await sleep(1000);
        }
    }

    if (!sent) {
        console.error(`[ShortBot] ❌ Ningún bot aceptó el Short. Volviendo a 'pending' para luego.`);
        articleCheck.videoProcessingStatus = 'pending_short';
        await articleCheck.save();
    }
}

// ============================================================================
// 🎧 MICROSERVICIO: PEDIR AUDIO A PYTHON PARA SHORTS
// ============================================================================
async function _triggerAudioBot(article) {
    if (isOnceNews(article)) return;
    if (SHORT_BOT_URLS.length === 0) return;
    
    // Usamos el mismo bot rotativo o el primero
    const targetBotUrl = SHORT_BOT_URLS[0]; 
    
    try {
        const payload = {
            articleId: article._id,
            texto: article.articuloGenerado
        };
        console.log(`[AudioBot Shorts] 🎙️ Solicitando locución MP3 a ${targetBotUrl}...`);
        
        await axios.post(`${targetBotUrl}/api/tasks/audio`, payload, {
            headers: { 
                'x-api-key': VIDEO_BOT_KEY,
                'ngrok-skip-browser-warning': 'true'
            },
            timeout: 5000 // Solo esperamos que acepte la tarea (retorna 202)
        });
    } catch (e) {
        console.error(`[AudioBot Shorts] ⚠️ Error enviando solicitud de audio: ${e.message}`);
    }
}


// ============================================================================
// 🏭 7. EL WORKER PRINCIPAL DE SHORTS (CONTROL DE FLUJO)
// ============================================================================

exports.startShortsWorker = async () => {
    if (!legacyEditorialEnabled()) {
        console.log('[Shorts Worker] No arranca: el flujo editorial viejo está apagado.');
        return;
    }
    if (isShortsWorkerRunning) return;
    
    console.log(`[Shorts Worker] 📱🟢 INICIANDO WORKER MAESTRO EXCLUSIVO DE SHORTS...`);
    
    // Limpieza inicial al arrancar (por si hubo reinicio forzado)
    await _resetStuckShortsVideos(true); 

    isShortsWorkerRunning = true;
    _runShortsWorker(); 
};

async function _runShortsWorker() {
    while (isShortsWorkerRunning) {
        try {
            // 0. LIMPIEZA PERIÓDICA DE ZOMBIES DE SHORTS
            await _resetStuckShortsVideos(false);

            // 1. CHEQUEO DE SEGURIDAD (CUOTA AGOTADA)
            if (isShortsQuotaExhausted) {
                console.log(`[Shorts Worker] 🛑 SISTEMA SHORTS EN PAUSA (Cuota Agotada). Reintentando en 5 min...`);
                await sleep(5 * 60 * 1000); 
                continue; 
            }

            // 2. CHEQUEO DE BUFFER (LA LÓGICA EXCLUSIVA)
            // Contamos cuántas noticias de Shorts están esperando o haciéndose
// 2. CHEQUEO DE BUFFER 
            const pendingCount = await Article.countDocuments({
                enlaceOriginal: { $regex: /#short$/ },
                $or: [
                    { videoProcessingStatus: 'pending_short', telegramPosted: false }, // <-- Aquí
                    { videoProcessingStatus: 'processing_short' } // <-- Aquí
                ]
            });

            console.log(`[Shorts Worker] 📊 Estado del Buffer Shorts: ${pendingCount} / ${BUFFER_SIZE_LIMIT}`);

            // SI EL BUFFER ESTÁ LLENO, NO GENERAMOS MÁS
            if (pendingCount >= BUFFER_SIZE_LIMIT) {
                console.log(`[Shorts Worker] ✋ Buffer Shorts lleno. Pausa de IA. Solo despachando...`);
                
                const retryArticle = await Article.findOne({ 
                    enlaceOriginal: { $regex: /#short$/ },
                    videoProcessingStatus: 'pending_short',
                    telegramPosted: false 
                }).sort({ createdAt: 1 });

                if (retryArticle) {
                     await _triggerShortBotWithRotation(retryArticle);
                }

                await sleep(10 * 1000);
                continue;
            }

            // 3. SI EL BUFFER ESTÁ VACÍO, NECESITAMOS MATERIA PRIMA
            if (globalShortsQueue.length === 0) {
                await runShortsAPIFetch();
                
                if (globalShortsQueue.length === 0) {
                    console.log("[Shorts Worker] 💤 No hay noticias de Shorts en las APIs. Durmiendo 2 min...");
                    await sleep(2 * 60 * 1000); 
                    continue;
                }
            }

            // 4. PROCESAR SIGUIENTE NOTICIA DE LA COLA
            const articleToProcess = globalShortsQueue.shift(); 
            console.log(`[Shorts Worker] 🔨 Procesando guion con IA: ${articleToProcess.title.substring(0, 30)}...`);

            // --- LLAMADA A GEMINI (Cerebro Shorts) ---
            const resultadoIA = await generateShortArticleContent({
                url: articleToProcess.url,
                title: articleToProcess.title,
                description: articleToProcess.description
            });

 if (resultadoIA && resultadoIA.articuloGenerado) {
                
                // --- NUEVO: GENERAR RESUMEN IA AL INSTANTE ---
// --- NUEVO: GENERAR RESUMEN IA AL INSTANTE (CORREGIDO PARA SHORTS) ---
                console.log(`[Shorts Worker] 🤖 Generando resumen instantáneo para: ${resultadoIA.tituloViral || articleToProcess.title}`);
                
                // Usamos la noticia original para que la IA no se confunda intentando resumir un guion de video
                const textoParaResumir = `Título: ${articleToProcess.title}\nDescripción: ${articleToProcess.description}`;
                const resumenIA = await generateSummaryWithGemini(textoParaResumir);

                const esOnce = isOnceNews({
                    titulo: resultadoIA.tituloViral || articleToProcess.title,
                    title: articleToProcess.title,
                    descripcion: articleToProcess.description,
                    articuloGenerado: resultadoIA.articuloGenerado,
                    enlaceOriginal: articleToProcess.url,
                    url: articleToProcess.url,
                    fuente: articleToProcess.source && articleToProcess.source.name
                });

                const newArticle = new Article({
                    titulo: resultadoIA.tituloViral || articleToProcess.title, // Título limpio
                    descripcion: articleToProcess.description,
                    imagen: articleToProcess.image || 'https://via.placeholder.com/800x600', 
                    sitio: 'noticias.lat',
                    categoria: resultadoIA.categoria, // <-- ¡LA IA DECIDE LA CATEGORÍA AQUÍ!
                    pais: resultadoIA.paisIA && resultadoIA.paisIA !== 'general' ? resultadoIA.paisIA : articleToProcess.paisLocal,
                    fuente: articleToProcess.source.name,
                    enlaceOriginal: articleToProcess.url + "#short", // Nuestra marca secreta para el sistema
                    fecha: new Date(articleToProcess.publishedAt || Date.now()),
                    articuloGenerado: resultadoIA.articuloGenerado, 
                    imageText: resultadoIA.textoImagen, 
                    aiSummary: resumenIA, // <--- GUARDAMOS EL RESUMEN AQUÍ
                    telegramPosted: false,
                    videoProcessingStatus: esOnce ? 'skipped_once' : 'pending_short'
                });
                
                await newArticle.save();
                console.log(`[Shorts Worker] 💾 Short Guardado en DB (Con Resumen IA): ${newArticle.titulo}`);
                
                if (esOnce) {
                    console.log(`[Shorts Worker] 🚫 ONCE: se publica en la web, no se genera JSON ni se envía a YouTube Shorts. Pasando a otra noticia.`);
                } else {
                    // 5. INTENTO INMEDIATO DE VIDEO Y AUDIO
                    _triggerAudioBot(newArticle);
                    await _triggerShortBotWithRotation(newArticle);
                }
                
            } else {
                console.warn(`[Shorts Worker] ⚠️ Fallo IA Shorts. Saltando.`);
            }
            
            // --- BLINDAJE ANTI-SPAM (8 a 10 MINUTOS DE ESPERA) ---
            // Genera un número aleatorio entre 8 y 10
            const minutosEspera = Math.floor(Math.random() * (10 - 8 + 1)) + 8;
            console.log(`[Shorts Worker] ⏳ Pausa de seguridad anti-spam: Esperando ${minutosEspera} minutos antes de crear el siguiente Short...`);
            await sleep(minutosEspera * 60 * 1000); 

        } catch (error) {

            
            console.error(`[Shorts Worker] Error Ciclo Principal: ${error.message}`);
            await sleep(10 * 1000); 
        }
    }
}

// ============================================================================
// 🎮 8. CONTROL MANUAL Y ENDPOINTS DE SHORTS
// ============================================================================

exports.syncShortsAPIs = async (req, res) => {
    if (!legacyEditorialEnabled()) {
        return res.status(409).json({
            error: 'El recolector de Shorts está apagado. Noticias.lat 2.0 no genera guiones al juntar noticias.',
            pipeline: 'v2'
        });
    }
    runShortsAPIFetch();
    res.json({ message: "Búsqueda de noticias para Shorts disparada en segundo plano." });
};

exports.retryShortsVideos = async (req, res) => {
    console.log("Manual: Reseteando Shorts zombies...");
    await _resetStuckShortsVideos(true);
    res.json({ message: 'Shorts reseteados y puestos en cola.' });
};

exports.createManualShortArticle = async (req, res) => {
    if (!legacyEditorialEnabled()) {
        return res.status(409).json({
            error: 'La generación de guiones de Shorts está apagada en Noticias.lat 2.0.',
            pipeline: 'v2'
        });
    }
    if (isShortsQuotaExhausted) {
        return res.status(503).json({ error: "🛑 SISTEMA EN PAUSA: La cuota de YouTube Shorts se ha agotado." });
    }

    try {
        const { titulo, enlaceOriginal, imagen } = req.body;
        console.log(`[Manual Shorts] Creando guion: ${titulo}`);

        const iaData = await generateShortArticleContent({ 
            url: enlaceOriginal, 
            title: titulo || "Noticia Manual Short",
            description: "Noticia generada manualmente por el administrador para Shorts."
        });
        
        if (!iaData) return res.status(500).json({ error: "Error IA Texto Shorts: No se pudo generar." });

        // --- NUEVO: Generar el resumen con IA para que aparezca en la web ---
        console.log(`[Manual Shorts] 🤖 Generando resumen instantáneo...`);
        const resumenIA = await generateSummaryWithGemini(iaData.articuloGenerado);

        const esOnce = isOnceNews({
            titulo: iaData.tituloViral,
            title: titulo,
            descripcion: 'Noticia Manual',
            articuloGenerado: iaData.articuloGenerado,
            enlaceOriginal,
            url: enlaceOriginal
        });

        const newArticle = new Article({
            titulo: "[Short] " + iaData.tituloViral, 
            descripcion: 'Noticia Manual',
            imagen: imagen || 'https://via.placeholder.com/800x600',
            sitio: 'noticias.lat',
            // Aseguramos que el enlace manual no choque
            enlaceOriginal: (enlaceOriginal || `manual-${Date.now()}`) + "#short",
            articuloGenerado: iaData.articuloGenerado,
            aiSummary: resumenIA, // <--- GUARDAMOS EL RESUMEN AQUÍ PARA LA WEB
            categoria: 'Shorts',
            pais: 'general',
            telegramPosted: false,
            videoProcessingStatus: esOnce ? 'skipped_once' : 'pending_short'
        });

        await newArticle.save();
        
        if (esOnce) {
            console.log(`[Manual Shorts] 🚫 ONCE: se guarda en la web, no se genera JSON ni se envía a YouTube Shorts.`);
        } else {
            // --- NUEVO: Llamar al bot de audio además del de video ---
            _triggerAudioBot(newArticle);
            _triggerShortBotWithRotation(newArticle);
        }
        
        res.status(201).json(newArticle);
    } catch (error) { 
        console.error("Error manual Shorts:", error);
        res.status(500).json({ error: error.message });
    }
};