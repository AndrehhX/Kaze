# Compatibilidad iOS / Safari del reproductor

Estado a 22/12/2026. Última auditoría sin iPad físico: lo que se pudo probar en Safari de
escritorio (emulación) y lo que se revisó en código. Marca honesta de lo que falta.

## Cómo reproduce KAZE en Apple

| Pieza | iOS / iPadOS | Escritorio |
| --- | --- | --- |
| Motor HLS | `<video>` nativo (`canPlayType("application/vnd.apple.mpegurl")`) | hls.js (MSE) |
| MP4 directo | `<video src>` con `Range` al CDN | igual |
| Selección de códec | `codecPreference: "h264"` (sin AV1) | `av1` por defecto |
| Subtítulos | `<track>` propios + pistas en banda del manifiesto | igual |
| Pantalla completa | `playsInline` + fullscreen del contenedor | igual |

## Matriz de casos

| Caso | Entrada | Resultado | Notas |
| --- | --- | --- | --- |
| HLS por proxy del Worker | `stream.m3u8` | ✅ | El Worker reescribe variantes, `EXT-X-KEY`, `EXT-X-MAP` y `EXT-X-MEDIA` (test `cloudflare-worker-split`). |
| Segmentos con `Range` | segmento `.ts` / `.m4s` | ✅ | Worker y proxy de la VPS reenvían `Range` y devuelven 206 + `Content-Range`. |
| Reanudar a mitad | `currentTime` | ✅ (código) | Probado en Safari escritorio; falta iPad físico. |
| Claves AES-128 | `EXT-X-KEY` | ✅ | La URI de la clave pasa por el proxy y no se descifra en el cliente. |
| fMP4 (`EXT-X-MAP`) | init segment | ✅ | La URI del init segment también se reescribe. |
| Subtítulos en banda | `EXT-X-MEDIA:TYPE=SUBTITLES` | ✅ | Se enumeran en nativo desde `video.textTracks` (antes solo se veían con hls.js). |
| Subtítulos sidecar | `<track src>` | ✅ | Requiere CORS; el Worker responde `Access-Control-Allow-Origin: *`. |
| Cambio de pista de audio | `video.audioTracks` (Safari) | ✅ (código) | No estándar: puede variar entre versiones de iOS; falta iPad físico. |
| AV1 en iOS viejo | master con `av01` | ✅ | anikoto se descarta si solo ofrece AV1 cuando se pide `h264`. |
| PiP / AirPlay | controles nativos | ⚠️ | Depende de la versión de iOS; no se pudo probar sin dispositivo. |
| Pantalla completa en iPhone | fullscreen del contenedor | ⚠️ | Falta iPad/iPhone físico para confirmar. |

## Cambios de esta ronda

- `use-hls.ts`: en reproducción nativa se enumeran pistas de subtítulos y de audio del
  propio `<video>` (antes solo aparecían las del lado de hls.js).
- `setAudio` ahora cambia la pista también en nativo (`video.audioTracks`).
- anikoto fuerza preferencia `h264` cuando el cliente la pide y rechaza maestros solo AV1.
- Test del Worker para `EXT-X-KEY` / `EXT-X-MAP` (fMP4).

## Lo que no se pudo comprobar

- iPad/iPhone físico: PiP, AirPlay, pantalla completa real y cambio de audio en iOS.
  Cuando haya un dispositivo, repetir la matriz marcando cada caso.
