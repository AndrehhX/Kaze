# Búsqueda de proveedores de episodios MP4/HLS para KAZE

Consulta: 15/12/2026. Este informe cubre el requisito que aclaró el dueño: un proveedor de episodios que devuelva streams utilizables por el reproductor de KAZE, con prioridad 1080p/720p y pistas confirmadas para doblaje ES/EN o audio original con subtítulos ES. No se cambió la aplicación ni se probaron fuentes comerciales.

## Conclusión

No localicé un repositorio/API pública, oficial y autorizada que cumpla todos esos filtros y permita a KAZE obtener MP4/HLS de episodios para su propio reproductor. Hay servicios gratis para el espectador y hay repositorios que dicen consultar plataformas, pero no apareció una API pública autorizada que entregue esas fuentes a un reproductor externo con las calidades e idiomas pedidos.

Gratis para el usuario final no significa que el proveedor conceda permiso para extraer y retransmitir sus archivos. Para una fuente de episodio integrable como las que consume KAZE hace falta una API/SDK de distribución autorizada, una licencia directa del titular, o permiso explícito del proveedor. Los resultados de GitHub que se anuncian como clientes de proveedores comerciales pero documentan endpoints internos no se trataron como API oficial, no se clonaron y no se ejecutaron.

## Qué espera KAZE de una fuente

- `MediaAsset` representa una fuente `hls` o `mp4`, con URL, subtítulos laterales y metadatos básicos.
- El flujo del resolver agrega la calidad encontrada y el idioma de audio al grant. El reproductor puede usar HLS/hls.js y seleccionar niveles/pistas que estén declarados en el manifiesto; para MP4 usa reproducción progresiva.
- El tipo `PlaybackGrant.audioLanguage` declara actualmente `es-419`, `es-ES` y `ja`; **no incluye inglés**. El proyecto deja `isEnglishDubAvailable` en falso mientras no haya una fuente verificada. Para cumplir el filtro pedido, una integración autorizada tendría que modelar y comprobar el audio `en`/inglés y distinguirlo de subtítulos. Los sidecars de subtítulos usan su propio `lang`.
- 720p/1080p tienen que venir de la respuesta/manifiesto real y verificarse en reproducción. No se debe etiquetar la resolución a partir del nombre del episodio o de un supuesto del proveedor.

## Proveedores, APIs y repositorios

| Candidato | ¿Entrega episodios para el player KAZE? | Calidad e idiomas | Acceso/estado |
|---|---|---|---|
| **Tubi** — [partners](https://corporate.tubitv.com/partners/partner-with-us/) | No encontré API pública de playback para que un player de terceros consuma sus streams. Su integración documentada públicamente está orientada a contenido que los socios entregan a Tubi, no a que KAZE consuma el catálogo de Tubi. | No hay manifiestos públicos autorizados para verificar MP4/HLS, 720/1080 o pistas/doblajes desde KAZE. | Tubi ofrece servicio con anuncios y su ayuda lista Guatemala entre los países/dispositivos soportados. El catálogo varía por territorio y licencias. El acceso de partner requeriría autorización comercial. [Disponibilidad](https://tubitv.com/help-center/About-Tubi/articles/4409969055259), [variación regional](https://tubitv.com/help-center/Content/articles/53672971055387). **No cumple como API de fuentes para KAZE.** |
| **Pluto TV** — [partners](https://pluto.tv/partners) | No encontré un API público de proveedor para recibir episodios de Pluto en el reproductor de KAZE. El canal oficial invita a titulares a distribuir contenido en Pluto. | Especificación de entrega para partners menciona HLS en flujos lineales, pero no ofrece el catálogo como endpoints para terceros ni confirma pistas de anime por título. [Especificación de ingestión](https://www.paramount.com/pluto-tv-live-stream-specifications). | Requiere relación de partner/contenido y derechos. La organización verificada de GitHub publica utilidades de plataforma/player, no una API pública para acceder a sus episodios. [GitHub oficial](https://github.com/pluto-tv). **No cumple como fuente del player de KAZE.** |
| **RetroCrush** — [disponibilidad](https://support.retrocrush.tv/portal/en/kb/articles/where-is-retro-crush-available) | No encontré API pública ni SDK de playback para KAZE. | Anime clásico, pero no se encontraron URLs públicas autorizadas ni datos consultables de 720/1080 o audio/subtítulos. | El soporte oficial indica disponibilidad actual en EE. UU. y Canadá, no Guatemala. [Servicio](https://support.retrocrush.tv/portal/en/kb/articles/what-is-retrocrush). **No cumple región ni acceso técnico.** |
| **Crunchyroll** — [Partner Portal](https://partner.crunchyroll.com/) | El portal oficial es para asociaciones; no encontré documentación pública de API/SDK para extraer streams y servirlos con el reproductor KAZE. | No se pudieron verificar MP4/HLS directos, calidades o pares de audio/subtítulos vía una API pública autorizada. | Requiere autorización/relación de partner. **No hay acceso de prueba ni API pública confirmada.** |
| **AniList** — [API oficial](https://docs.anilist.co/guide/graphql/) | No. Entrega metadatos de anime/manga, no episodios reproducibles. | Sin archivos, pistas, resolución o playback. | KAZE ya la usa como catálogo. **Solo metadatos.** |
| **Internet Archive** — [Metadata API](https://doc-tools.readthedocs.io/en/ia-test-gsod/metadata.html) | Puede exponer archivos de video aportados por usuarios, pero no constituye un proveedor de anime con licencias verificadas. | Varía por ítem; no hay garantía de dubs/subs ni de 720/1080. | El Archive advierte que no garantiza el estado de copyright o la veracidad de los derechos declarados para sus ítems. [Aviso de derechos](https://archivesupport.zendesk.com/hc/en-us/articles/360014759692-Rights). Solo sería evaluable una obra concreta con licencia independiente y verificable. |
| **hls.js** — [repo](https://github.com/video-dev/hls.js) | No es un proveedor; es un player HLS. | Usa los niveles/pistas del manifiesto HLS, no crea ni descubre episodios. | KAZE ya lo incluye. Su licencia es Apache-2.0; el repo está activo y no archivado. **No agrega catálogo ni fuentes.** |

Los servicios gratuitos con anuncios no exponen automáticamente una API de distribución externa. Un reproductor oficial embebido también sería un producto distinto, no una URL MP4/HLS que el resolver pueda entregar a KAZE; por eso no se propone como reemplazo de los proveedores actuales.

## Resultado de GitHub

- Se revisaron metadatos/repositorios de organizaciones oficiales y la naturaleza de los SDKs/player encontrados.
- No se clonó ningún repositorio: no encontré un SDK oficial que entregue episodios para el uso solicitado.
- No se buscó, clonó, inspeccionó ni probó repositorios cuyo objetivo es extraer streams de servicios sin una API de distribución autorizada.
- No se descargaron episodios ni se usaron cookies, cuentas, tokens o llaves.

## Pruebas y límites

No se descargó ni probó un MP4/HLS de anime porque no se encontró una muestra pública con permiso verificable para ese uso. El test requeriría una autorización/API de partner o una muestra con licencia abierta del titular. No hay resultado que permita afirmar compatibilidad real a 720p/1080p ni presencia de los doblajes/subtítulos pedidos.

Para completar una prueba de proveedor real, el titular tendría que facilitar una credencial/documentación de una API autorizada o una muestra con permiso explícito para reproducción y pruebas. Entonces se comprobarían con `ffprobe` (si está instalado), manifiesto/pistas, calidad decodificada, búsqueda temporal y reproducción local en escritorio/móvil, sin desplegar.

## Recomendación

1. Si KAZE debe reproducir dentro de su propio player, solicitar a una plataforma/licenciante un programa/API de distribución que conceda acceso a URLs HLS/MP4 y metadatos de idioma/calidad; no asumir que el plan gratuito del espectador permite esa integración.
2. Para una integración técnica pública inmediata, usar únicamente contenido de dominio público/licencia abierta cuyo permiso incluya descarga o streaming desde el player de KAZE; eso sirve para validar el player, no reemplaza un catálogo comercial de anime.
3. Añadir inglés al modelo de audio solo cuando una fuente autorizada confirme la pista y se pueda distinguir de subtítulos.

No hubo cambios en producción, Cloudflare, Supabase, la VPS ni el reproductor. No se utilizó el token local.
