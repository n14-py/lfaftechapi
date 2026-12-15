# Noticias.lat 2.0

Producción editorial nueva dentro de LFAFTechAPI. El recolector que redactaba y publicaba solo desde GNews y NewsData deja de ser el flujo principal. La web, la app, los callbacks de video, shorts, lives, anuncios, radio y el módulo Working siguen.

## Qué se conserva

- `GET /api/articles`, `GET /api/article/:id`, feed, resumen, recomendados y el sitemap. La web y la app leen la colección `articles` como hasta ahora.
- Callbacks `video_complete`, `audio_complete` y `video_failed`. TTS-FMPEG 2.0, cuando exista, puede cerrar el video por esas rutas. El `article_id` viaja en el paquete.
- El despachador de videos largos y los tres bots. Siguen tomando artículos `pending`, entre ellos las cargas de Working (`prioridadCola: 1`).
- Shorts, radio, lives, anuncios y Alexa.
- `utils/geminiClient.js`: mismos prompts, misma rotación de `GEMINI_API_KEY` … `_8`. 2.0 solo agrega `completarConReintentos` para usar esa rotación con un prompt nuevo.
- Cloudflare R2 con `R2_ACCOUNT_ID`, `R2_ACCESS_KEY`, `R2_SECRET_KEY`, `R2_BUCKET_NAME` y `R2_PUBLIC_DOMAIN`, el mismo criterio que los anuncios.
- Las noticias históricas. No se borra `articles` ni ninguna colección anterior.

## Qué reemplaza al flujo viejo

Con `NOTICIAS_LAT_PIPELINE=v2` (el valor por defecto) `startNewsWorker` ya no llama a GNews/NewsData para redactar y guardar artículos. Sigue limpiando videos trabados y repartiendo la cola `pending`.

`NOTICIAS_LAT_PIPELINE=legacy` devuelve ese recolector sin tocar el código. `POST /api/sync-news` dispara el radar en v2 y el recolector viejo en legacy.

Working (`/working`) queda como mesa manual. No es el circuito automático.

## Estados

`DETECTED → PENDING_SELECTION → SELECTED → ARTICLE_EXTRACTING → ARTICLE_READY → PENDING_GROK → GROK_WORKING → MATERIAL_UPLOADING → MATERIAL_UPLOADED → ASSET_VALIDATION → READY_FOR_WRITING → WRITING → EDITORIAL_VALIDATION → READY_TO_PUBLISH → PUBLISHED → TTS_READY`

También `FAILED`, `REVIEW_REQUIRED` y `DISCARDED`. Cada paso queda en `history` y los fallos en `nl2_errors`. Reintentar no crea otro `Article` si la noticia ya tiene `articleId`.

Un artículo de 2.0 se publica con `videoProcessingStatus: tts_ready`. El despachador viejo solo toma `pending`, así que no le arma un video de imágenes genéricas. La ficha web sale igual, porque el listado no filtra por ese estado.

## Radar

Agrupa menciones del mismo acontecimiento (ciudad y tema, o suficiente solapamiento del título) en una ventana de 72 horas. No hay cupo por país. Elige hasta `NL2_DAILY_TARGET` (20) acontecimientos con puntaje mayor o igual a `NL2_MIN_SCORE` (45). El desglose se guarda. Si hay mucha señal social y pocos medios, queda una advertencia: la popularidad no confirma el hecho.

Fuentes sin clave, usadas en cada ciclo:

- GDELT DOC 2.0.
- RSS de medios (BBC Mundo, Infobae, La Nación, Clarín, ABC Color, Última Hora, El País América, CNN en Español, El Tiempo, La Tercera, El Observador, Emol). Si un feed falla, el ciclo sigue y el error queda en el radar.
- Google Trends RSS, de a seis países por ciclo.

Fuentes opcionales. Si no hay clave, el factor correspondiente queda en cero y el panel lo dice:

- `GNEWS_API_KEY` (y `_2` a `_4`): una consulta corta por ciclo, para no competir con shorts.
- `NEWSDATA_API_KEY` (y `_2` a `_4`): igual, una consulta corta.
- `YOUTUBE_DATA_API_KEY`: videos populares de la categoría noticias. No usa los `tokens/token_*.json` de los canales propios.
- `X_BEARER_TOKEN`: búsqueda reciente de la API v2.
- `TIKTOK_TRENDS_URL`: endpoint JSON propio (`title`, `url`, `country`). Creative Center no tiene un cliente oficial estable en este repositorio y no se simula.

## Extracción

La fuente principal es el artículo con imagen, resumen y medio. Se baja el HTML, se quitan publicidad, menús, notas relacionadas y texto repetido, y se conserva el cuerpo. Si el cuerpo queda por debajo de 400 caracteres, la noticia pasa a `REVIEW_REQUIRED` con esa limitación. No se completa con texto inventado.

La imagen principal se copia a R2 (`noticias-lat/{año}/{código}/original/portada.*`) cuando `NL2_STORE_SOURCE_IMAGES` no está en `0` y el tipo es una imagen reutilizable como archivo. El derecho queda `pending_verification`. Si no se puede copiar, se guarda la URL original y la limitación.

## Panel de Grok y ZIP

- Navegador: `/noticiaslat/` con `NL2_GROK_TOKEN`.
- API: `Authorization: Bearer` o cabecera `x-grok-token`.
- Administración: `/noticiaslat/admin` con `NL2_ADMIN_TOKEN` o, si no está, `ADMIN_API_KEY`.

Reclamar es atómico: solo pasa de `PENDING_GROK` a `GROK_WORKING` si nadie la tomó.

La subida preferida es un ZIP en `POST /noticiaslat/api/grok/noticias/:id/material`, campo `archivo`. También se puede reanudar:

1. `POST .../material/iniciar` con `filename`, `size` y, si se conoce, `sha256`.
2. `PUT .../material/:uploadId` con el cuerpo binario y `x-upload-offset` igual a los bytes ya recibidos.
3. `POST .../completar`. Si el almacenamiento falla a mitad, `POST .../reintentar` retoma las claves que ya llegaron a R2.

El ZIP se valida antes de confiar en sus rutas. Se rechaza `..`, rutas absolutas y compresión extrema. `metadata.json` tiene que ser versión 1, con `news_id` igual al código de la noticia y una descripción propia por archivo (80 caracteres y 12 palabras como mínimo). Las fotos son jpg, png o webp. Los videos son mp4, mov o webm. Un archivo repetido por contenido se rechaza. Un material que no se pudo descargar puede ir sin `filename`, con `local_file: false` y `source_url`: se registra el enlace y no se finge un archivo local.

Estructura:

```
NL2-2026-000001/
├── metadata.json
├── fotos/
├── videos/
└── investigacion.json    opcional
```

En R2:

```
noticias-lat/{año}/{código}/original/{archivo}
noticias-lat/{año}/{código}/metadata.json
noticias-lat/{año}/{código}/investigacion.json
noticias-lat/{año}/{código}/tts-ffmpeg.json
```

Mongo guarda la ficha del archivo (`nl2_assets`): nombre, tipo, descripción, URL, clave R2, procedencia y derechos. No guarda el binario.

Por defecto hacen falta 3 fotos y 3 videos (`NL2_MIN_IMAGES`, `NL2_MIN_VIDEOS`). Si faltan, el material queda guardado y la noticia pasa a `REVIEW_REQUIRED`. Desde el panel se puede aceptar el parcial o pedir otra investigación.

`NL2_REQUIRE_R2=0` permite seguir sin R2 y deja los archivos en `storage/nl2`. En producción el valor por defecto es exigirlo.

## Redacción y publicación

Grok no escribe la nota final. Cuando el material está completo, el pipeline pide una nota nueva al mismo rotador de Gemini. El prompt pide título distinto, relato de unos tres minutos, y que la narración coincida con lo que describe cada archivo. Si la respuesta repite el título original, inventa una cifra, usa una fórmula vacía o presenta un archivo ilustrativo como el momento del hecho, no se publica: queda `REVIEW_REQUIRED`.

Si la redacción pasa, se crea un `Article` de `noticias.lat` con el título nuevo, el cuerpo, la imagen, el país, la categoría que ya entiende el sitio y `nl2Codigo`. `enlaceOriginal` sigue siendo único. Si esa URL ya existía, no se crea otra ficha.

## Paquete TTS-FMPEG 2.0

`GET /noticiaslat/api/produccion/:code` (clave de administración) devuelve el JSON activo. También queda en `nl2_packages` y, si R2 responde, en el objeto `tts-ffmpeg.json`.

```json
{
  "version": 1,
  "generator": "noticiaslat-2",
  "news_id": "NL2-2026-000001",
  "article_id": "",
  "titulo": "",
  "narracion": "",
  "duracion_objetivo_seg": 180,
  "escenas": [
    {
      "orden": 1,
      "asset_id": "",
      "tipo": "image",
      "archivo": "fotos/foto1.jpg",
      "r2_key": "",
      "url": "",
      "descripcion": "",
      "fragmento_narracion": "",
      "indicacion_visual": "",
      "efecto_sugerido": "ken_burns",
      "transicion": "corte",
      "subtitulos": "",
      "ilustrativa": false,
      "archivo_de_archivo": false,
      "procedencia": { "source_url": "", "source_name": "", "rights_status": "pending_verification", "location": "", "location_verified": false }
    }
  ],
  "fuentes": []
}
```

Esta etapa no modifica TTS-FMPEG 2.0 ni le envía el paquete.

## Variables

| Variable | Uso |
|---|---|
| `NOTICIAS_LAT_PIPELINE` | `v2` (default) o `legacy` |
| `NL2_GROK_TOKEN` | Panel y API de investigación |
| `NL2_ADMIN_TOKEN` | Panel de administración. Si falta, se usa `ADMIN_API_KEY` |
| `NL2_SESSION_SECRET` | Firma de la cookie. Si falta, usa la clave de admin o el token de Grok |
| `NL2_DAILY_TARGET` | 20 |
| `NL2_MIN_SCORE` | 45 |
| `NL2_MIN_IMAGES` / `NL2_MIN_VIDEOS` | 3 y 3 |
| `NL2_MIN_DESCRIPTION` | 80 |
| `NL2_MAX_ZIP_MB` | 1536 |
| `NL2_MAX_IMAGE_MB` / `NL2_MAX_VIDEO_MB` | 20 y 512 |
| `NL2_RADAR_MS` / `NL2_PIPELINE_MS` | 30 min y 60 s |
| `NL2_AUTO_EDITORIAL` | `1` redacta al validar el material |
| `NL2_REQUIRE_R2` | `1` |
| `NL2_STORE_SOURCE_IMAGES` | `1` |
| `NL2_WORKER` | `0` apaga el radar al arrancar |
| `YOUTUBE_DATA_API_KEY` | Señal de YouTube |
| `X_BEARER_TOKEN` | Señal de X |
| `TIKTOK_TRENDS_URL` | Señal de TikTok, endpoint propio |

Las claves de Gemini, GNews, NewsData y R2 son las que el proceso ya usa.

## Colecciones nuevas

`nl2_events`, `nl2_sources`, `nl2_assets`, `nl2_uploads`, `nl2_runs`, `nl2_errors`, `nl2_packages`, `nl2_counters`.

No hay una migración que borre o reescriba colecciones viejas. `storage/nl2/` está en `.gitignore`.
