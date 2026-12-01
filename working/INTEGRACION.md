# Noticias LAT Working

Módulo nuevo, montado solo en `/working`. El circuito viejo de noticias, bots, callbacks y formatos de entrada queda como estaba.

## Qué se tocó fuera del módulo

- `server.js`: se monta `/working` con su propio límite de JSON (4 MB). El resto de la API sigue con el límite por defecto de `express.json()`.
- `Dockerfile`: se instala FFmpeg. Lo usa solamente la copia editada de un video. El original no se reescribe.
- `package.json`: la suite de pruebas también corre `tests/test_working_module.js`.
- `.gitignore`: ignora `storage/working/` y `uploads/working-public/`.

No se modificaron `syncController`, `articleController`, `geminiClient`, el modelo `Article` ni las rutas `/api/articles`.

## Envío

El botón Enviar no le pide otro análisis en JSON a la IA de este panel. Guarda el título, el cuerpo, la fuente y las descripciones de imágenes, videos y audios, y crea un artículo pendiente con `prioridadCola: 1`. El despachador de videos largos ordena por ese campo y después por fecha, así que la carga manual pasa adelante de las noticias que llegan por la API. El despachador sigue armando las escenas y llamando a los bots como siempre.

No hay una billetera, ni un descuento del 10 %, ni un crédito de 0,25 $ en este backend. Los ingresos que se pueden ver son los estimados de YouTube del video asociado, cuando hay tokens.

## Cómo entra una investigación al bot

Working no llama funciones internas del worker. Cuando se confirma el envío, crea un `Article` con el contrato que el despachador ya entiende: `titulo`, `descripcion`, `imagen`, `articuloGenerado`, `categoria`, `pais`, `sitio`, `enlaceOriginal`, `videoProcessingStatus: pending`.

El texto pegado en el expediente no se copia encima. `articuloGenerado` es la noticia redactada por la IA, o el texto recopilado si todavía no hay análisis. El expediente original queda en `working_investigations`.

La imagen que viaja al bot tiene que estar marcada como autorizada, con licencia o con uso condicionado. Un enlace de TikTok, YouTube o Facebook se guarda como referencia y no se descarga.

El worker existente arma el JSON de escenas y lo manda a los bots. Working solo lee después el estado de ese artículo (`pending`, `processing`, `complete`, `failed`) y lo muestra en el expediente. Cada envío ocupa un lugar en el buffer actual de 15 noticias: es el mismo efecto que crear una noticia manual.

## Colecciones nuevas

`working_investigations`, `working_sources`, `working_assets`, `working_clips`, `working_revisions`, `working_ai_runs`, `working_productions`, `working_youtube_links`, `working_metrics`, `working_notifications`, `working_audits`, `working_users`, `working_counters`, `working_edit_jobs`, `working_tags`.

No hay migraciones que borren o reescriban colecciones existentes. Para revertir el módulo alcanza con dejar de montar `/working` y, si se quiere limpiar, borrar solo las colecciones `working_*` más las carpetas `storage/working` y `uploads/working-public`.

## Credenciales

- Entrada del administrador: `WORKING_ADMIN_PASSWORD` o, si no está, `ADMIN_API_KEY`.
- Análisis: las mismas `GEMINI_API_KEY` … `GEMINI_API_KEY_8`. Si no hay claves, el análisis responde que falta la configuración y no inventa una nota.
- YouTube: los `tokens/token_0.json` … `token_3.json` que ya usa el resto del sistema. Si no están, se puede asociar un video a mano y las cifras quedan vacías.
- Para que el bot descargue una foto subida en el panel, la URL pública tiene que ser alcanzable. Se usa `WORKING_PUBLIC_BASE_URL` o el dominio desde el que se abre el panel.
- Telegram y correo quedan preparados (`WORKING_TELEGRAM_BOT_TOKEN`, `WORKING_TELEGRAM_CHAT_ID`, `WORKING_SMTP_HOST`, `WORKING_SMTP_FROM`, `WORKING_NOTIFY_EMAIL`) y no son obligatorios. El aviso igual aparece en el panel.

## Límites

- Imagen: `WORKING_MAX_IMAGE_MB` (15 por defecto).
- Video: `WORKING_MAX_VIDEO_MB` (512 por defecto).
- Texto del expediente: hasta 400.000 caracteres.
- Recorte de video: máximo 30 minutos, en segundo plano, con FFmpeg.
