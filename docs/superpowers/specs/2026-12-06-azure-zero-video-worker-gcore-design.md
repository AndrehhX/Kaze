# Azure sin entrega de video: Worker, VPS y proveedores directos

## Intención

Mover frontend y backend JSON a Azure sin enviar bytes de segmentos de video por Azure, conservar la VPS pagada y repartir segmentos entre Worker y VPS. Este documento reemplaza el borrador Worker/Gcore 75/25; no implica publicación.

## Objetivos

- Azure atiende frontend, `/api/playback/session` y resolución JSON.
- Las URLs de manifiestos y video pasan por el Worker; el Worker entrega la mitad de segmentos y dirige la otra mitad al endpoint firmado de la VPS.
- El reparto piloto es 50 % Worker y 50 % VPS, configurable con `VPS_SEGMENT_WEIGHT` y usando `VPS_SEGMENT_BASE`.
- La entrega directa por proveedor está apagada por defecto y solo se activa manualmente después de comprobar CORS, `Referer`, rangos y reproducción en navegador.
- La comprobación live automatizada usa Playwright Chromium y el resolver local para obtener una fuente real; en Frieren T1E1 ninguno de los cinco hosts superó todos los criterios (ver `docs/streaming/STREAM_DIRECT_TEST_RESULTS.md`).
- FastEdge JavaScript permanece disponible como prueba/alternativa, no como ruta activa.
- El borrador queda local. No se despliega el Worker ni se publica una función FastEdge.

## Restricciones y riesgo aceptado

- Preservar todos los cambios locales sin commit ya presentes en el repositorio.
- No añadir contadores globales, caché de segmentos ni un sistema nuevo de cuotas en esta etapa.
- El peso 50/50 distribuye cantidad de segmentos, no bytes; no garantiza por sí solo una cuota mensual de transferencia.
- Si la VPS no está disponible, el Worker asume todo el tráfico de video y puede acercarse a su límite diario. Esta etapa no promete reproducción ilimitada al agotarse una cuota.
- Los enlaces de segmento deben tener vencimiento y una firma válida; los hosts de origen y cada redirección deben estar en allowlist y no pueden ser Azure.

## Enfoque elegido

1. Añadir un flag server-side por fuente (`zilla-hls`, `jkanime-hls`, `okru`, `mp4upload`, `yourupload`) con valor vacío por defecto. La URL conserva el proxy salvo que la fuente esté optada explícitamente.
2. Conservar el proxy Node de la VPS con allowlist, HMAC y vencimiento, reenvío de `Range` y streaming; el Worker verifica la salud de la VPS y falla de forma segura hacia entrega 100 % Worker.
3. Configurar dos destinos: Worker y VPS. `VPS_SEGMENT_WEIGHT` controla el peso VPS (50 por defecto) y el Worker recibe el complemento. La URL de Azure queda fuera de los hosts autorizados y no se emiten URLs de segmentos hacia Azure.

La VPS permanece como endpoint de segmentos. Azure atiende la web y APIs JSON; ningún origen, redirect o base de segmentos debe apuntar a Azure.

## Comprobaciones de aceptación

- Con flags directos vacíos, todas las fuentes siguen devolviendo URL proxificada. Al activar un flag, solo esa fuente puede producir URL directa.
- El test de navegador guía al usuario a comprobar manifiesto, segmentos, CORS, `Range: bytes=0-4095`, `206`, `Content-Range`, `Referer` y reproducción con búsqueda.
- El proxy VPS rechaza hosts fuera de allowlist y firmas inválidas/caducadas; conserva GET y `Range`.
- El test Worker reparte 50/50 por cantidad de segmentos, valida pesos de entorno, conserva headers de auth y no emite URL de Azure.
- `api/playback/session` y el resolver solo intercambian JSON en Azure; la URL de `grant.asset.src` no puede apuntar al host/base de Azure.

## Fuera de alcance

- Despliegue a producción, cambios de DNS o traslado de recursos Gcore.
- Caché de `206`/segmentos, contadores avanzados de GB, corte dinámico por cuotas y alertas automáticas.
- Activar cualquiera de los flags de entrega directa antes de las pruebas manuales del proveedor.
