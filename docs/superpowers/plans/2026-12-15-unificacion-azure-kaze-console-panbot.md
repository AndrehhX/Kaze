# Plan de unificación: KAZE, Orunei Console y PanBot en Azure

## Objetivo

Ejecutar KAZE, su resolver, Orunei Console y PanBot en una sola VM de Azure. Mantener GitHub Actions como builder y Cloudflare en el borde. La VM no compilará la web ni la APK, ni servirá segmentos de video.

## Inventario confirmado

- La VM actual de PanBot es `Standard_B2ats_v2`, 2 vCPU y **1 GiB de RAM**, en Chile Central. El grupo contiene VM, disco P6, IP pública, NIC, NSG y VNet.
- Azure for Students permite crear recursos solo en Canada Central, Brazil South, North Central US, Chile Central y France Central.
- `Standard_B2als_v2` (2 vCPU / 4 GiB) está disponible para esta suscripción en North Central US y no tiene restricciones de SKU allí.
- Una prueba documentada de KAZE, resolver y bot de Discord en una VPS de 2 GiB dejó 958 MiB libres en el punto más bajo; Next.js alcanzó 208 MiB de RAM durante esa prueba. La consola todavía no tiene backend ni consumo medido.
- La consola actual es un HTML de demostración. Sus métricas son ficticias y no debe publicarse como panel conectado.
- No se ha podido leer el uso actual de memoria de KAZE por SSH desde esta máquina; los alias `vps` y `panbot-azure` no resuelven aquí. La memoria actual de PanBot sí se consultó mediante Azure Run Command.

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
- **Salida a Internet de Azure**: desde el 31/03/2026 las VNet nuevas quedan privadas por defecto. Una VM sin IP pública asociada necesita una salida configurada para contactar Cloudflare, Discord, GitHub y repositorios. Para no añadir un NAT Gateway caro, la opción candidata es permitir la salida administrada dinámica de Azure en la subnet (sin recurso de IP pública adjunto) y bloquear todo el tráfico entrante con NSG; esa salida pública no es fija ni controlada por nosotros. Si se requiere subnet privada estricta, habrá que costear NAT Gateway y recalcular los meses de crédito antes de crearla.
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

- [ ] Conservar el HTML existente como referencia; reemplazar todos los números de demostración por fuentes reales o estados `sin conectar`/`sin datos`.
- [ ] Implementar Console como aplicación privada, responsive y con backend; integrar primero GitHub Actions, estado de Azure, métricas de KAZE y Cloudflare/Umami cuando haya credenciales de lectura adecuadas.
- [ ] Añadir configuración por variables nombradas y documentación; ningún valor secreto ni IP va al repo.
- [ ] Corregir workflows para un destino único: web, APK, archivos de versión y bot. Los secretos actuales todavía apuntan a VPS y PanBot separados.
- [ ] Elegir y documentar un mecanismo de despliegue sin IP pública y sin exponer SSH.

### 2. VM de destino y configuración

- [ ] Crear la VM 4 GiB en North Central US sin IP pública y con disco educativo confirmado.
- [ ] Instalar servicios con versiones fijas, usuarios separados, firewall cerrado, límites de memoria, copias y healthchecks.
- [ ] Crear un túnel persistente y rutas para web, consola y resolver; el acceso SSH administrativo debe quedar privado.
- [ ] Migrar estado de PanBot y los datos requeridos de KAZE/Redis mediante transferencia cifrada; no copiar secretos al artefacto ni a logs.

### 3. Verificación antes de corte

- [ ] Ejecutar typecheck, lint, pruebas, builds de GitHub Actions y smoke tests de servicios.
- [ ] Medir RAM, swap, CPU y carga con los cuatro procesos activos; exigir margen sostenido antes de aprobar 4 GiB.
- [ ] Probar localmente y en la VM la consola en móvil/escritorio, acciones de deploy, autenticación y estados de proveedores desconectados.
- [ ] Probar KAZE como usuario: Android y móvil web, MP4, Zilla/HLS, audio, selección de fuente y cambios 1080/720. No anunciar una resolución que la fuente no entregue.
- [ ] Confirmar que el Worker no manda segmentos a Azure y medir su cuota de solicitudes antes de cambiar su reparto.

### 4. Corte y cierre

- [ ] Cambiar rutas/DNS de Cloudflare al túnel y purgar caché cuando corresponda.
- [ ] Observar healthchecks, métricas y errores; ejecutar rollback si falla cualquier recorrido crítico.
- [ ] Tras validación de producción, retirar VM/IP/recursos de Azure antiguos y cancelar la VPS para no seguir pagando recursos duplicados.
- [ ] Cerrar el acceso y tokens que ya no se usen; verificar saldo/cargos y actualizar la consola con la fuente real de Cost Analysis.

## Bloqueos de acceso

- GitHub y Azure CLI están autenticados en el equipo.
- No hay conector MCP de Cloudflare ni CLI `cloudflared`/`wrangler` instalada y autenticada en el equipo. El token actualizado permitió leer DNS/Tunnel y Analytics de zona y Workers mediante GraphQL. La API REST antigua de Zone Analytics está retirada, así que la consola consulta GraphQL. No hay túneles existentes y no se ha hecho ningún cambio de Cloudflare. La API de lectura no confirma las concesiones de escritura; se comprobarán al crear el túnel y el registro DNS durante el corte.
- Los alias SSH locales para VPS y PanBot no están configurados. Hay que usar Azure Run Command para diagnósticos puntuales o configurar el despliegue seguro previsto.
- Por tanto, no se cambia DNS/Worker ni se hace corte hasta contar con acceso Cloudflare de mínimo privilegio y un mecanismo probado para desplegar al host privado.

## Trabajo completado en esta rama

- Se corrigieron la memoria real de la VM B2ats y los comentarios de infraestructura asociados.
- Se añadió una primera versión privada de Orunei Console con login scrypt, cookie segura, control de origen, CSRF, lectura de GitHub Actions, auditoría de despacho y endpoints de agregados Cloudflare GraphQL.
- La UI ya no afirma que producción está activa sin comprobarlo. Las analíticas reales de zona/Worker Cloudflare tienen endpoints privados y dejan datos vacíos si no hay credenciales; Umami de producto, costos, logs y estado de varios servicios continúan como prototipo.
- El despacho de web/APK está bloqueado en servidor por defecto porque los workflows todavía publican a los destinos antiguos. No se habilitará hasta validar el nuevo destino privado.
- Las pruebas de la consola pasan y se hizo una comprobación visual en Edge local, escritorio y móvil. No se desplegó nada ni se modificó ningún recurso externo.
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
