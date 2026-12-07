# Plan urgente de optimización y mudanza de Orunei a Azure

**Azure debe reemplazar únicamente la VPS 2. Cloudflare Workers Free conserva su mitad del video. Las fuentes, la calidad y la disponibilidad de reproducción se mantienen como requisitos.** Los primeros 100 GB de salida son la meta gratuita. Se puede usar parte del crédito de Estudiantes para los extras y la transferencia adicional. El corte total depende de demostrar que el tráfico de la mitad de Azure cumple el presupuesto con tráfico representativo.

## Auditoría de transferencia del 5 de diciembre de 2026

**Dictamen operativo: no cabe en 100–150 GB al mes con el tráfico, las fuentes y la calidad actuales.** La ruta de video del origen ya envió 306.63 GB en siete días. Conservar el reparto actual exige reducir cerca del 90 % de los bytes de esa ruta para llegar a 150 GB mensuales y del 93 % para llegar a 100 GB. El cálculo reserva 12.34 GB al mes para las demás rutas, al ritmo de la semana medida.

| Medición | Ventana | Resultado |
| --- | --- | --- |
| Cloudflare Analytics → Origin, todas las rutas de `orunei.sbs` | Últimos 7 días | 309.51 GB |
| El mismo informe filtrado por `Path equals /api/stream/seg` | Últimos 7 días | 306.63 GB (99.1 %) |
| Resto de rutas de la zona, por diferencia | Últimos 7 días | 2.88 GB |
| Origen, todas las rutas | Últimos 30 días | 501.11 GB |
| Origen, solo `/api/stream/seg` | Últimos 30 días | 490.12 GB |
| Contador TX de `eth0` de la VPS, todos los servicios | 5.59 días desde el arranque | 250.89 GB enviados, 44.90 GB/día |
| Captura de cabeceras TCP y contadores, sin guardar paquetes | Tres minutos después del despliegue | 112.80 MB de TX externo, 109.58 MB de respuestas del resolver y 0.86 MB de respuestas de Next.js en loopback, con cero paquetes descartados por el kernel |

El tráfico de Cloudflare se leyó en la métrica **Origin data transfer**, mientras que el contador de red incluye también tráfico fuera de Cloudflare, cabeceras de red y otros servicios. Las dos mediciones se solapan. Los contadores de loopback sirven para atribuir tráfico en esa muestra. Los bytes de Supabase, imágenes externas y respuestas servidas enteramente por Workers quedan fuera de la transferencia Azure mientras sigan su ruta actual. [Panel de origen](https://dash.cloudflare.com/19ea7004be7696f354a9baa67ab3f880/orunei.sbs/analytics/origin?time=7d)

- El ritmo de siete días proyecta **1,326 GB en 30 días**. El contador de red proyecta **1,347 GB** en la misma unidad. Con la tarifa Premium para un origen norteamericano y los primeros 100 GB gratis, el escenario reciente cuesta unos **USD 107/mes solo en salida**. Incluso los 501.11 GB observados en los 30 días previos costarían unos USD 35 al mes antes de la IP. [Tarifa de salida de Azure](https://azure.microsoft.com/en-us/pricing/details/bandwidth/)
- Se consultaron 19 combinaciones de episodio, audio y servidor en producción. Las cinco listas HLS con reparto fueron Naruto, Hunter x Hunter, Kimetsu, Frieren y Jujutsu Kaisen, todos en latino. Repartieron 50 % de fragmentos con el Worker, con diferencia de uno cuando la lista tenía longitud impar. Los diez GET de rango del proxy respondieron 206 con CORS. El mismo rango directo, con el origen y el referente de Orunei, respondió 403 y sin CORS en los diez casos. Las otras 14 combinaciones devolvieron MP4 servido por el Worker y quedan fuera de esta prueba del tramo Azure. Los cinco HLS también devolvieron el mismo manifiesto de origen al solicitar H.264 y AV1.
- Una sesión nueva de navegador en el episodio HLS de Naruto hizo cero solicitudes de video sin tocar Play. Tras ocho segundos de reproducción a 1080p, el navegador recibió 2.63 MB del resolver, 2.80 MB del Worker y conservaba 34 segundos de video por delante. En una sesión nueva a 35 segundos, recibió 2.72 MB del resolver, 6.89 MB del Worker y tenía 39 segundos de video por delante. El buffer deja margen para ahorrar en abandonos. Cuantificarlo requiere datos representativos de cuánto se ve en cada sesión y de los reintentos, respetando arranque, reanudación y estabilidad de reproducción. Este ensayo de reproducción se hizo en el navegador web.

La muestra por fuente mide compatibilidad y no representa por sí sola todas las reproducciones del catálogo. El dictamen de capacidad se sostiene con el histórico medido y el tráfico del host. Para cambiarlo hace falta una ruta de entrega que demuestre el ahorro completo con las mismas fuentes, calidad y funciones, mediante una medición por bytes durante tráfico representativo.

## Piloto de Gcore y respaldo del Worker

El recurso de prueba usa un dominio de Gcore con certificado compartido, origen HTTPS y caché respetando el origen. Sirve únicamente el HLS público de demostración de Mux. El recurso no usa la VPS 2 ni Azure como origen y no requiere cambios de DNS en Orunei. [Ajustes del piloto](https://portal.gcore.com/cdn/resources/1826100/settings)

### Prueba real de un segmento de Orunei a través de Gcore

El 5 de diciembre se creó el recurso aislado `orunei-segment-test-261205.gcorecdn.com` (ID `1833046`), con origen HTTPS `resolver.orunei.sbs`, CORS `*` y la cadena de consulta intacta. El recurso Mux anterior (`1826100`) y las rutas de producción no se modificaron. Tras la propagación de Gcore, un segmento HLS real de Naruto (audio latino, H.264) pasó por el Worker y el resolver: el manifiesto tenía 145 segmentos, 72 firmados hacia la VPS. La VPS y Gcore devolvieron el segmento completo de **1.605.274 bytes** con HTTP 200 y `video/mp4`; sus SHA-256 coincidieron. Gcore también devolvió el mismo rango `bytes 0-4095/1605274` con HTTP 206 y CORS. Una segunda descarga completa mostró `Age: 1`, señal de que Gcore guardó ese objeto en caché. Las pruebas iniciales, antes de la propagación, respondieron `503 Default Vhost`.

**Condición antes de cualquier ruta de producción:** el resolver responde los GET completos de segmentos con `Cache-Control: public, max-age=86400, immutable`, aunque los enlaces firmados caducan en seis horas. La caché de Gcore puede servir un objeto después de que la firma haya caducado. Por eso el ensayo confirma que Gcore transporta y cachea bytes reales, pero no autoriza conectar el tráfico de usuarios todavía. Antes hay que validar la firma en el borde para cada petición o aplicar una política de caché que no sobreviva al vencimiento del enlace.

El 6 de diciembre se dejó inicialmente desactivada la opción **CDN caching**, pero eso no forzó el bypass: el recurso seguía en modo **Origin controlled** y respetaba el `Cache-Control: public, max-age=86400, immutable` del resolver. Las descargas reales mostraron respuestas repetidas de 1.605.274 y 1.022.157 bytes con `Age` creciente. Se corrigió el recurso de prueba a **CDN controlled → Do not cache**, que ignora los encabezados de caché del origen para respuestas 200/206; el panel confirmó el guardado. Tras la propagación, una URL nueva respondió desde origen y Gcore con HTTP 200, **558.577 bytes**, SHA-256 idéntico y CORS `*`. Tres GET idénticos por Gcore devolvieron `Cache: MISS` y no incluyeron `X-Cached-Since`, así que el segmento no quedó almacenado. Gcore documenta `Cache: HIT/MISS` y `X-Cached-Since` como señales de caché ([guía de Gcore](https://gcore.com/learning/cut-egress-costs)). Producción, el recurso Mux y el reparto Worker/VPS siguen sin cambios.

- Medición de referencia del 5 de diciembre en ventanas de 24 horas cercanas: 64.170 invocaciones del Worker y 51.650 solicitudes al origen de `/api/stream/seg`, con 55,88 GB. Transferir aproximadamente la mitad de esas solicitudes al Worker proyecta 90.000 invocaciones. La cuota Free de 100.000 es por cuenta y se reinicia a medianoche UTC. Reservar margen para los demás Workers, los picos y los reintentos.
- Con la división de HLS 75/25, Gcore absorbería unos 657 GB al mes según la última semana o unos 838 GB si se repitiera el período de 24 horas medido. A 50/50, la proyección semanal para Gcore es 1.314 GB al mes. El límite publicado de Gcore es 1 TB mensual. La capacidad de respaldo depende de cuánto saldo de transferencia quede cuando el Worker falle.
- Para que el respaldo cubra tanto una reproducción ya iniciada como una nueva, hace falta una lista HLS de respaldo que se pueda obtener fuera del Worker y un reintento del segmento desde un origen que valide el acceso. El reproductor web funciona con hls.js en Edge y usa HLS nativo en Apple cuando está disponible. Verificar ambos y Android antes de cambiar el tráfico.
- Gcore empezó a entregar el manifiesto HTTPS alrededor de las 10:16 de Guatemala, unos once minutos después de crear el recurso. En el video de demostración, entregó el manifiesto con HTTP 200 y el rango del segmento con 206 y CORS. Un rango de 4.096 bytes fue idéntico en Mux, el Worker y Gcore. El segmento completo de 5.312.128 bytes también tuvo un HIT de caché en Gcore.
- El prototipo aislado en Edge con hls.js reprodujo desde Gcore cuando el primer manifiesto del Worker recibió un HTTP 503 simulado. En una segunda prueba sirvió inicialmente tres de cada cuatro segmentos por el Worker. Después de un salto a 3:01, el primer segmento del Worker falló de forma simulada, el prototipo lo volvió a pedir a Gcore y siguió a 1080p sin errores fatales ni llamadas al resolver de la VPS. El respaldo permanece en el prototipo. Falta verificar una fuente de producción que permita esta entrega y repetir en los clientes antes del corte a Azure.
- La configuración del piloto tiene CORS `*`, también en respuestas de error. Se volvió a medir: manifiesto `200`, segmento `206`, rango válido, 5.312.128 bytes idénticos y caché `HIT`. La segunda prueba de contingencia volvió a reproducir a 1080p con un error simulado del Worker.
- `orunei-monitor` quedó desplegado con comprobaciones sintéticas de playlist y rango para el Worker y Gcore, cada cinco minutos. Sus dos pruebas unitarias, las 176 pruebas del proyecto, lint (cero errores) y TypeScript pasan. El `dry-run` incluyó solo ese monitor y su binding `STATE`; el endpoint desplegado devuelve los cinco checks (`web`, `home`, `resolver`, `stream_worker`, `stream_gcore`) con `fails: 0` y `down: false`. El Worker de video y su reparto de producción siguen sin cambios al 50/50.

## Presupuesto comprobado

| Medición | Implicación |
| --- | --- |
| 1.38 TB mensuales proyectados de la VPS 2 | Corresponde a la parte que hoy descarga desde la VPS con el reparto 50/50. Para quedar en 100 GB, Azure tendría que evitar cerca del **93 %** de esa salida total. |
| Workers Free | El Worker registró 57,480 invocaciones en 24 horas y 337,140 en siete días con el reparto activo. Su límite de cuenta es de 100,000 solicitudes por día UTC. |
| Una IPv4 Standard | A USD 0.005/h equivale a USD 43.80 al año si se cobra íntegra. Presupuestar **USD 6 al mes** para todos los extras de Azure, o USD 72 al año y USD 28 de reserva. Con esa IP y el resto destinado solo a salida a USD 0.087/GB, el límite de planificación es **aproximadamente 127 GB al mes**. Confirmar la tarifa de la región y cualquier otro cargo antes del corte. |
| Optimización del reproductor | La carga de un episodio sin pulsar Play llegó a 1.19 MB en la auditoría. Evitar esa descarga ahorra bytes abandonados. Las reproducciones completas todavía transfieren su video. |

Las tarifas de Azure incluyen los primeros 100 GB al mes de salida a internet. Las alertas de presupuesto son de seguimiento. Se mantiene el límite de gasto de la suscripción, que protege el crédito de un upgrade involuntario pero puede desactivar servicios si el crédito se agota. [Transferencia de Azure](https://azure.microsoft.com/en-us/pricing/details/bandwidth/) · [Azure para Estudiantes](https://azure.microsoft.com/en-us/free/students) · [Límites de Workers](https://developers.cloudflare.com/workers/platform/limits/)

## Objetivo mínimo de 6 meses y objetivo de 12 meses

| Horizonte | Gasto objetivo en Azure | Salida mensual de referencia | Reducción frente a 1.38 TB |
| --- | --- | --- | --- |
| 6 meses | USD 13/mes, USD 78 en total y USD 22 de reserva | 207 GB | 85 % |
| 12 meses | USD 6/mes, USD 72 en total y USD 28 de reserva | 127 GB | 91 % |

Ambos escenarios consideran una IPv4 de USD 3.65/mes, VMs y discos cubiertos y el resto a USD 0.087/GB por encima de los 100 GB incluidos. Restar del margen cualquier otro gasto. Para aprobar el corte, medir bytes servidos del video con calidad y fuentes equivalentes, y comprobar que los aciertos de caché realmente eviten salida de Azure. Una prueba local elimina descargas antes de Play; su impacto mensual se comprueba con tráfico real.

Con los 1,380 GB actuales, la transferencia costaría alrededor de USD 111 al mes antes de la IP con la ruta Premium de Norteamérica. La ruta por el ISP, si está disponible para el despliegue y pasa las pruebas de latencia, cuesta USD 0.08/GB y reduce esa proyección a USD 102.40. Sigue haciendo falta eliminar la mayor parte de la transferencia. [Precios de transferencia](https://azure.microsoft.com/en-us/pricing/details/bandwidth/)

En producción, dos listas del mismo episodio entregaron URLs firmadas distintas para el mismo fragmento. Al repetir una URL exacta en tres peticiones de rango, Cloudflare reportó un MISS y dos HIT. Los términos del CDN gratuito exigen un servicio de pago apto para entregar video a este volumen, así que el presupuesto asigna cero ahorro a esa caché. Si se evalúa un servicio habilitado para video, el ahorro se mide por bytes en las regiones de los usuarios, descontando su costo y conservando las validaciones y la caducidad. [Términos del CDN](https://www.cloudflare.com/service-specific-terms-application-services/)

## Hoy, 5 de diciembre

- [x] Descargar las copias de Supabase y Storage fuera de la VPS 2. La del 5 coincide con el SHA-256 de la VPS. Están disponibles 39 objetos de Storage.
- [x] Ensayar la recuperación de 5,673 filas de progreso en una base temporal y de una imagen de Storage. La restauración integral de Auth requiere su propio procedimiento.
- [x] Implementar el inicio bajo demanda y la deduplicación de progreso en web. Pasaron las cuatro pruebas de regresión de progreso y una primera prueba de navegador del botón Play, cero solicitudes HLS antes del clic y reproducción después.
- [x] Compilar el release, verificar TypeScript y lint, y correr las 174 pruebas unitarias.
- [x] Publicar el botón animado en la VPS 2 (`20261205-103132`). En producción, con vista móvil, el episodio de prueba mostró el botón nuevo, hizo cero solicitudes de video antes del toque y empezó a reproducirse después. Falta medir el ahorro mensual.
- [ ] Preparar el destino de prueba en Azure una vez confirmada la disponibilidad de la VM y autorizada su creación. Presupuestar una IPv4 como referencia. El permiso de publicación de hoy cubre la VPS 2.

## Mañana, 6 de diciembre

- [ ] Probar la web en Azure con un origen de ensayo. Pasar primero Next.js, Caddy, Redis para push, PanBot y los crons cuando el destino y su costo estén confirmados. Validar login, catálogo, progreso, manga, salas, APK, push y copias. Activar una sola instancia del bot y de los crons al cambiar producción.
- [ ] Probar el resolver y los segmentos en Azure con el reparto actual. Comparar el mismo video en los dos destinos, sin alterar la calidad ni cortar sesiones por cuota. Verificar manifiestos, rangos, audio, subtítulos, reanudación, Safari y Android.
- [ ] Medir bytes de video, bytes de la web y solicitudes de la cuenta Worker por separado. La cifra clave es el tráfico real por reproducción, incluidas las revisitas y los reintentos. Usar los GB medidos de Azure para contrastar el pronóstico de costos.
- [ ] Medir qué fuentes de la mitad de la VPS permiten entregar sus archivos directamente al reproductor con sus URLs vigentes, CORS y rangos. Conservar el proxy como respaldo y comprobar la misma calidad, pistas y controles en web y Android. Contabilizar los bytes que vuelven al proxy. Medir también precarga, cancelaciones y reintentos mientras se reproduce para saber cuánto tráfico se puede eliminar de forma independiente de las fuentes.
- [ ] Validar el objetivo de seis meses con una proyección de hasta USD 13 al mes y el de doce meses con hasta USD 6 al mes. Usar un período representativo que incluya picos, cotejar la transferencia con las métricas de Azure y configurar avisos de costo y salida. Los avisos no interrumpen la reproducción. Si se supera el presupuesto de seis meses o falla alguna fuente, mantener el destino en prueba y presentar la proyección antes del corte.

## Puntos de implementación

- La carga bajo demanda conserva el reproductor existente y comienza al pulsar Play o al continuar desde una reproducción. Cambios en `src/components/player/watch-client.tsx` y pruebas en `tests/e2e/stream-start.spec.ts`.
- El guardado local de progreso continúa. Los envíos iguales se agrupan por cuenta y episodio. Cambios en `src/stores/progress.ts` y `src/lib/data/remote.ts`, con regresiones en `tests/unit/progress-sync.test.ts`.
- Migrar las suscripciones de Redis para los avisos y conservar el origen `resolver.orunei.sbs` y su firma. Eso permite que sobrevivan los enlaces todavía vigentes. Verificar volver al origen anterior antes del corte y mantener disponibles las copias fuera de la VPS.
- El cambio de sincronización Android se prepara y se prueba por separado. El plan de restauración y despliegue parte de la [guía de mudanza](../../GUIA_MUDANZA_VPS.md), el [mapa de producción](../../SISTEMA_ACTUAL_Y_SERVICIOS.md) y la [guía de despliegue](../../DEPLOY_VPS.md).
