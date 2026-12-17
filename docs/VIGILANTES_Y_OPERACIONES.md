# Vigilantes, Monitoreo y Crons de Producción

> Guía de referencia de los sistemas automáticos que vigilan, reparan y respaldan **Orunei / KAZE** (`www.orunei.sbs`).

---

## 1. Los 3 vigilantes (y por qué existen los tres)

Cada vigilante cubre un punto ciego distinto para evitar falsas alarmas y detectar tanto fallos internos como caídas totales de la VPS:

| Vigilante | Dónde corre | Frecuencia | Qué vigila | Dónde avisa | Regla anti-ruido |
| --- | --- | --- | --- | --- | --- |
| **Vigilante local** (`deploy/ops/vps-watchdog.sh`) | Cron en la VPS (`/etc/cron.d/orunei-watchdog`) | Cada **5 min** | Servicios (`orunei-web`, `kaze-resolver`, `redis`, `caddy`), disco `< 85%`, RAM libre `> 150 MB`, backup diario `< 30 h` | Webhook privado (`DISCORD_ALERT_WEBHOOK_URL` en `/etc/orunei-ops/alerts.env`) | Avisa al **2.º fallo seguido** y repite cada **6 h** (`n % 72 === 0`); avisa cuando se recupera. |
| **Vigilante externo** (`deploy/monitor-worker/worker.js`) | **Cloudflare Worker** (`orunei-monitor`) | Cada **5 min** | Desde fuera: `https://www.orunei.sbs/robots.txt`, portada `/` (espera `"KAZE"`), `https://resolver.orunei.sbs/health` (con `?_m=` para evitar caché); playlist HLS y segmento `206` de muestra en Worker y Gcore | Webhook privado (`DISCORD_ALERT_WEBHOOK_URL` como secreto de Wrangler; estado en KV `STATE`) | Avisa tras **3 fallos seguidos** y confirma recuperación tras **2 respuestas buenas**. Si se cae la VPS completa, sigue vivo y avisa. Al volver, indica minutos caídos. Los checks de video usan Mux como fuente sintética; no verifican proveedores ni episodios reales. |
| **Vigilante comunitario** (`deploy/panbot/status.mjs`) | Dentro de **PanBot** (VM de Azure, systemd `panbot`; antes PM2 en la VPS) | Cada **2 min** | `web` (`/`), `resolver` (`resolver.orunei.sbs/health`), `playback` (`/api/playback/session?seriesId=21&episodeId=1&preferredAudio=sub`), `anime` (`/api/anilist/browse?q=Naruto&perPage=5`), `manga` (`/api/manga/browse?perPage=5`) | Canal público **`#caidas`** (`CHANNEL_CAIDAS_ID`, `1574956797662339184`) | Avisa tras **3 fallos seguidos** y confirma recuperación tras **2 respuestas buenas**; suprime alertas de `playback`/`anime`/`manga` si `web` o `resolver` ya están caídos, distingue `rate_limit` (429/503 de AniList) de caída real. Desde Azure, Cloudflare responde con reto anti-bot (`cf-mitigated`): esas comprobaciones cuentan como "sin datos" y no generan avisos. |

### Detalle rápido de cada vigilante

#### A. Vigilante local (`vps-watchdog.sh`)
- Archivo en el repo: `deploy/ops/vps-watchdog.sh` (instalado en `/opt/orunei-ops/vps-watchdog.sh` vía `deploy/ops/install-ops.ps1`).
- Estado por check en `/var/lib/orunei-ops/<clave>.fail`.
- Comprobaciones exactas:
  - `web`: `systemctl is-active --quiet orunei-web` + `http://127.0.0.1:3000/robots.txt` (timeout 10 s).
  - `resolver`: `http://127.0.0.1:3001/health` (timeout 10 s).
  - `redis`: `redis-cli ping` → `PONG`.
  - `caddy`: `systemctl is-active --quiet caddy`.
  - `disk`: uso de `/` menor al `85%`.
  - `memory`: `MemAvailable` mayor a `150 MB`.
  - `backup`: `/var/backups/orunei/last-backup.json` modificado hace menos de `30 h` (`108000 s`).

#### B. Vigilante externo (`orunei-monitor` en Cloudflare)
- Archivo en el repo: `deploy/monitor-worker/worker.js` y `deploy/monitor-worker/wrangler.toml`.
- Expone `GET /` en el Worker para consultar el último estado guardado en KV (`STATE`) sin datos sensibles.
- El Worker desplegado comprueba el manifiesto HLS y un fragmento con rango para el Worker de video y el piloto Gcore (muestra pública de Mux). El endpoint `GET /` reporta los cinco checks. Esto no cambia el reparto de producción ni demuestra disponibilidad de proveedores reales. Cada corrida suma dos solicitudes de muestra al Worker y dos a Gcore (unas 576 al día por servicio).
- Despliegue manual tras cambios:
  ```powershell
  cd crunchy\deploy\monitor-worker
  npx wrangler deploy
  ```

#### C. Vigilante comunitario (`PanBot · status.mjs`)
- Archivo en el repo: `deploy/panbot/status.mjs` (estado local en `/opt/panbot/status.json`).
- Arranca con un retraso inicial de `20 s` al iniciar PanBot y no publica detalles técnicos ni trazas en `#caidas` (solo mensajes claros para la comunidad; los detalles técnicos quedan en `pm2 logs panbot`).

---

## 2. Todos los crons activos en la VPS (`/etc/cron.d/`)

| Cron | Horario | Qué hace |
| --- | --- | --- |
| `orunei-web-health` | Cada **2 min** | Si `http://127.0.0.1:3000/robots.txt` no responde en 10 s (y existe `/opt/orunei-web/current`), ejecuta `systemctl restart orunei-web`. |
| `orunei-watchdog` | Cada **5 min** | Ejecuta `/opt/orunei-ops/vps-watchdog.sh`. |
| `orunei-episodes` | Cada **30 min** | Llama a `POST http://127.0.0.1:3000/api/cron/episodes` con `x-cron-secret: $CRON_SECRET` para notificar episodios nuevos. |
| `orunei-backup` | Diario **04:20** (hora VPS) | Ejecuta `/opt/orunei-ops/backup-supabase.mjs`: exporta tablas/vistas `public`, cuentas de Supabase Auth y espejo de Storage en `/var/backups/orunei/` (`.json.gz`). |
| `orunei-cache-prune` | Domingos **04:35 UTC** | Elimina archivos de `/opt/orunei-web/shared/cache/fetch-cache` con más de 2 días (`-mtime +2`). |
| `orunei-ufw-cloudflare` | Lunes **04:17** | Actualiza reglas UFW en `/opt/orunei-web/bin/ufw-cloudflare.sh` con rangos de IP vigentes de Cloudflare. |
| `orunei-weekly-digest` | Domingos **16:00 UTC** | Llama a `POST http://127.0.0.1:3000/api/cron/weekly-digest` con `x-cron-secret: $CRON_SECRET` (requiere `BREVO_API_KEY` y `DIGEST_FROM_EMAIL`). |

---

## 3. Comandos rápidos de diagnóstico y recuperación

```powershell
# Ver estado de servicios en la VPS
ssh vps "systemctl status orunei-web caddy redis-server --no-pager; pm2 status"

# Logs recientes
ssh vps "journalctl -u orunei-web -n 60 --no-pager"
ssh vps "pm2 logs kaze-resolver --lines 40 --nostream"
ssh vps "pm2 logs panbot --lines 40 --nostream"

# Purgar caché de streams en Redis (si se actualizó el resolver o cambió un proveedor)
ssh vps "redis-cli --scan --pattern 'stream:*' | xargs -r redis-cli del"

# Purgar caché de Cloudflare manualmente
cd crunchy
powershell -ExecutionPolicy Bypass -File deploy\cf-purge.ps1
```
