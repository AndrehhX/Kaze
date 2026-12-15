# Plan de unificación: KAZE, Orunei Console y PanBot en Azure

> Estado actualizado el 14/12/2026. KAZE y Orunei Console responden por Cloudflare Tunnel y el dueño confirmó que purgó la caché desde Cloudflare. PanBot sigue en la VM anterior; falta completar la validación y mejorar el arranque del reproductor.

## Objetivo

Ejecutar KAZE, su resolver, Orunei Console y PanBot en una sola VM de Azure. Mantener GitHub Actions como builder y Cloudflare en el borde. La VM no compilará la web ni la APK, ni servirá segmentos de video.

## Inventario confirmado

- La VM actual de PanBot es `Standard_B2ats_v2`, 2 vCPU y **1 GiB de RAM**, en Chile Central. El grupo contiene VM, disco P6, IP pública, NIC, NSG y VNet.
- Azure for Students permite crear recursos solo en Canada Central, Brazil South, North Central US, Chile Central y France Central.
- `Standard_B2als_v2` (2 vCPU / 4 GiB) está disponible para esta suscripción en North Central US y no tiene restricciones de SKU allí.
- La prueba histórica de KAZE, resolver y bot en una VPS de 2 GiB dejó 958 MiB libres; Next.js alcanzó 208 MiB. Aún falta medir los cuatro procesos juntos en la VM de 4 GiB.
- Orunei Console ya tiene backend Node, sesiones seguras, ejecuciones reales de GitHub, Analytics GraphQL de Cloudflare, DNS sin mostrar IPs de origen, edición de anuncios y respuestas controladas de PanBot. Costos Azure, Umami, métricas RUM y logs del sistema aún no están conectados.
- La consola puede editar anuncios persistentes (modal/banner/tarjeta, vigencia y frecuencia) y KAZE lee ese feed por una ruta propia. PanBot muestra mensajes recientes y permite responder en canales autorizados; se queda desconectado si faltan credenciales.
- PanBot sigue activo en su VM de 1 GiB para evitar dos instancias del bot. La conexión de administración disponible en este equipo es `vps-recovery`.
- `Standard_B2als_v2` está disponible en North Central US; la cuota regional muestra 6 vCPU libres. Hay un grupo de Azure AI existente en esa región que no forma parte de este cambio y no se tocó.
- Según el portal compartido por el dueño: crédito de estudiante restante **$99**, costo de diciembre **$0.84**, sin habilitar Pay-As-You-Go. El cómputo estimado de ~$27.45/mes cubre alrededor de 3.6 meses antes de cargos adicionales de disco/salida.
- La VM unificada `kaze-unified-vm` ya existe en `rg-kaze-unificado`, North Central US, `Standard_B2als_v2` (2 vCPU/4 GiB), disco Standard SSD de 32 GB y sin IP pública. La subnet tiene salida dinámica administrada por Azure; no se creó NAT Gateway.
- También existen Key Vault `kzkazeunified20261214`, cuenta Storage `kzkazedeploy20261214` (LRS, contenedor privado `deployments`), VNet y NSG sin reglas de entrada personalizadas. La identidad administrada de la VM lee secretos y artefactos.
- Redis, Caddy, sincronización de secretos, resolver, KAZE y Console están instalados. `cloudflared` está activo y el Tunnel tiene conexiones saludables. KAZE y Console pasan healthchecks públicos por Caddy.
- El entorno de KAZE, la clave de firma del resolver, el entorno de Console y el entorno/estado de PanBot se guardaron en Key Vault; el sincronizador del VM restaura secretos y solo repone archivos de estado de PanBot que todavía falten. PanBot sigue activo en su VM anterior y está deshabilitado en la VM nueva para evitar una sesión duplicada.
- KAZE y Console usan releases root-owned de solo lectura para sus usuarios de servicio; sus datos y la caché compartida mantienen permisos separados. La VM muestra alrededor de 3.2 GiB disponibles con KAZE, Console y resolver activos.
- `orunei.sbs`, `www.orunei.sbs` y `console.orunei.sbs` apuntan al Tunnel. `resolver.orunei.sbs` conserva su origen anterior para que los segmentos sigan fuera de Azure; no se cambió el Worker. La purga total de caché falló porque el token no tiene permiso de Cache Purge. No se retiró ningún recurso anterior.

## Arquitectura propuesta

```text
GitHub Actions ──compila──► artefactos de KAZE y Console
                                   │ despliegue autenticado
Cloudflare Tunnel ──► Caddy local ──┬─► KAZE Next.js
                                     ├─► Orunei Console
                                     ├─► Resolver
                                     └─► PanBot (solo salida a Discord)

KAZE MP4 ──► proveedor de medios
KAZE Zilla/HLS ──► Cloudflare Worker ──► proveedor de medios
```

- VM destino: `Standard_B2als_v2`, Linux, 4 GiB, North Central US, sin IP pública.
- `cloudflared` inicia conexiones salientes; Cloudflare Tunnel está disponible en todos los planes y no requiere IP pública. El túnel por sí solo no invoca Workers; solo una ruta configurada para ejecutar un Worker lo haría.
- **Salida a Internet elegida**: el dueño autorizó usar salida dinámica administrada por Azure en la subnet, sin recurso de IP pública adjunto y con reglas NSG que bloqueen toda entrada. La IP de salida puede cambiar; no es fija. No se creará NAT Gateway mientras se mantenga el límite de crédito.
- Mantener servicios separados con systemd y límites de memoria: KAZE web, resolver, Console, PanBot, Caddy, Redis si la configuración vigente lo necesita y `cloudflared`.
- Cloudflare Worker continúa resolviendo/proxyando Zilla. Verificar su configuración real antes del corte: el código usa 50 % para segmentos del resolver cuando `VPS_SEGMENT_WEIGHT` está vacío. No enviar segmentos a Azure sin medir el costo de egreso y el consumo de Workers.
- Proteger Console con Cloudflare Access y autorización en cada endpoint. Los tokens de GitHub, Azure y Cloudflare permanecen en el servidor; no se exponen al navegador.
- Despliegues desde iPad disparan GitHub Actions; el servidor compila nada. El job despliega artefactos por una vía privada autenticada, no por SSH público.

## Presupuesto orientativo

- Tarifa pública Linux de `Standard_B2als_v2` en North Central US: $0,0376/h, aproximadamente **$27,45 por 730 horas**. Una VM normal consume los $99 de crédito en unos **3,6 meses**, sin contar cargos adicionales.
- Cuatro meses de cómputo cuestan aproximadamente $109,80; el crédito de $99 deja una diferencia de $10,80. La oferta de Azure for Students tiene límite de gasto; no se debe asumir que Azure cobrará el exceso automáticamente. Para continuar tras agotar el crédito habría que aprobar el cambio a Pay-As-You-Go y cualquier cargo a un método de pago.
- Retirar la IP pública antigua evita mantener su cargo (~$3,65/mes). La VM nueva no tendría una. Confirmar el cargo real de salida y el beneficio de discos educativos en Cost Analysis.
- La VPS actual cuesta alrededor de $6/mes según el dueño. Cancelarla después del corte exitoso elimina ese gasto; durante la migración habrá un período corto de solapamiento.
- No usar Spot para producción: puede interrumpirse y no ofrece continuidad suficiente para KAZE/PanBot.

## Etapas

### 1. Preparación del producto y repositorio

- [x] Crear login privado y adaptable; integrar ejecuciones GitHub, Cloudflare GraphQL/DNS, anuncios dinámicos y operaciones limitadas de PanBot.
- [x] Reemplazar datos de ejemplo en analítica, DNS, actividad y paneles sin fuente por valores reales, guiones o estados pendientes.
- [ ] Conectar Cost Management, Umami, métricas RUM, estado de Azure y logs del servidor.
- [x] Añadir variables nombradas y documentación; ningún secreto ni IP va al repo.
- [ ] Corregir workflows para un destino único: web, APK, archivos de versión y bot. Los secretos actuales todavía apuntan a VPS y PanBot separados.
- [ ] Terminar el mecanismo de despliegue autenticado a Storage/VM y actualizar los workflows. Los workflows actuales aún apuntan a la VPS.

### 2. VM de destino y configuración

- [x] Crear la VM 4 GiB en North Central US sin IP pública.
- [x] Instalar usuarios separados, NSG sin entradas, límites de memoria, Redis, Caddy, resolver y healthchecks locales. Falta confirmar copias/retención y medir PanBot junto con los otros servicios.
- [x] Crear un túnel persistente y rutas para KAZE y Console. El resolver público conserva su ruta anterior para no pasar video por Azure.
- [x] Guardar por Key Vault los secretos de runtime y el estado inicial de PanBot; el servicio de PanBot permanece deshabilitado en la VM nueva hasta la prueba de corte.

### 3. Verificación antes de corte

- [x] Ejecutar `npm run typecheck` y `npm test` (222 aprobadas, 2 omitidas).
- [ ] Corregir los 6 errores actuales de `npm run lint` (97 warnings).
- [x] Crear en GitHub Actions y activar en Azure el artefacto de KAZE; hacer smoke tests públicos de portada, `robots.txt`, playback y Console.
- [ ] Completar smoke tests de autenticación, controles de Console y flujos privados de despliegue.
- [ ] Medir RAM, swap, CPU y carga con los cuatro procesos activos; exigir margen sostenido antes de aprobar 4 GiB.
- [ ] Probar localmente y en la VM la consola en móvil/escritorio, acciones de deploy, autenticación y estados de proveedores desconectados.
- [ ] Probar KAZE como usuario: Android y móvil web, MP4, Zilla/HLS, audio, selección de fuente y cambios 1080/720. No anunciar una resolución que la fuente no entregue.
- [ ] Confirmar que el Worker no manda segmentos a Azure y medir su cuota de solicitudes antes de cambiar su reparto.

### 4. Corte y cierre

- [x] Cambiar DNS de KAZE y Console al túnel y purgar caché (confirmado por el dueño desde Cloudflare; la API del token no permite purge).
- [ ] Observar healthchecks, métricas y errores; ejecutar rollback si falla cualquier recorrido crítico.
- [ ] Tras validación de producción, retirar VM/IP/recursos de Azure antiguos y cancelar la VPS para no seguir pagando recursos duplicados.
- [ ] Cerrar el acceso y tokens que ya no se usen; verificar saldo/cargos y actualizar la consola con la fuente real de Cost Analysis.

## Bloqueos de acceso

- GitHub y Azure CLI están autenticados en el equipo.
- El token de Cloudflare está activo y permitió crear/configurar el Tunnel y actualizar DNS. El endpoint API de purge respondió `Authentication error`; el dueño confirmó que ya purgó desde el panel.
- Azure CLI está autenticado. Run Command confirmó servicios activos y configuración válida de Caddy. Las credenciales recuperadas se transfirieron directamente a Key Vault, nunca al repo ni a los artefactos.
- El endpoint de inventario Cost Management no devolvió filas a la consulta CLI. Se conserva como referencia el saldo mostrado por el dueño y no se habilita Pay-As-You-Go.
- El corte de DNS está hecho. El resolver público y el Worker se dejaron intactos para mantener el tráfico de video fuera de Azure.

## Trabajo completado en esta rama

- Se corrigieron la memoria real de la VM B2ats y los comentarios de infraestructura asociados.
- Orunei Console tiene login scrypt, cookie segura, control de origen, CSRF, lectura de GitHub Actions, auditoría, Analytics GraphQL de zona/Worker, DNS proxied sin exponer direcciones de origen, gestión de anuncios y bandeja de respuesta de PanBot con allowlist y límite de envío.
- KAZE consulta los avisos por `/api/announcements`, con fallback al anuncio de Discord existente si la consola no está disponible. Se probó localmente que pausar el anuncio en la consola quita ese aviso de KAZE.
- Se sustituyeron los paneles no conectados por estados explícitos; Azure Cost Management, Umami, rendimiento RUM y logs del sistema permanecen pendientes.
- El despacho de web/APK está bloqueado en servidor por defecto porque los workflows todavía publican a los destinos antiguos. No se habilitará hasta validar el nuevo destino privado.
- Pasan las 16 pruebas de consola, `typecheck` y `lint` (0 errores; 96 warnings preexistentes en el repo). Edge local comprobó consola y KAZE a 390 px y 1440 px, sin desbordamiento ni errores JS.
- En esta sesión, `npm test` terminó con 222 pruebas aprobadas y 2 omitidas; `npm run typecheck`, `npm run lint` y las 16 pruebas de Console terminaron correctamente.
- KAZE y Console están publicados tras Cloudflare Tunnel; portada, `robots.txt`, Console health y `/api/playback/session` responden desde producción. Una muestra HLS tardó 10.7 s en obtener la sesión y 0.6 s en el manifiesto; sus 150 segmentos apuntan al Worker. La fuente no declara resolución y aún no se probó el primer segmento, MP4, Android ni cambios 720p/1080p. PanBot permanece en la VM anterior para evitar una conexión duplicada; la dependencia `tar` del bot mantiene alertas críticas/altas y requiere resolución antes de migrarlo.
- Las consultas GraphQL devolvieron actividad real de zona e invocaciones del Worker; las métricas son independientes y muestran su periodo y fuente.

## Criterio de finalización

La consola enseña métricas reales con fuente y hora de actualización; cada acción informa su resultado; los cuatro servicios sobreviven la prueba de carga con memoria de reserva; la reproducción mantiene el comportamiento validado; GitHub Actions despliega de forma privada; Cloudflare no enruta video por Azure; Cost Analysis confirma que el costo cabe en el presupuesto aprobado; y los recursos antiguos se retiran solo tras pasar todos esos controles.

## Referencias

- [Estado y medición histórica de la VPS](../../DEPLOY_VPS.md)
- [Compilación en GitHub Actions](../../COMPILACION_EN_LA_NUBE.md)
- [Azure for Students](https://azure.microsoft.com/en-us/free/students)
- [Especificaciones de Basv2](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/basv2-series)
- [API de precios de Azure](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices)
- [Tarifas de ancho de banda de Azure](https://azure.microsoft.com/en-us/pricing/details/bandwidth/)
- [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)
- [Costos de Workers](https://developers.cloudflare.com/workers/platform/pricing/)
