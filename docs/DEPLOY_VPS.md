# Deploy en VPS: estado y guía de uso

> **Nota (30/12/2026):** Guía histórica de la fase VPS 2 (`ssh vps`, 8/12/2026). Actualmente la compilación y el despliegue automatizado de web, resolver y APK apuntan a la VM privada de Azure `kaze-unified-vm` mediante GitHub Actions y Azure Run Command; consulta [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md) y [`deploy/azure-unified/README.md`](../deploy/azure-unified/README.md). La sección §4 (vigilancia y copias de Supabase) y `informes/PLAN_MIGRACION_VPS.md` siguen vigentes como referencia operativa.

## Estado

| Fase | Estado |
| --- | --- |
| 0. Código (`standalone`, IP real tras Cloudflare, Analytics solo en Vercel, scripts `deploy/`) | ✅ hecho |
| 1. VPS preparada (usuario `orunei`, servicio systemd, `.env`, Caddy, auto-reinicio) | ✅ hecho |
| 2. Primer deploy y pruebas | ✅ hecho: 18 rutas en 200, playback OK, prueba de carga OK |
| 3. Cambiar `www` a la VPS en Cloudflare | ✅ hecho: VPS 2 (`ssh vps`) es producción |
| 4. Vigilancia | ✅ auto-reinicio en la VPS · ⏳ monitor externo (opcional, sección 4) |
| 5. Mudanza a otra VPS | ✅ scripts listos (sección 5) |

### Prueba de carga real en la VPS (1 vCPU / 2 GB, con resolver y bot de Discord corriendo)
| Fase | Resultado |
| --- | --- |
| 10 usuarios simultáneos, 20 s | **48,6 pet/s**, p95 291 ms, 0 errores |
| 40 usuarios simultáneos, 15 s | **72,6 pet/s**, p95 991 ms, 0 errores |
| RAM de Next (pico) | **208 MB** (umbral `MemoryHigh`: 850 MB; máximo `MemoryMax`: 1000 MB) |
| RAM libre de la VPS (mínimo) | **958 MB** |

Tu tráfico actual ronda 0,5 pet/s de media: margen de sobra.

## 1. Cómo funciona

```
Cloudflare ──► VPS :80 Caddy ──► 127.0.0.1:3000  servicio systemd "orunei-web" (usuario orunei)
                                  /opt/orunei-web/current -> releases/<fecha>
                                  /opt/orunei-web/shared/.env      (variables, chmod 600)
                                  /opt/orunei-web/shared/cache     (caché ISR persistente)
```
- **Compilar en la nube (GitHub Actions)**, nunca en la VPS. El PC ya no compila: los scripts locales quedan como respaldo. Detalle completo en [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md).
- Cada deploy crea una carpeta nueva en `releases/`; **no se borra ninguna** (cada una ocupa ~55 MB y hay 40 GB libres).
- Un cron revisa cada 2 min que la web responda y, si no, reinicia el servicio.

## 2. Desplegar una nueva versión

**Forma normal (nube):** cada push a `main` compila la web en GitHub Actions sin desplegar. Para publicar, lanza el workflow con despliegue (o desde la pestaña Actions):

```powershell
gh workflow run build-web.yml -f deploy=true
```

Compila (~4 min), sube el paquete (~29 MB), activa el release, purga Cloudflare y comprueba. **Si la versión nueva no arranca, vuelve sola a la anterior.** Detalle completo en [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md).

**Respaldo (si Actions no está disponible):** compilar en el PC como antes:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\deploy-vps.ps1
```

Volver atrás a mano:
```powershell
ssh vps "ls /opt/orunei-web/releases"
```
```powershell
ssh vps "ln -sfn /opt/orunei-web/releases/<RELEASE> /opt/orunei-web/current && systemctl restart orunei-web"
```

Ver logs y estado:
```powershell
ssh vps "systemctl status orunei-web --no-pager; journalctl -u orunei-web -n 50 --no-pager"
```

> Las `NEXT_PUBLIC_*` se fijan **al compilar**: en la nube van en el secreto `ENV_PRODUCTION_LOCAL` (solo esas líneas; la `SUPABASE_SERVICE_ROLE_KEY` nunca entra al build) y en tu PC en `.env.production.local` (ignorado por git). Si cambias alguna variable `NEXT_PUBLIC_*`, hay que actualizar el secreto y recompilar. Las variables de servidor se editan en la VPS, en `/opt/orunei-web/shared/.env`, y luego se ejecuta `systemctl restart orunei-web`.

## 3. Cambio de tráfico a la VPS (histórico; ya completado)

La web ya corre en VPS 2 (`ssh vps`). Esta sección se conserva como referencia para revisar DNS o volver temporalmente a Vercel; no vuelvas a cambiar registros sin una necesidad operativa concreta.

### 3.1 Modo SSL vigente y comprobaciones
Cloudflare → `orunei.sbs` → **SSL/TLS → Overview**. Revisado el **4 de diciembre de 2026**: el modo es **Full** y la regla activa `VPS Services Full SSL` aplica Full a `panel`, `resolver`, `www` y el dominio raíz, en primer lugar.
- **Flexible** → Cloudflare conecta con Caddy por HTTP en el puerto 80.
- **Full** → Cloudflare conecta por HTTPS en el 443; acepta el certificado interno de Caddy aunque no sea de una CA pública.
- **Full (strict)** → requiere un certificado válido para el dominio en Caddy, como un *Origin Certificate* de Cloudflare. No cambies a este modo hasta instalar y validar ese certificado.

La vista del panel confirma **Full**, no `Full (strict)`. En una futura operación vuelve a comprobar la regla y el modo global antes de cambiarlos. La página de migraciones de Supabase no registra historial CLI, así que antes de añadir una migración nueva compara el esquema en vivo con `supabase/migrations/`.

### 3.2 Cambia el DNS
Cloudflare → **DNS → Records** → edita el registro **`www`**:
- Tipo: **A** (si ahora es un CNAME a Vercel, cámbiale el tipo).
- Contenido: **la IP de tu VPS** (la ves en tu archivo `.ssh/config`, línea `HostName`). No la publiques: Cloudflare la mantiene oculta.
- Proxy: **naranja (Proxied)** ← obligatorio
- Guardar.

Haz lo mismo con el registro raíz `orunei.sbs` si apunta a Vercel (tu regla `apex → www` sigue funcionando igual).

### 3.3 Comprueba (1–2 min después)
- Abre `https://www.orunei.sbs` en incógnito: inicio, un anime, reproducir un episodio, iniciar sesión.
- Si ves **error 521/525/526** → vuelve al 3.1 (modo SSL).
- **Volver a Vercel:** deja el registro `www` como estaba (CNAME `cname.vercel-dns.com`). Tarda ~1 min.

### 3.4 Después del cambio
- **No necesitas otra cuenta de Vercel.** Sin tráfico, el proyecto `orunei-v2` no consume nada. Déjalo como respaldo (no lo borres).
- La **Cache Rule** de `informes/OPTIMIZACION_VERCEL.md` (§3.2) sigue siendo recomendable: le quita trabajo a la VPS. Y el **bypass** para `panel` y `resolver`.
- **`/app-version.json` no se cachea** (Cache Rule "No cachear version de la app", la última de la lista): si Cloudflare lo guarda, la app KAZE y el aviso de PanBot tardan hasta 4 h en ver una APK nueva.
- Supabase no cambia (mismo dominio).

## 4. Vigilancia y copias de seguridad (montado el 24/11/2026)

| Pieza | Dónde | Qué hace |
| --- | --- | --- |
| **Monitor externo** | Worker de Cloudflare `orunei-monitor` (`deploy/monitor-worker/`) | Cada 5 min comprueba la web, la portada y el resolver **desde fuera**. Avisa tras 3 fallos seguidos y confirma recuperación tras 2 respuestas buenas. Sigue funcionando aunque la VPS esté apagada. Estado en KV `orunei-monitor-state`. |
| **Vigilante local** | VPS, `/etc/cron.d/orunei-watchdog` → `/opt/orunei-ops/vps-watchdog.sh` | Cada 5 min revisa `orunei-web`, el resolver, Redis, Caddy, disco (≥85 %), memoria (<150 MB libres) y que haya copia de Supabase de las últimas 30 h. Solo avisa cuando algo cambia. |
| **Copia diaria de Supabase** | VPS, `/etc/cron.d/orunei-backup` (04:20) → `/opt/orunei-ops/backup-supabase.mjs` | Exporta tablas y usuarios de Auth a `/var/backups/orunei/db/AAAA-MM-DD.json.gz`; además sincroniza `profile-media` a `storage/`. El resumen del 4/12/2026 reporta 51 tablas, 10 507 filas, 301 usuarios y 36 objetos en Storage. `downloaded: 3` significa tres objetos nuevos o cambiados en esa ejecución; los otros 33 existentes no se vuelven a bajar si su tamaño coincide. Se verificaron 36 archivos locales (28 MB). La copia de plataforma de Supabase no existe; la VPS es la copia operativa. No se ha ensayado una restauración. Registro: `/var/log/orunei-backup.log`; resumen: `last-backup.json`. |
| **Copia en el PC** | `deploy\ops\pull-backups.ps1` | Baja a `Documentos\KAZE-copias` las copias que falten. Hazlo de vez en cuando (y antes de mudarte de VPS). |

- **Webhook de Discord para los avisos** (uno solo para los dos vigilantes): créalo en un canal privado (Editar canal → Integraciones → Webhooks) y ejecuta `powershell -ExecutionPolicy Bypass -File deploy\ops\set-alert-webhook.ps1`. Lo pide oculto, lo guarda en `/etc/orunei-ops/alerts.env` (VPS) y como secreto del Worker, y manda un mensaje de prueba. **Sin webhook los vigilantes funcionan pero solo escriben en el log.**
- Reinstalar/actualizar los scripts de la VPS: `powershell -ExecutionPolicy Bypass -File deploy\ops\install-ops.ps1`.
- Publicar cambios del monitor: `cd deploy\monitor-worker; npx wrangler deploy`.
- **Restaurar** una tabla: el `.json.gz` tiene `{ tables: { nombre: [filas…] }, authUsers: […] }`; se puede reinsertar por tabla con la clave de servicio (`upsert`). Las contraseñas de Auth no se exportan (Supabase no las da): tras una pérdida total los usuarios tendrían que restablecerla.

## 5. Mudarse a la siguiente VPS (~30–60 min)

Sigue la guía completa y actualizada: **[GUIA_MUDANZA_VPS.md](GUIA_MUDANZA_VPS.md)** (copia segura de archivos, resolver, Redis, bot de Discord, cambio de DNS, cómo volver atrás y checklist).

## 6. Cambios hechos en la VPS (para referencia)
- Usuario de sistema `orunei` · `/opt/orunei-web/` · `/etc/systemd/system/orunei-web.service` · `/etc/cron.d/orunei-web-health`.
- Caddy: bloque `@web` para `www.orunei.sbs`, `orunei.sbs` y `vps.orunei.sbs` → `127.0.0.1:3000` (copias de seguridad en `/etc/caddy/Caddyfile.bak-*`).
- `shared/.env`: `STREAM_RESOLVER_URL=http://127.0.0.1:3001/api/stream/resolve`. La web llama al resolver dentro de la VPS (~1 ms) en vez de pasar por Cloudflare (~70–95 ms). **Si en una mudanza el resolver queda en otra máquina, vuelve a poner `https://resolver.orunei.sbs/api/stream/resolve`.**
- Servicio: heap de Node 512 MB, `MemoryHigh` 850 MB, `MemoryMax` 1000 MB, `TimeoutStopSec` 10 s (un reinicio deja la web fuera ~12 s).
- **Memoria (22/11/2026):** la web se caía por OOM cada ~12 min. Con heap snapshots y pruebas de 600 fichas se vio que en Next 16.4 el **`partialPrefetching`** dejaba colgados los datos de cada página (~0,6 MB por ficha). Ahora está **desactivado**, la caché ISR en memoria está apagada (`cacheMaxMemorySize: 0`, las páginas siguen en disco y en Cloudflare) y `"use cache"` usa un gestor propio con tope real en bytes (`cache-handlers/use-cache-memory.cjs`). **No reactivar `partialPrefetching` ni quitar el gestor propio sin repetir la prueba de memoria.**
- Redirecciones del servidor: usar `publicOrigin(req)` (`src/lib/public-origin.ts`), nunca `req.nextUrl.origin`: detrás de Caddy devuelve `https://localhost:3000`.
- Desde Git Bash, los comandos `ssh vps '/opt/...'` necesitan `MSYS_NO_PATHCONV=1` delante; si no, Git Bash convierte `/opt/...` en una ruta de Windows. PowerShell no tiene ese problema.
- **HTTPS de origen:** Caddy escucha también en 443 con certificado interno (`tls internal`). La configuración confirmada en el panel el 4/12/2026 es **Full**, mediante la Configuration Rule `VPS Services Full SSL`; `Flexible` usa el puerto 80 y `Full (strict)` requiere un certificado de origen válido instalado en Caddy (ver `deploy/Caddyfile.example`). Vuelve a comprobar Cloudflare antes de cambiarlo.
- Firewall: SSH (22) abierto; **80/443 solo desde los rangos de Cloudflare** (`/opt/orunei-web/bin/ufw-cloudflare.sh`, se actualiza cada lunes por `/etc/cron.d/orunei-ufw-cloudflare`). Entrar por la IP directa da timeout: así nadie puede saltarse Cloudflare.
- **Avisos de episodios nuevos:** `/etc/cron.d/orunei-episodes` llama cada 30 min a `POST /api/cron/episodes` (por 127.0.0.1, con `CRON_SECRET` del `.env`, generado por el bootstrap). Prueba sin enviar nada: `?dryRun=1&window=1440`.
  - **Discord (opcional):** en tu servidor de Discord → ajustes del canal → Integraciones → Webhooks → *Nuevo webhook* → copiar URL. Añádela a `/opt/orunei-web/shared/.env` como `DISCORD_EPISODES_WEBHOOK_URL=...` y reinicia (`systemctl restart orunei-web`). Publicará los estrenos populares con su portada.
  - **Avisos push en el navegador (web):** cada usuario los activa desde la campana de notificaciones. Las suscripciones se guardan en el **Redis de la VPS** (`kaze:push:u:<userId>`), no en Supabase; el navegador las reenvía en cada visita, así que si Redis se vacía se recuperan solas. Necesita en `shared/.env`: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT=https://www.orunei.sbs` (sin ellas el botón no aparece). El cron de episodios envía el push junto con la notificación. Código: `src/lib/push/`, `src/app/api/push/route.ts`, `public/sw.js`.
- Logros: la migración `supabase/migrations/20261122000000_more_achievements.sql` ya está aplicada en producción (20 logros).
- No se tocaron `kaze-resolver`, `panbot`, Redis, CasaOS, Docker ni Samba.
- **Entrega HLS (actualizado 14/12/2026):** producción fija `VPS_SEGMENT_WEIGHT=0`; el Worker `orunei-stream` obtiene y sirve todos los manifiestos y segmentos de Zilla. MP4 elegible va directo al CDN de origen y no pasa por la VPS ni por el Worker. El código conserva la ruta firmada al resolver antiguo solo para rollback explícito; no se activa por defecto. El workflow `.github/workflows/deploy-worker.yml` conserva las variables existentes y fija el peso de VPS en cero al publicar.
- **Tráfico (dato histórico del 24/11/2026):** entonces se anotó `vnstat` instalado y un envío de ~25–35 GB/día. En la revisión del **4/12/2026**, `vnstat` no se encontró en el PATH y tampoco existe `vnstat.service`; por ahora no uses ese comando como monitor actual. Verifica la cuota en el panel del proveedor o instala/configura un medidor antes de basarte en estadísticas nuevas.
