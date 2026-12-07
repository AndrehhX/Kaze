# Prueba rápida de entrega directa

La entrega directa está apagada por defecto. En el servidor local, configura únicamente el proveedor que vas a probar:

```env
ORUNEI_DIRECT_MEDIA_PROVIDERS=zilla-hls
```

Valores admitidos: `zilla-hls`, `jkanime-hls`, `okru`, `mp4upload`, `yourupload`. Reinicia el servidor después de cambiar el entorno. Los proveedores restantes siguen usando el Worker.

## Auditoría automática con Chromium

Con el origen de la web accesible y el Chromium de Playwright instalado, la suite resuelve candidatos reales para Frieren T1E1 usando los extractores del proyecto. Desde PowerShell:

```powershell
$env:ORUNEI_DIRECT_LIVE = '1'
$env:DIRECT_TEST_WEB_ORIGIN = 'https://orunei.sbs'
npm test -- --run tests/unit/direct-media-live.test.ts --silent=false --reporter=verbose
```

Puedes cambiar el anime/episodio con `DIRECT_TEST_ANILIST_ID`, `DIRECT_TEST_MAL_ID`, `DIRECT_TEST_TITLE`, `DIRECT_TEST_ROMAJI` y `DIRECT_TEST_EPISODE`. El test abre el sitio como origen real, no establece un `Referer` personalizado, comprueba CORS de manifiesto/segmento y `Range`, y reproduce y busca en Chromium. Imprime una fila por host y recomienda mantener el proxy si falla cualquier comprobación o no se encuentra URL para ese proveedor.

## Comprobación en navegador

Haz la prueba desde la web real/local en la que se reproduce el anime, con DevTools → Network abierto y caché desactivada:

1. Activa solo un proveedor y abre un episodio que tenga esa fuente. Confirma que la petición de manifiesto o MP4 va al host del proveedor, no a `/api/stream/proxy`.
2. Para Zilla y JKanime, inspecciona el manifiesto y un segmento `.ts`/`.m4s`. Para los otros hosts, inspecciona el MP4. Las respuestas deben permitir el origen de la web mediante `Access-Control-Allow-Origin` (o `*`); verifica que la consola no muestre un error CORS.
3. En DevTools → Network → selecciona un segmento/MP4 → Edit and Resend, solicita `Range: bytes=0-4095`. La respuesta debe ser `206 Partial Content`, con `Content-Range: bytes 0-4095/<total>` y un cuerpo de hasta 4096 bytes. Si el host ignora el rango, marca el proveedor como no apto.
4. Confirma que funciona sin un `Referer` personalizado. El navegador no permite fijar manualmente el header `Referer`; observa si la petición directa normal funciona y no depende del Referer que el Worker agregaba.
5. Reproduce al menos un minuto y haz seek hacia delante y atrás. Repite en Chromium y, si usas Safari/iOS, con HLS nativo.
6. Si falla cualquiera de CORS, rango, Referer implícito, carga o seek, quita el proveedor de `ORUNEI_DIRECT_MEDIA_PROVIDERS`.

## Mapa de proveedores activos

| Clave | Salidas de resolución |
| --- | --- |
| `zilla-hls` | AnimeAV1 → Zilla HLS |
| `jkanime-hls` | JKAnime → HLS |
| `okru` | Latanime → OK.ru |
| `mp4upload` | AnimeAV1, Latanime, MonosChinos, AnimeFLV → MP4Upload |
| `yourupload` | AnimeAV1, Latanime, MonosChinos, AnimeFLV → YourUpload |

El flag es server-side: no uses `NEXT_PUBLIC_`. La allowlist de host del helper evita que habilitar una clave convierta un host no relacionado en URL directa.
