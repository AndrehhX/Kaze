# Sistema Actual y Servicios en Producción

> **Actualizado (30/12/2026):** Desde mediados de diciembre de 2026, la producción principal (web Next.js, `kaze-resolver` en systemd, Redis, `orunei-console`, Umami y descargas APK) opera en la VM privada de Azure `kaze-unified-vm` (ver [`deploy/azure-unified/README.md`](../deploy/azure-unified/README.md) y [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md)) detrás de Cloudflare + Cloudflare Worker `orunei-stream` (`VPS_SEGMENT_WEIGHT=0`). PanBot corre en su VM de Azure (`deploy/panbot/README.md`). Las notas inferiores de VPS 2 (`ssh vps`) y del 4/12/2026 se conservan como referencia histórica.

---

## 1. Topología general

```text
Usuario (www.orunei.sbs / App Android)
   │
   ▼
Cloudflare (DNS + proxy + TLS; modo hacia el origen: Full)
   │
   ├──► Caddy (:80 / :443 en la VPS)
   │      ├── www.orunei.sbs       ──► 127.0.0.1:3000 (systemd: orunei-web, Next.js standalone)
   │      ├── resolver.orunei.sbs  ──► 127.0.0.1:3001 (PM2: kaze-resolver + Redis :6379)
   │      └── /kaze.apk, /app-version.json ──► /opt/orunei-web/shared/downloads
   │
   ├──► Cloudflare Worker (orunei-stream-worker.js)
   │      └── Proxy de HLS/MP4/segmentos con Referer/Origin hacia CDNs externos
   │
   └──► Supabase (Postgres + RLS + Auth + Storage + Realtime)
```

En la misma VPS corre la copia diaria de Supabase (`/var/backups/orunei`). **PanBot** ya no vive ahí: desde el 7/12/2026 corre en una VM de Azure (`deploy/panbot/azure/`, systemd `panbot`) y en la VPS queda parado como rollback.

### Estado contrastado el 4 de diciembre de 2026
- Cloudflare muestra TLS **Full**. La regla activa `VPS Services Full SSL`, en primer lugar, aplica ese modo a `panel`, `resolver`, `www` y el dominio raíz. La regla de redirección del raíz a `www` está activa.
- `www`, `panel` y `resolver` usan registros A proxied hacia VPS2; el raíz usa un CNAME proxied a Vercel y redirige a `www`. Los destinos de infraestructura se omiten aquí para no replicar direcciones sensibles.
- La zona tiene cuatro Cache Rules activas: bypass para `panel`/`resolver`, caché pública para rutas seleccionadas de `www`, una regla de caché de compatibilidad llamada `Shield Vercel Cache` y bypass para `/app-version.json`. Revisa las expresiones antes de modificar caché; varias reglas conservan referencias al despliegue anterior en Vercel.
- No hay **Workers Routes** asociados a la zona. `orunei-stream` y `orunei-monitor` están publicados bajo `workers.dev` y se invocan directamente. En el panel de Workers & Pages también aparecen `crunchy-prueba` (Pages, último deploy 13/11, sin conexión a Git) y `kaze-control` (Pages, último deploy 16/11, sin conexión a Git); su presencia no significa que sean la web de producción. El listado del 4/12 mostró 44 148 de 100 000 requests del día a nivel de cuenta, no desglosados por Worker.
- Supabase `orunei-v2` aparece Healthy, en plan Free / Nano y región `us-east-1`. El dashboard muestra tablas y políticas RLS activas. La página **Database → Migrations** pide ejecutar la primera migración: no hay historial registrado en ese panel, aunque el esquema ya está creado. Esto puede significar que los cambios se aplicaron fuera del flujo CLI; hay que conciliarlo con `supabase/migrations/` antes de desplegar cambios de esquema.
- La página **Database → Backups** del proyecto reporta que no hay backups de plataforma. VPS2 sí generó la copia diaria de BD/Auth del 4/12 (`51` tablas, `10 507` filas, `301` usuarios). Su resumen lista 36 objetos de `profile-media` y marca 3 como descargados en esa ejecución; el script los omite si ya existen con el mismo tamaño. Se verificaron 36 archivos locales (28 MB). La copia manual está presente, aunque todavía no se ha ensayado restaurarla.
- En la muestra de políticas, `connected_account_secrets` tiene RLS sin políticas (por lo tanto el Data API no devuelve filas); las tablas `supporter_payments` y `supporter_votes` indican Data API deshabilitada. Revisar estas restricciones junto con los accesos backend antes de modificarlas.
- VPS2 respondió durante la revisión: `orunei-web`, Caddy y Redis activos; PM2 `kaze-resolver` y `panbot` online; `/health` del resolver dio `ok` y Redis `PONG`.
- El monitoreo de tráfico con `vnstat` descrito en notas antiguas no está instalado actualmente: en VPS2 no se encontró el ejecutable ni `vnstat.service`.
- **7/12/2026:** PanBot se movió a una VM `Standard_B2ats_v2` de Azure for Students (Chile Central, disco de 64 GB, 2 GB de swap) para seguir 24/7 sin cargar la VPS. Cloudflare reta desde esa IP (`cf-mitigated: challenge`) cualquier petición a la web, así que `status.mjs` trata el reto como "sin datos" (ni caída ni recuperación) y la versión de la APK se lee de un archivo local que actualizan el script de publicación y el workflow `Build APK`.
- **8/12/2026:** la compilación de producción (web y APK) se mudó a GitHub Actions (ver [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md)); los scripts locales quedan como respaldo. La cuota gratuita de Azure for Students (750 h/mes de B2ats_v2 y discos P6 de 64 GB, hasta el 4/12/2027) cubre la VM de PanBot entera: costo actual 0 US$ y crédito de estudiante casi intacto.

---

## 1.1 Acceso SSH a producción (VPS 2)

Configurado en `~/.ssh/config` del PC local usando la llave privada `~/.ssh/vps_orunei` (nunca se sube al repo):

| Alias | Rol | IP | Usuario | Acceso | Qué corre / uso |
| --- | --- | --- | --- | --- | --- |
| **`vps`** (VPS 2) | **Producción principal** | No se guarda en el repo; se consulta en `~/.ssh/config` | `root` | `ssh vps` | `orunei-web` (`:3000`), `kaze-resolver` (`:3001`), `panbot` (parado: rollback), `redis` (`:6379`), `caddy` (`:80/:443`), copias y crons (`/opt/orunei-ops`). |
| **`panbot-azure`** | VM del bot | No se guarda en el repo; se consulta en `~/.ssh/config` | `panbot` | `ssh panbot-azure` | `panbot` (systemd) en `/opt/panbot`. SSH solo desde el rango de Cloudflare WARP (`104.28.0.0/16`), autenticación únicamente por clave. |

Bloque de referencia en `~/.ssh/config`:

```sshconfig
Host vps
  HostName <IP configurada localmente>
  User root
  IdentityFile ~/.ssh/vps_orunei
```

La VPS 1 (`provider-lab`) no forma parte de la producción actual ni de este procedimiento.

---

## 2. Web (`orunei-web`) y Deploy

- Código Next.js 16 (App Router + `cacheComponents` + `output: "standalone"`).
- La caché de `"use cache"` en la VPS se maneja en memoria acotada (`cache-handlers/use-cache-memory.cjs`), por lo que cada reinicio de `orunei-web` la limpia automáticamente; `fetch-cache` e ISR viven en `/opt/orunei-web/shared/cache`.
- **Despliegue completo (compila en GitHub Actions, sube, activa con rollback automático y purga Cloudflare):**
  ```powershell
  gh workflow run build-web.yml -f deploy=true
  ```
  Respaldo local (compila en el PC): `powershell -ExecutionPolicy Bypass -File deploy\deploy-vps.ps1`. Detalle en [`COMPILACION_EN_LA_NUBE.md`](COMPILACION_EN_LA_NUBE.md).

---

## 3. Reproducción de video (`kaze-resolver` + `stream-resolver.ts`)

1. El reproductor (`src/components/player/watch-client.tsx` + `player.tsx`) pide `/api/playback/session`.
2. `src/lib/media/provider.ts` consulta primero al microservicio local **`http://127.0.0.1:3001/api/stream/resolve`** (`STREAM_RESOLVER_URL` en `/opt/orunei-web/shared/.env`) enviando `anilistId`, `malId`, `title`, `romaji`, `format`, `episodeNumber`, `audio`, `server` y `codec`. Si la VPS local no responde, hace fallback al resolver integrado en Next.js (`resolvePlayableStream`).
3. `/opt/kaze-resolver/server.js` guarda hits en **Redis** (`stream:<anilistId>:<ep>:<audio>:<server>:<codec>`, TTL 12 h) y negative-cache de misses (TTL 10 min) para evitar re-scraping repetido.

### Reglas clave incorporadas en `stream-resolver.ts` y metadatos
- **Emparejamiento de temporadas y secuelas (`parseSeasonInfo`, `matchBestSlug`, `scoreSlug`):**
  - Reconoce secuelas sin número explícito (`Tokyo Ghoul √A` / `Root A`, `:re`, `II`, `III`, `IV`, sufijos numéricos `-2`..`-9`, temporadas `> 5` como `7th Season`).
  - Conserva tokens cortos críticos (`re`, `a`, `0`, `ii`, `iv`) y evalúa inglés/romaji por separado sin mezclar palabras no presentes, además de detectar slugs fusionados (`tokyo-ghoulre`, `rezero`).
  - Evita falsos positivos en títulos numerados de T1 (`Kaiju No. 8`, `3-gatsu no Lion`, `5-toubun`).
- **Formato `MOVIE` / `OVA` / `SPECIAL`:**
  - `anime-provider.ts` incluye `media.format` y lo propaga hasta `stream-resolver.ts` y `kaze-resolver/server.js`, priorizando slugs `-movie` / `-ova` (ej. `JUJUTSU KAISEN 0`, `OVERLORD: The Sacred Kingdom`) en vez de caer en la serie de TV.
- **Limpieza de episodios filtrados de AniList (`anime-provider.ts` + `kitsu.ts`):**
  - En secuelas y películas/OVAs, descarta listas contaminadas de Crunchyroll T1 (como `"Tragedy"`, `"Ryomen Sukuna"`, `"End and Beginning"` o múltiples episodios en una película de 1 episodio) y usa `kitsu.ts` (`page[limit]=5` + `matchBestSlug`) cuando aplica.
- **Extractor MP4Upload (`extractMP4Upload`):**
  - Soporta `<video src="...">` del reproductor `vjs10` y verifica que el `pathname` termine exactamente en `.mp4`, evitando falsos positivos con `.mp4upload.com/.../m4.css?15`.
- **Reproductor (`player.tsx`):**
  - Solo intenta adaptación automática a H.264 en streams `hls` cuando aún no se ha adaptado, y corta con timeout/reintento limpio si el stream no cambia o falla.

### Cómo actualizar `kaze-resolver` tras editar `stream-resolver.ts`
`kaze-resolver` ejecuta el bundle compilado `/opt/kaze-resolver/resolver-bundle.js`:
```powershell
npx --prefix crunchy esbuild <entrypoint-index.ts> --bundle --platform=node --format=cjs --tsconfig=crunchy/tsconfig.json --outfile=scratch/resolver-bundle.js
scp -q scratch/resolver-bundle.js vps:/opt/kaze-resolver/resolver-bundle.js
ssh vps "pm2 restart kaze-resolver && redis-cli --scan --pattern 'stream:*' | xargs -r redis-cli del"
```

---

## 4. Integración y OAuth con AniList

- Rutas: `/api/integrations/anilist/start`, `callback`, `status`, `list`, `push`, `manga-list`, `manga-push`, `disconnect`.
- Tokens cifrados en Supabase (`connected_accounts` + `connected_account_secrets`) usando `TOKEN_ENCRYPTION_KEY` (32 bytes en base64).
- En `src/lib/anilist/client.ts`, las peticiones autenticadas (`{ token }`, como `Viewer` durante el callback OAuth o sincronización de listas) **omiten** el cooldown global anónimo (`kaze:anilist:cooldown`) y el presupuesto de IP pública para que el tráfico del catálogo nunca bloquee la vinculación de cuentas.
- La cookie CSRF `kaze_anilist_state` determina `secure` con `publicOrigin(req).startsWith("https://")` para funcionar detrás de Caddy.

---

## 5. PanBot (Discord) y Membresías Ko-fi (`Apoya KAZE`)

- Documentación completa de módulos de PanBot: [`deploy/panbot/README.md`](../deploy/panbot/README.md).
- **Flujo de apoyos/membresías:**
  1. Ko-fi envía eventos al webhook `https://www.orunei.sbs/api/kofi/webhook` (`src/app/api/kofi/webhook/route.ts`).
  2. La web actualiza la tabla `supporters` en Supabase (tier `brisa` / `viento` / `tormenta`, vigencia, insignia `Fundador`, cosméticos de perfil/nombre y muro en `/apoyar`).
  3. `deploy/panbot/orunei-link.mjs` sincroniza roles en Discord (`🍃 Brisa`, `🌀 Viento`, `⚡ Tormenta`, `★ Fundador`), avisa en `#💜・apoyos` si el usuario eligió mostrarse en el muro, y habilita el canal privado `#⚡・tormenta`.
