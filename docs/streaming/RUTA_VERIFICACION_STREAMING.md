# Ruta de verificación del streaming

Esta guía fija qué evidencia hace falta antes de decir que una corrección del streaming quedó lista. Aplica a web, Android, al Worker de Cloudflare y al catálogo MangaDex.

## Estados que se reportan

Cada cambio queda en uno de estos estados y se informa con el enlace a la ejecución y la evidencia:

1. **Investigado**: causa reproducida o acotada con datos del código/servicio.
2. **Corregido**: cambio local hecho y pruebas automáticas relevantes en verde.
3. **Publicado**: Actions terminó sin errores y el origen confirma la versión/commit esperado.
4. **Verificado en uso**: se completaron los recorridos de navegador o app indicados abajo. Un `200` en la página principal no cuenta como prueba de reproducción.

Un estado no implica el siguiente. Si falla un paso, se reporta el paso exacto y no se dice que el flujo completo quedó listo.

## Recorrido antes de publicar

### 1. Resolver de anime

- Ejecutar pruebas de temporadas, títulos alternativos, doblaje y candidatos sin relación para el resolver de la web y el bundle de la VPS.
- Probar los títulos que originaron el reporte, incluyendo el ID de AniList y el proveedor que respondió.
- Comprobar que ningún candidato sin coincidencia suficiente entrega un stream. Si no hay coincidencia fiable, mostrar “no disponible” en lugar de reproducir otra obra.
- Nunca guardar ni copiar URLs firmadas de los streams en logs, capturas o commits.

### 2. Cambio de audio y servidor

En la página local, tanto escritorio como viewport móvil:

- Iniciar un episodio con un stream real y confirmar que reproduce.
- Cambiar entre latino, japonés/subtitulado y los servidores disponibles.
- Cambiar dos veces rápidamente y volver a la opción inicial.
- Confirmar que durante la espera no sigue sonando la fuente anterior, que el botón seleccionado corresponde al permiso solicitado y que el reproductor vuelve a reproducir desde una posición razonable.
- Repetir en un episodio con fuentes MP4 y otro con HLS si hay ambos disponibles.

La respuesta del permiso debe corresponder al audio/servidor solicitado; la reproducción debe entregar bytes del mismo stream. Una respuesta exitosa de la API por sí sola no comprueba el video.

### 3. Worker de Cloudflare

- Consultar salud y configuración del Worker sin editar DNS ni secretos.
- Verificar una respuesta de rango real (`206`, `Content-Range` y cantidad de bytes coherente) a través de la ruta pública de segmentos.
- Comparar `VPS_SEGMENT_WEIGHT` y la ruta de origen para confirmar que los segmentos los sirve el Worker según la política acordada.
- Registrar únicamente código HTTP, tipo de asset, tamaño y latencia; ocultar parámetros y URLs de origen.

### 4. Android

- Instalar la APK firmada de la versión revisada en un dispositivo o emulador disponible.
- Repetir cambio de audio, cambio de servidor y cambio rápido ida/vuelta en el mismo episodio.
- Confirmar que Media3 libera el reproductor anterior, abre la nueva fuente, recupera posición/estado y no conserva el error anterior.
- Probar un stream MP4 y uno HLS si el catálogo ofrece ambos.
- Si no hay dispositivo conectado, declarar el recorrido Android pendiente aunque el APK compile y el origen responda.

### 5. Manga

- Validar la relación AniList–MangaDex por enlace de AniList o título normalizado coincidente.
- Revisar un título encontrado y uno no encontrado; los resultados de búsqueda aproximados no se pueden usar como si fueran la misma obra.
- Confirmar que el listado de capítulos tiene páginas utilizables y abrir la primera página. Un listado vacío no prueba que MangaDex no tenga capítulos si la búsqueda o el servidor fallaron.
- Para reportes concretos, registrar ID de AniList, resultado de búsqueda y código HTTP; no registrar datos de cuenta.

## Publicación y verificación de origen

- Los checks de `CI` deben pasar antes de publicar: typecheck, lint y pruebas unitarias.
- Web, resolver, Worker y APK conservan workflows separados; el cambio del resolver requiere compilar y publicar el bundle además de la web.
- Las VMs de KAZE no aceptan SSH público. Los workflows usan Azure Run Command; la identidad de `AZURE_CREDENTIALS` requiere `Microsoft.Compute/virtualMachines/runCommand/action` con alcance limitado a la VM. Ese permiso permite ejecutar comandos dentro del sistema operativo; solo el dueño de Azure debe concederlo. Si falta, el workflow debe detenerse y reportar `AuthorizationFailed`, sin afirmar que publicó.
- La identidad CI no puede validar por sí sola que tiene ese permiso sin intentar ejecutar Run Command. Antes del primer despliegue, revisar en Azure el rol asignado al service principal de `AZURE_CREDENTIALS` y limitar el alcance a la VM KAZE.
- Los workflows solo confirman publicación si el servicio de destino responde a la comprobación de salud y devuelve su marcador de éxito. Un build exitoso no significa que haya publicado.
- APK: publicar primero el archivo y después `app-version.json`; confirmar el `versionCode`, hash y sincronización de PanBot.
- Web: confirmar el release activo y la respuesta local del origen; después revisar la URL pública con `?t=<identificador>` y purgar Cloudflare solo cuando el HTML servido siga viejo.
- Worker: confirmar el script publicado y volver a medir segmentos tras la publicación.
- No borrar releases anteriores: conservarlos como rollback.

## Estado de publicación verificado el 15/12/2026

- Resolver: publicado por Actions `49491135416`. Confirmó reinicio de `kaze-resolver` con systemd, `/health` y purga de claves Redis `stream:*`.
- Web: build y activación completaron en Actions `49491564409`; `/` y `/robots.txt` devolvieron HTTP 200 con URL única. La acción automática de purga falló con error 10000 por el alcance de `CF_PURGE_TOKEN`; el dueño confirmó que hizo la purga manual. Para automatizar futuras purgas, el secreto debe tener `Zone → Cache Purge → Purge` limitado a `orunei.sbs`.
- Verificación posterior de reproducción: el endpoint público del resolver devolvió HTTP 522. La llamada pública de sesión de reproducción agotó el tiempo de espera y una consulta interna de prueba devolvió HTTP 404 para el episodio consultado. La causa no está confirmada; por eso la reproducción de producción no queda verificada, aunque el health check interno del resolver sí respondió durante el despliegue.
- APK: build Actions `49499735394` completó `testDebugUnitTest` y `assembleRelease` en verde, con `deploy=false`. No se publicó una APK nueva. `AppSmokeTest` y las capturas visuales quedan optativos en este runner headless; no hay dispositivo ADB conectado para comprobar reproducción real en Android.
- La prueba local del reproductor web en escritorio y móvil pasó el cambio rápido entre MP4/HLS y japonés/subtitulado. El cambio de matcher anime/manga pasó las regresiones unitarias. La reproducción Android queda pendiente de un dispositivo físico o emulador.
- La consola de métricas sigue pausada y fuera de este trabajo.

## Evidencia mínima en el informe

El cierre incluye: commit, ejecuciones de Actions, pruebas ejecutadas, recorrido web (escritorio/móvil), recorrido Android (o razón concreta si no pudo hacerse), métricas HTTP del Worker y cualquier título de anime/manga que permanezca sin una fuente coincidente. No se usan frases como “todo funciona” si falta alguno de esos recorridos.

## Estado del cambio actual

- Se corrigió el estado visual del reproductor durante una solicitud de otra fuente y se actualizan sus manejadores/errores al cambiar la URL del asset.
- Los dos resolutores rechazan candidatos de anime sin coincidencia de título suficiente.
- MangaDex ya no convierte el primer resultado aproximado en la obra asociada.
- Android ya no sustituye un episodio sin stream por un video de demostración ajeno; devuelve el error del servicio para que se pueda reintentar.
- La publicación de APK, web y bundle del resolver usa Azure Run Command porque la VM Kaze es privada. La purga automática de Cloudflare requiere ampliar el alcance del token de CI; el dueño hizo manualmente la purga de esta publicación.
- La consola de métricas queda fuera de este trabajo y sigue pausada.

## Revisión de títulos clásicos solicitada el 15/12/2026

- AniList identifica [`Kaiketsu Zorro`](https://anilist.co/anime/3010) como serie de 52 episodios, [`Natsu e no Tobira`](https://anilist.co/anime/2621) como película de un episodio y [`Kaze to Ki no Uta SANCTUS: Sei Naru Kana`](https://anilist.co/anime/1637) como OVA de un episodio. “La balada del viento y los árboles” corresponde al manga relacionado con este último; no es una serie animada con capítulos semanales.
- El resolver integrado no encontró fuente para el episodio 1 de esos títulos en las consultas hechas: sub español limpio H.264, latino rápido/limpio H.264 y sub español rápido AV1. No se reporta resolución inventada ni se concluye que no exista una copia en otros catálogos.
- La búsqueda del Worker encontró los tres títulos. Su endpoint de fuentes devolvió HTTP 403 para los tres y también para el título de control Jujutsu Kaisen; por tanto, la búsqueda funciona, pero el proveedor de fuentes del Worker está rechazando las consultas de forma general.
- Como control, el resolver interno sí devolvió un MP4 real a 720p para Jujutsu Kaisen. La configuración de despliegue del Worker fija `VPS_SEGMENT_WEIGHT=0`, pero al no existir fuente resuelta para los clásicos no se pudo validar una reproducción suya a través del Worker.
