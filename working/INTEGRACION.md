# Noticias LAT Working

Módulo nuevo, montado solo en `/working`. El circuito viejo de noticias, bots, callbacks y formatos de entrada queda como estaba.

## Qué se tocó fuera del módulo

- `server.js`: se monta `/working` con su propio límite de JSON (4 MB). El resto de la API sigue con el límite por defecto de `express.json()`.
- `Dockerfile`: se instala FFmpeg. Lo usa solamente la copia editada de un video. El original no se reescribe.
- `package.json`: la suite de pruebas también corre `tests/test_working_module.js`.
- `.gitignore`: ignora `storage/working/` y `uploads/working-public/`.

No se modificaron `articleController` ni las rutas `/api/articles`. `syncController` y `geminiClient` solo cambian en dos puntos: la carga manual mete su material en el JSON de escenas, y la bajada de YouTube descarta las instrucciones de formato si el modelo las repite. Una noticia que llega por la API sigue el mismo prompt y los mismos tipos de escena.

## Envío

El botón Enviar no le pide otro análisis en JSON a la IA de este panel. Guarda el título, el cuerpo, la fuente y las descripciones de imágenes, videos y audios, y crea un artículo pendiente con `prioridadCola: 1`. El despachador de videos largos ordena por ese campo y después por fecha, así que la carga manual pasa adelante de las noticias que llegan por la API. El despachador sigue armando las escenas y llamando a los bots. La diferencia es el contenido del JSON cuando el artículo es manual.

No hay una billetera, ni un descuento del 10 %, ni un crédito de 0,25 $ en este backend. Los ingresos que se pueden ver son los estimados de YouTube del video asociado, cuando hay tokens.

## Cómo entra una investigación al bot

Working no llama funciones internas del worker. Cuando se confirma el envío, crea un `Article` con el contrato que el despachador ya entiende: `titulo`, `descripcion`, `imagen`, `articuloGenerado`, `categoria`, `pais`, `sitio`, `enlaceOriginal`, `videoProcessingStatus: pending`.

El texto que se guarda y se publica en la web es una redacción nueva del título y del cuerpo, hecha con el mismo generador que las noticias de la API. No incluye la lista de fuentes, imágenes, videos ni audios. Si esa redacción no responde, se publica el texto pegado, igual sin esa lista. El original queda en `working_investigations`. Las descripciones de los archivos viajan solo al JSON de escenas.

## Escenas de una carga manual

Solo si `prioridadCola` es exactamente 1, el despachador lee los archivos de esa investigación y se los pasa al director de escenas. Cada imagen y cada video entra en la escena cuyo relato coincide con su descripción, no amontonado al final ni con una frase repetida. La imagen va en `image_url`. El video va en `video_url`, con `material_uso` `completo` o `fragmento`. Completo, o el botón «Reproducir completo, con su audio», deja `sin_sonido` en falso y el locutor entrega ese registro. El material de apoyo, o el botón de sin sonido, queda en silencio mientras el locutor sigue. El `type` sigue siendo uno de los que el bot ya renderiza. Un enlace de YouTube, TikTok o Facebook queda como referencia. El catálogo viaja en `material_original`.

El bot actual muestra la `image_url` de cada escena y todavía no reproduce `video_url`. El JSON ya dice dónde va cada archivo y si se escucha. La reproducción del video es el paso siguiente, en el bot.

## Descripción y comentario de YouTube

La bajada y el primer comentario se piden en JSON, entre comillas, y el servidor se queda solo con esos campos. El titular, el desarrollo y los hashtags se limpian si el modelo copia una instrucción. El comentario le habla a la audiencia: el conflicto de la noticia y una pregunta en criollo, no una lista de preguntas genéricas. Los bloques fijos de la app y de la comunidad se agregan después. Esto vale para la carga manual y para la noticia que llega por la API.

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
