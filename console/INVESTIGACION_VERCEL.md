# Investigación: consola estilo Vercel para Orunei

**Corte de investigación:** 14 de diciembre de 2026
**Alcance:** comportamiento visible y documentación pública oficial de Vercel, con énfasis en métricas. Esto no es una especificación interna ni una copia de su infraestructura.

## Resumen ejecutivo

Vercel es más que un panel de métricas. Un equivalente completo tendría que cubrir, al menos, control de proyectos, integración con Git, builders aislados, despliegues preview/production, promoción y rollback, almacenamiento de artefactos, dominios/DNS/TLS, CDN, caché/ISR, runtime de funciones, variables y secretos, protección, logs, trazas, analítica web, métricas de rendimiento, uso/facturación y alertas.

Una VM de Azure for Students puede servir para **probar una consola propia de bajo tráfico**. No convierte a Orunei en un Vercel global: no aporta por sí sola el CDN anycast, los builders aislados, la disponibilidad multi-región ni el runtime serverless. Además, Azure for Students dispone de un crédito limitado y deshabilita la suscripción al agotarlo. No conviene usar ese crédito como promesa de hosting permanente.

**Propuesta sensata:** construir primero una consola visual propia de Orunei y conectar fuentes de métricas gradualmente. Para el plano de despliegue, aprovechar GitHub Actions que ya compila el sitio; si se necesita PaaS autogestionada real, comparar Coolify/Dokploy antes de escribir un clon de la plataforma desde cero. El prototipo de `index.html` es solo interfaz local con datos ficticios.

## Cómo se organiza Vercel

### 1. Cuenta, equipo y proyectos

- Un proyecto agrupa repositorio, deployments, dominios, variables de entorno, comandos de build, runtime, ajustes de caché, integraciones y observabilidad.
- Hay vistas de equipo y de proyecto; las métricas y el uso se pueden revisar en esos ámbitos.
- Las configuraciones relevantes incluyen framework, root directory, install/build/output commands, versión de Node, regiones de funciones, domains, variables y reglas de despliegue.
- Los proveedores Git pueden crear deployments al recibir commits o PRs. También existen CLI, REST API, deploy hooks y una opción de despliegue por arrastre.

### 2. Deployments y entornos

- Entornos base: **Local**, **Preview** y **Production**. Pro/Enterprise permiten entornos personalizados, por ejemplo `staging`.
- Un deployment representa el resultado de un build y recibe URL propia. Puede asociarse con commit, branch, environment, dominio y logs.
- En el detalle se inspeccionan build outputs, framework detectado, recursos estáticos, middleware y funciones/runtime/región.
- Acciones: ver build logs, redeploy, asignar dominio, promover una versión, controlar promoción y rollback. Vercel crea preview deployments para ramas/PR y actualiza la producción al promocionar.
- Build logs quedan ligados al deployment; los logs de runtime se consultan aparte.

### 3. Web Analytics (comportamiento de visitantes)

- **Visitors**: visitantes únicos aproximados dentro del período seleccionado.
- **Page Views**: vistas totales; un visitante puede sumar varias vistas.
- **Bounce rate**: sesiones de una sola página / sesiones totales. Eventos custom no cuentan como páginas adicionales para este cálculo.
- Desgloses/paneles: páginas, route, hostname, referrers, país, browser, device, OS; custom events y feature flags. UTM parameters se habilitan con Web Analytics Plus/Enterprise.
- Filtros por período y dimensiones; entorno Production/Preview/All (custom env disponible en planes superiores); export CSV hasta 250 filas por panel; API/CLI para consultas.
- Privacidad documentada: no cookies; el visitante se representa con un hash derivado de la petición que se renueva diariamente. Vercel filtra bots inspeccionando User-Agent.
- Tarifas documentadas en la fecha de consulta: Hobby incluye 50.000 eventos/mes y ventana de 1 mes; Pro cobra $0,03 por 1.000 eventos, con 12 meses de ventana; Web Analytics Plus añade $10/equipo/mes y amplía funciones/ventana (24 meses). Hobby pausa la recolección al exceder límites tras el período de gracia; no factura excesos.

### 4. Speed Insights (RUM / experiencia real)

- Mide experiencia real, no una prueba sintética tipo Lighthouse.
- Métricas: **LCP, CLS, INP, FCP, TTFB**, además de **Real Experience Score (RES)**.
- La vista usa P75 por defecto; permite P90/P95/P99, series temporales, dispositivo móvil/escritorio, entorno, período, hard/soft navigation y tablas por route/path/elemento. País y algunos desgloses requieren Plus.
- Soft navigations se recogen en navegadores Chromium con frameworks compatibles; TTFB no aplica a navegación soft.
- En promedio se generan 3–5 puntos de métricas por visita, según interacción/salida.
- Gratis: RES, 10.000 eventos de Speed Insights por ventana móvil de 30 días compartida por el equipo, vistas de 24h/7d; al superar límite se pausa recolección.
- Speed Insights Plus: $10/proyecto/mes en Pro, eventos adicionales $0,65 por 10.000; todos los Web Vitals y desgloses, drains y períodos mayores (Pro 30 días; Enterprise hasta 90 días según docs consultadas).

### 5. Observability, Logs y Query

**Observability** une tres preguntas: qué pasó (logs), por qué ocurrió en una petición concreta (trace) y cómo cambia en el tiempo (metrics).

Fuentes de métricas visibles en la documentación: Vercel Functions, External APIs, CDN Requests, Middleware, Fast Data Transfer, Image Optimization, ISR, Blob, Build Diagnostics, AI Gateway, Queues, External Rewrites, Microfrontends, MCP y otros productos.

Ejemplos de dimensiones:
- Funciones: invocations, error rate, route, duración/percentiles, CPU activo, CPU throttle, memoria, TTFB, cold/start type y GB-hours cuando el plan/feature lo permite.
- External APIs: hostname, llamadas, latencia, tasa de error, endpoint y ruta/function que las origina.
- CDN: requests, paths, regiones, cache behavior, bytes/transfer y bots.
- Middleware: invocations, acciones, path/rewrite.
- ISR: operaciones, cache/revalidation y duración.
- Imagen: transformaciones, formatos, tamaño original/optimizado y ahorro.
- Uso: requests, transferencia, funciones, builds, storage, cache y otros productos.

**Runtime Logs**:
- Realtime y agrupados por request; filtros por timeline/live, nivel, route, host, deployment, resource, request type/method/path, cache HIT/MISS, status, environment y branch.
- Un detalle puede incluir request ID, región, cache reason/age/TTL, datos de function/middleware, tiempos/eventos, salidas a APIs y log messages.
- Límites publicados: máximo 256 líneas por request, 256 KB por línea, 1 MB total por request. Static logs son parciales en la vista normal; drains son una ruta de exportación.
- Retención documentada en distintas páginas de Vercel en este corte: Hobby 12h de Observability (Runtime Logs menciona 1h en su tabla específica), Pro 1 día, Enterprise 3 días; Observability Plus 30 días (logs permite consultar hasta 14 días consecutivos dentro de esa ventana). La diferencia entre páginas/áreas refuerza que un clon debe etiquetar retención por fuente y plan, no asumir una sola cifra global.

**Observability Plus / Query**:
- Query permite construir series, tablas o números; filtros, group-by, agregaciones, fórmulas, CSV/JSON y notebooks.
- Requiere Pro/Enterprise y Observability Plus para la mayoría de métricas de plataforma; Web Analytics, Speed Insights y tracing tienen excepciones.
- El acceso básico existe en todos los planes, pero los desglo­ses/retención varían.
- Precio publicado para Observability Plus: $1,20 por millón de eventos; Pro nuevo/actualizado después del 3/4/2026 puede tener Plus activo por defecto.
- Importante: un request puede generar varios eventos de observabilidad (CDN + middleware + función + APIs externas, etc.). No confundir “requests” con “events” facturables.

### 6. Usage, costos y avisos

- Vista de equipo, proyecto u organización; períodos de facturación, rangos relativos o fechas custom; agrupación por producto/proyecto (equipo), equipo/producto (organización), filtros, tabla, gráfico diario/semanal/mensual y descarga CSV cuando el plan lo permite.
- Detalles de recursos pueden desglosarse por proyecto, región, ratio y promedio.
- Uso importante: Fast Data Transfer, requests/cache, functions, builds, deployment storage, artifacts, Data/Runtime Cache, ISR, Analytics/Speed/Observability events e Image Optimization.
- Vercel ofrece avisos de uso y spend management en planes elegibles; algunos pueden notificar, ejecutar webhook o pausar proyectos al alcanzar un umbral.
- El panel propio necesitaría separar **medida observada**, **cuota/límite**, **precio estimado** y **factura real**. Sin integración de billing no debe etiquetar estimaciones como gastos facturados.

## Qué significa para Orunei

### Alcance realista de “Vercel - Orunei”

**Sí es realista en fase local:** dashboard Orunei de proyectos/deployments, telemetría propia (visitas/eventos), Core Web Vitals, health checks, métricas de Worker/VPS, logs relevantes, filtros, charts, retención y alertas propias.

**No es realista prometer en una VM de estudiantes como clon completo:** CDN anycast de Vercel, sandbox/builder seguro multi-tenant, despliegues aislados y escalables, serverless global, rollback instantáneo multi-región, SLA y facturación equivalente. Eso requiere desarrollar una plataforma PaaS y operar la red/seguridad, no solo una UI.

Para el panel visual se puede tomar como referencia la organización y densidad del dashboard de Vercel, pero la marca, el logo, textos y componentes deben ser de Orunei; no se debe presentar como sitio oficial de Vercel ni reutilizar sus assets propietarios.

### Arquitectura recomendada por fases

1. **MVP visual local** (esta carpeta): navegación, Analytics, Speed Insights, Observability/Logs, Deployments y Usage con datos demo etiquetados.
2. **Datos propios de Orunei**: collector first-party con esquema versionado, consentimiento/configuración, filtrado de bots y sanitización de URL/PII. Decidir explícitamente la política de identidad/retención. Umami self-hosted procesa IP y User-Agent para calcular un identificador anónimo con salt rotatorio mensual; no conserva IP como campo estándar de analítica, pero la IP sí se procesa transitoriamente y puede aparecer en logs operativos del proxy. No describirlo como anonimato absoluto.
3. **Telemetría técnica**: exportador OpenTelemetry/logs desde web y resolver; estado de Caddy/systemd, healthchecks, CPU/RAM/disco, latencia/error por ruta y cache HIT/MISS. Cloudflare Worker exporta métricas/observability según capacidades disponibles.
4. **Deployments**: integrar GitHub Actions (runs/status/build time/commit/release/rollback) vía API/webhook firmado. El build sigue en GitHub Actions; el panel solo visualiza/controla lo autorizado.
5. **Persistencia**: agregados por minuto/hora/día; retención finita y rollups. SQLite puede valer para una maqueta/uso bajo, pero Postgres es preferible con concurrencia; una plataforma de métricas de alta cardinalidad/ClickHouse exige más RAM/CPU/operación.
6. **Azure después de prueba**: solo desplegar cuando se conozca el consumo de un día y se confirme cuota/VM/egress del plan. No mover tráfico de video a Azure Students con la hipótesis de coste cero.

## Qué aporta Umami a la analítica

Umami es una plataforma de analítica web/producto open source que puede autohospedarse; sus informes pueden integrarse como modelo de datos en la consola Orunei. No sustituye a la telemetría de infraestructura: hace falta otra fuente para CPU/RAM, logs, traces, CDN/Worker, builds y estado del resolver.

### Métricas y dimensiones

- Resumen: pageviews (vistas), visitors (sesiones únicas según identidad anónima), visits (visitas con agrupación temporal), bounces y total time. El dashboard también calcula bounce rate y visit duration. “Views”, “Visitors” y “Visits” son métricas diferentes; no deben mezclarse.
- Tiempo y comparación: fecha/rango, granularidad y comparación con período anterior/año anterior según endpoint/feature.
- Breakdown: visitors, visits, views, bounce rate y visit duration agrupados por path, query, title, referrer, país/región/ciudad, browser, OS, device, language, hostname, event/tag, UTM, ad click IDs y propiedades de sesión/evento.
- Filtros universales: igualdad, exclusión, contiene, regex y match `all`/`any`; filtros por event properties y session data son type-aware.
- Eventos: eventos custom con propiedades para interacciones y acciones de producto; se exploran con conteos, visitantes y breakdowns.
- Insights disponibles en la documentación consultada: Compare, Breakdown, Goals, Funnel, Journey, Retention, UTM, Revenue y Attribution.
  - **Goals**: conversión de visitantes por página/evento; incluye completions, median time-to-convert y breakdown.
  - **Funnel**: pasos ordenados por página/evento, ventana temporal, drop-off, conversión y opción strict-order.
  - **Journey**: rutas/pasos frecuentes, inicio, abandono y destino.
  - **Retention/Cohort**: retorno de grupos en períodos posteriores.
  - **Revenue/Attribution/UTM**: ingresos enviados como eventos y atribución a campañas/fuentes.
- Datos de rendimiento: Vitals LCP, INP, CLS, FCP y TTFB pueden aparecer junto a eventos en las versiones/instancias que los recolecten.
- API: endpoints para stats del sitio, visitas activas, series de pageviews/sessions, métricas clasificadas y reportes. La API puede filtrar fecha, path, referrer, title, query, OS, browser, device, country/region/city, hostname, language, evento, UTM, segmentos/cohorts, `eventType`, excluir bounces y combinar match `all`/`any`.

### Capacidades avanzadas de Umami v3

- **Sesiones/perfiles**: agrupar actividad y propiedades de sesión; `distinctId` puede enlazar identidades entre sesiones/rotaciones y requiere evaluación de privacidad.
- **Segments**: filtros guardados y reutilizables; **Cohorts**: grupos de visitantes por acciones y ventana temporal.
- **Annotations/Notes**: marcas en la gráfica para despliegues, campañas o incidentes, con drilldown al rango de fecha.
- **Session Replays** (v3.1): grabación de clics, scroll y navegación; muestra configurable (default documentado 0,15), masking moderado o estricto, selector de bloqueo y límite de duración. Los replays se almacenan 30 días. Requiere recorder aparte.
- **Heatmaps** (v3.2): clicks y scroll agregados por URL/ancho de pantalla; usa el recorder. Vista puede necesitar permitir frame embedding mediante CSP; no guardar screenshot individual por defecto.
- Para self-hosting estos módulos están soportados en las versiones indicadas, pero incrementan almacenamiento, ancho de banda, riesgo de capturar información sensible y coste operativo. No se activan automáticamente en el prototipo.
- La FAQ oficial indica retención indefinida de analítica normal self-hosted salvo borrado manual. Por ello, hay que implementar política de retención/rollups y backups antes de usarlo con tráfico real. Replays tienen retención propia de 30 días según su guía.

### Diferencias de identidad y privacidad

- Umami self-hosted usa por defecto un hash anónimo basado en website ID, IP procesada, User-Agent y salt rotatorio mensual. La IP no queda como columna estándar de analítica, pero se procesa al generar identidad/geolocalización y la infraestructura puede tener sus propios logs.
- Visit ID deriva de sesión y salt horario; la rotación puede dividir/renovar identidades. `distinctId` permite vinculación explícita y requiere especial cuidado.
- Geolocalización depende de headers/IP confiables del proxy. Con Cloudflare delante, configurar la confianza en headers únicamente en el origen que se controla; no aceptar `CF-Connecting-IP` arbitrario del cliente.
- En Orunei, cualquier persistencia, hashing, retención y uso de identificadores debe definirse como decisión de producto/privacidad. El mock no almacena ni envía datos.

### Cómo unir Umami con la consola Orunei

1. Consumir su API **desde backend** (token API solo servidor) o recibir exports desde una instalación propia; nunca poner credenciales en el navegador.
2. Usar Umami para experiencia de usuarios/producto: vistas, visitas, canales, regiones, eventos, conversiones y retención.
3. Usar Cloudflare/GitHub/OTel para infraestructura: edge requests/cache/bandwidth, Worker invocations/errors, resolver latency/health, build/deploy state, CPU/RAM/disk.
4. Homogeneizar rangos horarios, zona horaria, environments, website/project IDs, route/path, nomenclatura, unidad y comparación; mostrar fuente y “actualizado en”.
5. Mantener el panel neutro: decir “estimado” para métricas calculadas; la fuente de verdad de coste es Azure Cost Management/Cloudflare Billing.

## Azure for Students: límites para el plan

- Microsoft publica $100 de crédito para los primeros 12 meses, sin rollover; al agotarse o vencer, la suscripción se deshabilita hasta actualizarla.
- Cuotas, regiones y familias VM pueden estar restringidas; disponer de crédito no garantiza que una SKU esté permitida/disponible.
- Un panel liviano de telemetría puede ser viable como experimento. Un servicio “24/7 sin preocupaciones” no: el crédito puede agotarse y el servicio queda detenido.
- Inbound a Azure no se factura en la tarifa pública; el egress sí. La tarifa varía por región origen/destino. Por tanto, dashboard/control plane con poco tráfico es muy distinto a servir video.
- Antes de alojarlo: comprobar en el portal real saldo, región/SKU permitida, discos/IP pública, límites y precio de salida. No se creó ningún recurso ni se cambió Azure.

## Qué hay implementado aquí

`index.html` es un prototipo de interfaz: Orunei Console, estilo oscuro/monocromo de panel técnico, navegación local y visualizaciones demo. No usa Vercel SDK, no conecta Vercel, Cloudflare, GitHub, Supabase ni Azure; no envía datos ni contiene claves. Las cifras se marcan como demostración.

## Fuentes oficiales consultadas

- [Vercel Web Analytics](https://vercel.com/docs/analytics)
- [Using Web Analytics](https://vercel.com/docs/analytics/using-web-analytics)
- [Web Analytics limits/pricing](https://vercel.com/docs/analytics/limits-and-pricing)
- [Web Analytics custom events](https://vercel.com/docs/analytics/custom-events)
- [Speed Insights](https://vercel.com/docs/speed-insights)
- [Speed Insights metrics](https://vercel.com/docs/speed-insights/metrics)
- [Speed Insights limits/pricing](https://vercel.com/docs/speed-insights/limits-and-pricing)
- [Vercel Observability](https://vercel.com/docs/observability)
- [Observability insights](https://vercel.com/docs/observability/insights)
- [Observability Plus pricing and limitations](https://vercel.com/docs/observability/observability-plus)
- [Runtime Logs](https://vercel.com/docs/logs/runtime)
- [Query](https://vercel.com/docs/query)
- [CLI metrics catalog](https://vercel.com/docs/cli/metrics)
- [Usage and spend](https://vercel.com/docs/pricing/manage-and-optimize-usage)
- [Deployments](https://vercel.com/docs/deployments)
- [Environments](https://vercel.com/docs/deployments/environments)
- [Projects](https://vercel.com/docs/projects)
- [Domains](https://vercel.com/docs/domains)
- [Project Settings catalog](https://vercel.com/docs/project-configuration/project-settings)
- [Vercel dashboard features](https://vercel.com/docs/dashboard-features)
- [Vercel command menu](https://vercel.com/docs/dashboard-features/command-menu)
- [Vercel Firewall](https://vercel.com/docs/vercel-firewall)
- [Cron jobs / schedules](https://vercel.com/docs/cron-jobs)
- [Azure for Students offer](https://azure.microsoft.com/en-us/free/free-account-students-faq)
- [Azure bandwidth pricing](https://azure.microsoft.com/en-us/pricing/details/bandwidth)
- [Coolify self-hosted PaaS](https://coolify.io/docs)
- [Umami documentation](https://docs.umami.is/docs)
- [Umami metric definitions](https://docs.umami.is/docs/metric-definitions)
- [Umami breakdown](https://docs.umami.is/docs/breakdown)
- [Umami filters](https://docs.umami.is/docs/filters)
- [Umami insights](https://docs.umami.is/docs/insights)
- [Umami Goals](https://docs.umami.is/docs/goals)
- [Umami Funnel](https://docs.umami.is/docs/funnel)
- [Umami Journey](https://docs.umami.is/docs/journey)
- [Umami Retention](https://docs.umami.is/docs/retention)
- [Umami Segments](https://docs.umami.is/docs/segments)
- [Umami Cohorts](https://docs.umami.is/docs/cohorts)
- [Umami Session Replays](https://docs.umami.is/docs/replays)
- [Umami Heatmaps](https://docs.umami.is/docs/heatmaps)
- [Umami Annotations](https://docs.umami.is/docs/annotations)
- [Umami self-host FAQ and retention](https://docs.umami.is/docs/faq)
- [Umami website stats API](https://docs.umami.is/docs/api-reference/get-website-stats)
