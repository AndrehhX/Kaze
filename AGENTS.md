<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Guía para agentes de IA (KAZE / Orunei)

> Léela entera antes de tocar nada. Vale para Codex, Claude, Gemini, Cursor o cualquier otra IA.
> El dueño del proyecto habla español: **responde en español, corto y claro**, y dale los comandos para **PowerShell de Windows**.

## Reglas obligatorias

1. **No borres nada**: ni archivos, ni tablas, ni columnas, ni releases de la VM (`kaze-unified-vm`), ni ramas. Si algo sobra, propón renombrarlo y pregunta.
2. **Este repo es público.** Nunca escribas claves, contraseñas, tokens, el contenido de `.env*` ni IPs privadas o de máquinas en código, docs o commits. Usa los nombres de las variables y el nombre lógico del recurso (`kaze-unified-vm` vía Azure Run Command).
3. **Producción solo con permiso**: desplegar, publicar la APK, tocar Supabase, Cloudflare o la VM de Azure requiere un "sí" explícito del dueño.
4. **Git**: commits en español con formato convencional (`feat:`, `fix:`, `docs:`…), solo con la identidad configurada del dueño, **sin** `Co-Authored-By` ni menciones a IA. **No hagas `push`** si no te lo piden.
5. **Compila en la nube (GitHub Actions), nunca en la VM de producción** (`kaze-unified-vm`, Azure `Standard_B2als_v2`: 2 vCPU / 4 GiB RAM, disco de 32 GB) ni hace falta en el PC. Los scripts locales (`deploy\deploy-vps.ps1`, `deploy\publish-apk.ps1`) quedan como respaldo. Ver `docs/COMPILACION_EN_LA_NUBE.md`.
6. Si no estás seguro de una API (sobre todo de Next 16), **dilo** en vez de inventar.

## Qué es

Plataforma de anime y manga en español: catálogo (AniList), reproductor HLS, biblioteca, progreso, perfiles, amigos, comentarios, reseñas, watch parties, Wrapped, logros, lector de manga (MangaDex) y app Android.

| Pieza | Dónde | Tecnología |
| --- | --- | --- |
| Web | `src/` | Next.js 16.4 (App Router, Cache Components, `"use cache"`), React 19, TypeScript, Tailwind v4, Zustand, TanStack Query |
| App Android | `mobile/` | Kotlin 2.1, Jetpack Compose, Hilt, Room, DataStore, Media3 (`OruneiMediaProvider`, descargas offline, actualización integrada) |
| Base de datos | Supabase | Postgres + RLS + Realtime. **El esquema real NO coincide al 100 % con `supabase/migrations/`** (ver abajo) |
| Video | `src/lib/media/`, `deploy/resolver/`, `deploy/cloudflare-worker/` | Resolver Node + Redis (`kaze-resolver` en la VM privada) + Worker de Cloudflare `orunei-stream` (`VPS_SEGMENT_WEIGHT=0`) + MP4 directo CDN |
| Despliegue | `deploy/azure-unified/`, `deploy/`, `.github/workflows/` | GitHub Actions compila web/resolver/APK → VM privada de Azure (`kaze-unified-vm`, systemd + Caddy + Cloudflare Tunnel); scripts locales de respaldo. Ver `docs/COMPILACION_EN_LA_NUBE.md` |

## Mapa rápido del código web

| Necesitas… | Mira |
| --- | --- |
| Páginas | `src/app/(site)/` (`page.tsx` portada, `anime/[id]`, `watch/[animeId]/[episodeId]`, `manga/…`, `profile`, `friends`, `watch-parties`, `wrapped`, `calendario`, `discover`, `library`, `settings`) |
| API propias | `src/app/api/` (`anilist/*` proxies con caché, `playback/session`, `stream/*`, `manga/*`, `cron/*`, `integrations/anilist/*`, `account/*`) |
| Catálogo AniList | `src/lib/anilist/` (`client.ts` reintentos 429, `service.ts` funciones `"use cache"`, `queries.ts`, `browse-params.ts`) |
| Reproductor | `src/components/player/` (`player.tsx`, `watch-client.tsx`), layout estable en `src/app/(site)/watch/[animeId]/layout.tsx` (`data-player-host` para la pantalla completa) |
| Fuentes de video | `src/lib/media/` (`provider.ts`, `providers/stream-resolver.ts`, `server-options.ts`, `direct-playback.ts`, `stream-policy.ts`, `aniskip.ts`) |
| Estado del cliente | `src/stores/` (`progress.ts`, `library.ts`, `manga.ts`, `settings.ts`, `local.ts`, `auth.ts`) |
| Sincronización con Supabase | `src/lib/data/remote.ts`, `src/lib/data/manga-remote.ts`, `src/lib/social.ts` |
| Portada personalizada | `src/components/home/personal.tsx` (Continuar viendo, Recomendado para ti, Porque te gustó…) |
| Recomendaciones | `src/lib/recommend.ts` (reglas explicables; pruebas en `tests/unit/logic.test.ts`) |
| Manga | `src/lib/manga/providers/mangadex.ts` (búsqueda y capítulos), `src/components/manga/` |
| Temas | `src/app/globals.css` (tokens `--k-*` por `[data-theme]`), `src/lib/themes.ts` |

## Esquema real de Supabase (lo que de verdad existe)

Comprobado el 24/11/2026 con el OpenAPI de PostgREST. **Antes de usar una tabla, confirma sus columnas** (Supabase → Table Editor).

- **Amistad**: `friendships(requester_id, addressee_id, status)` + `friend_requests(sender_id, receiver_id, status)`. No existen RPC tipo `send_friend_request`.
- **Biblioteca y progreso**: `anime_library_entries(user_id, media_id, status, progress, score, favorite, media_snapshot…)`, `watch_progress(user_id, series_id, episode_id, position_seconds, duration_seconds, completed)`.
- **Social**: `reviews(media_id, rating 1–10…)`, `review_reactions`, `discussions`, `comments(target_type, target_id, parent_id…)`, `activity_events`, `notifications(kind, payload)`, `user_blocks`, `reports`.
- **Perfiles**: `profiles` (muchas columnas de personalización), `profile_privacy`, `profile_lists`, `profile_comments`, `profile_anime`, `profile_activity`.
- **Salas**: `watch_party_rooms(id text, code, host_id, series_id, episode_id, is_playing, position_seconds…)`, `watch_party_participants`, `watch_party_messages`, `watch_party_invites`; control solo con la RPC `watch_party_control`.
- **RPC**: `are_friends`, `can_view`, `can_join_room`, `is_room_member`, `is_blocked_between`, `delete_my_data`, `server_time`, `touch_last_seen`, `watch_party_control`, `admin_*`.
- **Manga** (aplicado el 24/11/2026 con `supabase/apply/2026-11-24_manga_produccion.sql` = `20261120000000_kaze_manga.sql` + `20261124000000_manga_apply_safety.sql`): `manga_library_entries`, `manga_reading_progress`, `manga_bookmarks`, `manga_reading_sessions`, `manga_collections`, `manga_collection_items`, `manga_chapter_catalog`, `manga_content_availability`, `anime_manga_adaptation_mappings` (+ sources, revisions, submissions) y `user_settings.reader`. La biblioteca de manga se sincroniza con la cuenta; al conectarse, la web sube lo que el usuario tenía solo en el navegador.

## Comandos

```powershell
npm run dev          # local en http://localhost:3000
npm run typecheck
npm run lint
npm test             # Vitest (unitarias y DB con PGlite)
gh workflow run build-web.yml -f deploy=true                                      # desplegar web (con permiso)
gh workflow run build-apk.yml -f verify=true -f deploy=false -f notes="…"          # compilar + probar en emulador Android 15
gh workflow run build-apk.yml -f reuse_run=<id> -f deploy=true -f notes="…"        # publicar APK verificada (con permiso)
# Respaldo si Actions no está disponible (compilan en el PC):
powershell -ExecutionPolicy Bypass -File deploy\deploy-vps.ps1
powershell -ExecutionPolicy Bypass -File deploy\publish-apk.ps1 -Build -Notes "…"
```

## Trampas conocidas

- **Cloudflare cachea el HTML hasta 4 h.** Tras desplegar, prueba con `?t=1` en la URL o purga en Cloudflare. `deploy/activate-release.sh` conserva los JS/CSS del release anterior para que el HTML viejo no se rompa.
- **AniList limita a ~90 peticiones/min.** Si el build falla con `AniList rate limit reached` al prerenderizar `/`, espera un minuto y repite: no se sube nada roto.
- **Memoria de la VM (`kaze-unified-vm`, 2 vCPU / 4 GiB)**: `partialPrefetching` está desactivado y `cacheMaxMemorySize: 0` a propósito (heredado de fugas que tumbaban el proceso en la VPS anterior de 2 GB). No los reactives sin probar antes consumo real.
- **Redirecciones**: usa `publicOrigin(req)`, nunca `req.nextUrl.origin` (detrás de Caddy en la VM da `localhost:3000`).
- **Git Bash + ssh**: antepón `MSYS_NO_PATHCONV=1` a `ssh vps '/opt/…'` o convierte las rutas.
- **App Android**: nunca cambies la llave de firma; sube `versionCode` en cada publicación; compila con memoria limitada y sin el emulador abierto (el PC tiene 7 GB) — salvo la publicación, que compila en GitHub Actions con la misma llave y verifica en emulador Android 15 (`-gpu swangle_indirect`). El reproductor (`OruneiMediaProvider` + `PlayerScreen`) consume `availableServers`, `currentServer`, `isDubbedAvailable`, `isEnglishDubAvailable` y el campo `lang` de subtítulos desde `/api/playback/session`. Detalles en `mobile/README.md` y `docs/COMPILACION_EN_LA_NUBE.md`.
- **Textos**: toda la interfaz está en español. No añadas textos en inglés; los géneros se muestran con `genreLabel()` (`src/lib/anilist/browse-params.ts`). Si cambias un texto, revisa `tests/unit/components.test.tsx` y `tests/e2e/`, que buscan botones por su nombre.
- **Avisos push**: suscripciones en el Redis de la VM (`src/lib/push/`), claves VAPID en el `.env` del servidor. `public/sw.js` se registra como `/sw.js?v=5` (con `CACHE_NAME = 'kaze-pwa-v4'`): si cambias el service worker, sube ambos y recuerda que Cloudflare cachea `sw.js` 4 h (`updateViaCache: "none"` ayuda a saltársela).
- **PanBot (Discord)**: código en `deploy/panbot/`. Corre en su VM de Azure (`deploy/panbot/azure/`, systemd `panbot`, `/opt/panbot`); existe unidad preparada en `deploy/azure-unified/` deshabilitada para no duplicar instancias. Secretos en el `.env` de la máquina donde corre, nunca en el código. Ver `deploy/panbot/README.md`.
- **Vigilancia y copias**: `deploy/ops/` (copia diaria de Supabase y vigilante) y `deploy/monitor-worker/` (monitor externo en Cloudflare). Detalle en `deploy/azure-unified/README.md`, `docs/DEPLOY_VPS.md` §4 y `docs/VIGILANTES_Y_OPERACIONES.md`.
- **Manga**: muchas obras con licencia no tienen capítulos en MangaDex. No es un bug; la ficha muestra los enlaces oficiales.

## Antes de dar algo por terminado

1. `npm run typecheck`, `npm run lint` (0 errores) y `npm test`.
2. Si tocas la UI, pruébala en `npm run dev` (móvil y escritorio).
3. Explica al dueño qué cambió, qué no pudiste comprobar y pide permiso para desplegar.

Más documentación: `README.md`, `docs/ARCHITECTURE.md`, `docs/COMPILACION_EN_LA_NUBE.md`, `deploy/azure-unified/README.md`, `docs/DEPLOY_VPS.md`, `docs/MANGA.md`, `mobile/README.md`.

## Reportes de usuarios

Cuando el dueño pida «ver un reporte» (de la web, la app o un ticket de PanBot):
1. **Investiga**: reproduce el caso con el anime, episodio, servidor y audio reportados, y encuentra la causa real; no la supongas.
2. **Prueba**: confirma el fallo y después el arreglo antes de darlo por resuelto.
3. **Resuelve**: aplica el arreglo y despliega si hace falta.
4. **Responde**: si se arregló, resume qué era y deja una respuesta breve lista para el usuario que lo reportó (en su ticket de Discord).
