# Resultados de entrega directa

Ejecución live con Playwright Chromium el 2026-12-06. Origen web: `https://orunei.sbs`. Prueba: Frieren T1E1, usando los resolvers existentes para obtener candidatos; las URLs firmadas no se guardan porque caducan. Las peticiones de prueba no establecieron un `Referer` personalizado.

| Proveedor | URL resuelta | CORS | Range 0-4095 | Play/seek | Decisión |
| --- | --- | --- | --- | --- | --- |
| Zilla HLS | Sí | Falló; Chromium devolvió `TypeError` (CORS o red) | Falló con `TypeError` | Falló `loadedmetadata` / seek | Mantener proxy |
| JKanime HLS | Sí | No se pudo leer `Access-Control-Allow-Origin` | Respondió `206`, pero `Content-Range` no quedó expuesto | Reproducción y seek pasaron | Mantener proxy: CORS/Range no cumplen |
| OK.ru | No para este episodio | Sin prueba | Sin prueba | Sin prueba | Mantener proxy |
| MP4Upload | Sí | Falló; Chromium devolvió `TypeError` (CORS o red) | Falló con `TypeError` | Falló al abrir la fuente (`media-4`) / seek | Mantener proxy |
| YourUpload | No para este episodio | Sin prueba | Sin prueba | Sin prueba | Mantener proxy |

Ninguno de los cinco cumple todos los criterios para activar entrega directa. “Sin prueba” significa que Frieren T1E1 no produjo una URL candidata para ese host; no afirma que el host falle siempre. Repite la auditoría con otro título/episodio usando los parámetros del [procedimiento automático](STREAM_DIRECT_TESTING.md) antes de cambiar esa decisión.
