# Provider Lab v2 — Plataforma Autónoma de Investigación y Validación Real

> **Archivado el 4 de diciembre de 2026:** este plan corresponde al antiguo Provider Lab en VPS 1. No es parte de la producción vigente ni debe ejecutarse para operar KAZE. La producción actual corre en VPS 2 (`ssh vps`); consulta `docs/DEPLOY_VPS.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transformar `provider-lab` en la VPS 1 en un sistema autónomo de nivel producción con dos ciclos estrictos: **Fase 1 (15 minutos dedicados a investigar APIs y repositorios en GitHub organizados en Anime y Manga)** y **Fase 2 (comprobación exhaustiva del 100% de la cola investigada mediante `ffprobe`, capturas reales, Playwright headless bajo demanda y Gemini Vision)**, servido en una app web con **reproductor integrado de video/HLS y visor de manga** y un **ranking dinámico del mejor al peor**.

**Architecture:** Un demonio continuo en PM2 (`provider-lab-worker`) coordina una máquina de estados persistente en SQLite (`lab.db`): durante 15 minutos descubre repos, árboles de código y APIs en GitHub llenando una tabla `verification_queue` clasificada por tipo (`api`, `stremio`, `extractor`, `web`) y categoría (`anime`, `manga`); al terminar los 15 minutos, pasa a Fase 2 y **no vuelve a investigar** hasta consumir toda la cola (`pending = 0`). Cada stream o página validada se guarda con evidencia real (`ffprobe` + capturas + veredicto) y puede reproducirse directamente desde un **proxy HLS/MP4 seguro en `server.mjs`** dentro del reproductor integrado de la interfaz web.

**Tech Stack:** Node.js 22 (`node:sqlite` WAL + `busy_timeout`), `ffprobe` & `ffmpeg`, `playwright-core` + Chromium headless bajo demanda en VPS 1, Gemini Vision (`gemini-2.5-flash` / fallback), `HLS.js` (CDN ligero en reproductor web), Caddy v2 (Basic Auth `:8088`), PM2 (`provider-lab-web` + `provider-lab-worker`).

**Spec:** Conversación actual del proyecto KAZE / Provider Lab (`vps1: /opt/provider-lab`).

---

## Global Constraints

- **Disciplina de Fases (Regla Estricta):** Fase 1 dura `15 minutos` (`LAB_RESEARCH_MS=900000`, configurable para pruebas rápidas) priorizando APIs/código fuente de GitHub sobre webs sueltas; Fase 2 prueba **todo** lo encolado en Fase 1 y solo regresa a Fase 1 cuando `COUNT(*) WHERE status = 'pending'` en `verification_queue` llega a `0`.
- **Presupuesto de VPS 1:** Hardware actual `1,967 MB RAM` + `2,543 MB Swap` + `~38 GB disco libre`. Si se abre Chromium/Playwright en Fase 2, se ejecuta **un único contexto por vez** y se cierra al finalizar la extracción (límite `max RSS < 450 MB` para el navegador temporal).
- **Cero falsos positivos de calidad:** Una imagen de manga con `< 20 KB` o `< 500 px` de lado o en blanco se marca inválida (`score = 0`); un video `< 480p` o con fallo real de `ffprobe` no entra como ganador; 4K/1080p con bitrate incongruente se degrada explícitamente.
- **Seguridad y Secretos:** El reproductor integrado solo hace proxy de `probe_id` registrados en `lab.db` (nunca proxy abierto SSRF); `GEMINI_API_KEY` y `GITHUB_TOKEN` permanecen únicamente en `/opt/provider-lab/.env` (`chmod 600`), nunca en git ni en HTML público.
- **Sincronización previa al 16 de diciembre:** Cada fin de ciclo actualiza `reports/`, `data/lab.db` y mantiene compatibilidad con `sync-from-vps1.ps1` hacia el Escritorio del usuario.

---

## Review Focus

1. **Reinicio / caída de PM2 a mitad de Fase 1 o Fase 2:** Al estar el estado del ciclo y `verification_queue` persistidos en SQLite (`cycles` + `verification_queue`), si PM2 reinicia a mitad de Fase 2 con 19 ítems pendientes, debe reanudar Fase 2 desde los 19 pendientes en lugar de reiniciar Fase 1 ni perder la investigación.
2. **Rate limit de GitHub API en 15 minutos continuos (`403` / `429`):** Sin token el límite de Search API es ~10 req/min y Core API 60 req/h; Fase 1 debe respetar `x-ratelimit-remaining` / `Retry-After` y alternar entre `raw.githubusercontent.com` (sin cuota API estricta para leer `package.json`, `index.min.json`, `README.md`, `src/` conocidos) y consultas espaciadas, o aprovechar `GITHUB_TOKEN` si está configurado.
3. **Imágenes blancas / placeholders (caso MangaPill `0 KB`):** Aunque el servidor devuelva `200 OK`, bytes `0` o buffers `< 20 KB` / imágenes uniformes deben rechazarse antes de puntuar ni gastar Gemini Vision.
4. **Hosts con `Referer` / TLS / `ffmpeg` vs navegador (caso Zilla / MP4Upload / YourUpload):** El proxy del reproductor web `/api/proxy-media?probeId=...` debe leer `headers_json` guardado en `probes` e inyectar `Referer`/`User-Agent` en servidor para que el navegador móvil reproduzca MP4/HLS sin CORS ni `403`.
5. **Bucle de recarga o bloqueo de UI móvil:** El dashboard web no debe recargar la página completa mientras el usuario está viendo un video en el reproductor integrado; actualizará la tabla vía `/ranking.json` + `/status.json` por DOM (`fetch`), sin cortar la reproducción.

---

## Flujo del Sistema v2

```mermaid
flowchart TD
    Start["Inicio / Recuperación desde SQLite"] --> CheckQ{"¿Hay ítems pending en cola?"}
    CheckQ -- "No" --> F1["FASE 1 · Investigación 15 min"]
    CheckQ -- "Sí" --> F2["FASE 2 · Comprobación Exhaustiva"]
    F1 --> F1a["Buscar APIs, Stremio y Repos en GitHub"]
    F1a --> F1b["Leer árboles de archivos e índices JSON"]
    F1b --> F1c["Organizar en Anime y Manga dentro de cola"]
    F1c --> F1d{"¿15 min cumplidos?"}
    F1d -- "No" --> F1a
    F1d -- "Sí" --> F2
    F2 --> F2a["Tomar siguiente ítem pending"]
    F2a --> F2b{"¿Tipo?"}
    F2b -- "API / Stremio" --> F2api["Probar búsqueda -> episodio -> stream/imagen"]
    F2b -- "Web / Extractor JS" --> F2web["Node Extractor + Playwright Intercept"]
    F2api --> Val["Validación Media"]
    F2web --> Val
    Val --> ValV["Video: ffprobe + 3 capturas ffmpeg + Gemini marca agua"]
    Val --> ValM["Manga: peso/resolución real + Gemini banners"]
    ValV --> Rank["Guardar en probes y ordenar Ranking Mejor a Peor"]
    ValM --> Rank
    Rank --> Left{"¿Quedan pending?"}
    Left -- "Sí" --> F2a
    Left -- "No" --> Snap["Snapshot diario + Actualizar Ranking"]
    Snap --> F1
```

---

## Estructura de Archivos

| Archivo | Responsabilidad | Acción |
| :--- | :--- | :--- |
| `crunchy/deploy/provider-lab/db.mjs` | Esquema SQLite con `cycles`, `verification_queue`, `probes.headers_json`, `probes.audio_tracks_json`, `probes.raw_evidence_json` y consultas ordenadas mejor→peor | Modificar |
| `crunchy/deploy/provider-lab/github-researcher.mjs` | Investigador de 15 min: busca APIs/repos GitHub, inspecciona árbol de archivos (`git/trees`), extrae endpoints de código (`src/`, `providers/`, `index.min.json`, `manifest.json`), respeta cuotas y llena `verification_queue` | Crear |
| `crunchy/deploy/provider-lab/browser-extractor.mjs` | Módulo bajo demanda con `playwright-core` + Chromium headless para interceptar `.m3u8`/`.mp4`, APIs JSON XHR o imágenes manga cuando Node estático no alcanza | Crear |
| `crunchy/deploy/provider-lab/deep-extractor.mjs` | Adaptadores de APIs (Consumet, Aniwatch/HiAnime, Stremio `catalog/stream`, MangaDex) + hosts (`MP4Upload`, `YourUpload`, `Voe`, `OK.ru`, `StreamWish`, `FileMoon`) + fallback a `browser-extractor.mjs` | Modificar |
| `crunchy/deploy/provider-lab/visual-inspector.mjs` | `ffprobe` (resolución, bitrate, códec, pistas audio, fake 4K), 3 capturas (`inicio`, `mitad`, `avanzado`), validación real de manga (`>= 20KB`, `>= 500px`, no imagen blanca), Gemini Vision marcas de agua y fórmula de ranking transparente | Modificar |
| `crunchy/deploy/provider-lab/agent.mjs` | Máquina de estados persistente (`runPhase1Research` 15 min → `runPhase2Verification` 100% cola), integración de referencia KAZE opcional y emisión de `status.json` + `ranking.json` + `ranking.md` | Modificar |
| `crunchy/deploy/provider-lab/ui-dashboard.mjs` | HTML/CSS/JS de la App Web interactiva: Semáforo y cronómetro, Bandeja de Investigación (Anime/Manga + Cola), **Reproductor Video HLS.js/MP4 + Visor Manga integrado**, y Tabla Ranking Mejor→Peor sin recargar la página mientras reproduces | Crear |
| `crunchy/deploy/provider-lab/server.mjs` | Servidor HTTP con `/status.json`, `/ranking.json`, `/captures/*`, `/api/proxy-media?probeId=...` (stream MP4/HLS reescribiendo segmentos `.m3u8` con headers guardados) y `/api/control` (agregar semilla/forzar fase) | Modificar |
| `crunchy/tests/unit/provider-lab.test.ts` | Suite TDD completa cubriendo cola persistente, filtro anti-ruido, validación imágenes en blanco, scoring mejor→peor, proxy-media SSRF guard y UI | Modificar |

---

## Tareas Atómicas (TDD + Verificación)

### Task 1: Persistencia de Ciclos, Cola de Verificación y Telemetría Media en SQLite

**Files:**
- Modify: `crunchy/deploy/provider-lab/db.mjs`
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- Produces in `db.mjs`:
  - `startOrResumeCycle(db, { researchDurationMs }) -> { id, phase, researchEndsAt, cycleNumber }`
  - `updateCyclePhase(db, cycleId, phase) -> void`
  - `enqueueVerificationItem(db, { cycleId, category, kind, targetName, repoFullName, url, metadata }) -> void`
  - `claimNextQueueItem(db) -> QueueItem | null`
  - `completeQueueItem(db, id, { status, resultSummary, probeId }) -> void`
  - `getQueueOverview(db) -> { pending, testing, verified, failed, blocked, items }`
  - `getProbeById(db, probeId) -> ProbeRow | null`

- [ ] **Step 1: Escribir tests fallidos de cola persistente y recuperación tras reinicio**
  - Test `resumes interrupted phase2 queue on restart without dropping pending items` en `tests/unit/provider-lab.test.ts`: crear DB temporal, iniciar ciclo, encolar 2 ítems (`anime`, `manga`), completar solo 1, reabrir DB con `startOrResumeCycle`, confirmar que devuelve el mismo `cycleId` en `phase2` con 1 ítem `pending`.
- [ ] **Step 2: Ejecutar Vitest y confirmar fallo (`startOrResumeCycle is not a function`)**
  - Run: `npx vitest run tests/unit/provider-lab.test.ts`
- [ ] **Step 3: Implementar tablas `cycles`, `verification_queue` y columnas `headers_json` / `audio_tracks_json` en `probes` dentro de `db.mjs`**
  - Añadir migración suave con `PRAGMA table_info(probes)` + `CREATE TABLE IF NOT EXISTS cycles` y `verification_queue`.
- [ ] **Step 4: Verificar que pasan los tests de `db.mjs`**
  - Run: `npx vitest run tests/unit/provider-lab.test.ts` -> Expected: PASS.

---

### Task 2: Motor de Investigación 15 Minutos Priorizando APIs y Código Fuente GitHub

**Files:**
- Create: `crunchy/deploy/provider-lab/github-researcher.mjs`
- Modify: `crunchy/deploy/provider-lab/github-discovery.mjs`
- Modify: `crunchy/deploy/provider-lab/seeds.json`
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- Consumes: `db.mjs` (`enqueueVerificationItem`, `upsertRepo`, `listSeeds`)
- Produces in `github-researcher.mjs`:
  - `inspectRepoCodeTree(fullName, branch, token) -> Promise<{ apiPatterns: string[], manifestUrls: string[], sourceBaseUrls: string[], repoKind: 'api' | 'stremio' | 'extension_index' | 'scraper' }>`
  - `classifyDiscoveryKind(repoMeta, endpoints, treeInsights) -> 'api' | 'stremio' | 'extractor' | 'web'`
  - `runTimedResearchPhase(db, { durationMs, token, log, onHeartbeat, shouldStop }) -> Promise<{ elapsedMs, reposFound, queuedAnime, queuedManga }>`

- [ ] **Step 1: Escribir tests fallidos para clasificación API-first, árbol de código y rechazo de ruido**
  - Test verificando que repos de OpenAI blogs, `kartoons` hindi, `gnula` películas, `drive.google.com` y `readme-typing-svg` son filtrados, mientras un repo con rutas `/anime/gogoanime`, `swagger.json` o `manifest.json` se clasifica como `'api'` / `'stremio'` con mayor prioridad que un sitio web genérico.
- [ ] **Step 2: Correr test y verificar fallo**
- [ ] **Step 3: Implementar `github-researcher.mjs`**
  - Inspecta `package.json`, `README.md`, `index.min.json`/`index.json`, y Git Trees (`/repos/:owner/:repo/git/trees/:branch?recursive=1`) buscando archivos de proveedores (`providers/`, `extractors/`, `routes/`, `src/anime/`, `src/manga/`, `manifest.json`) para extraer URLs reales de APIs, rutas Consumet/Aniwatch y baseUrls.
  - Ejecuta el bucle de 15 minutos (`durationMs = 900_000`) respetando `x-ratelimit-remaining` (espera adaptativa sin generar `403`), emitiendo latido y cronómetro restante cada 5s y llenando `verification_queue` organizada por `anime` y `manga`.
- [ ] **Step 4: Verificar PASS en `vitest`**

---

### Task 3: Validador Estricto de Calidad (`ffprobe` + 3 Capturas + Filtro Anti-Imagen-Blanca + Scoring Mejor→Peor)

**Files:**
- Modify: `crunchy/deploy/provider-lab/visual-inspector.mjs`
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- Produces in `visual-inspector.mjs`:
  - `probeVideo({ targetName, sourceUrl, mediaUrl, headers, captureDir, geminiKey })` con `audioTracks` (`spa`/`es-419`/`ja`/`en`), `headers` persistidos, 3 capturas (`15s`, `40%`, `75%`) y `totalScore` ponderado (`calidad real ffprobe` + `bitrate real` + `0 marcas de agua` + `audio español/latino` + `latencia`).
  - `probeMangaImage({ targetName, sourceUrl, imageUrl, headers, captureDir, geminiKey })` con rechazo estricto de archivos `< 20 KB` o `< 500 px` (evita páginas en blanco con `0 KB` puntuando `85`).

- [ ] **Step 1: Escribir test fallido para imagen manga en blanco (`0 KB` / `< 20 KB`) y scoring audio latino + 1080p limpio**
  - Confirmar que una imagen `< 20 KB` obtiene `totalScore === 0` con veredicto `"Imagen inválida o en blanco (< 20 KB)"`, y que un video `1080p limpio con audio latino` supera a un `1080p con marca persistente`.
- [ ] **Step 2: Ejecutar Vitest para confirmar fallo**
- [ ] **Step 3: Actualizar `visual-inspector.mjs` con guardas estrictas, pistas de audio desde `ffprobe` y 3 capturas**
- [ ] **Step 4: Verificar PASS en `vitest`**

---

### Task 4: Playwright Headless bajo Demanda + Adaptadores Profundos de APIs (`deep-extractor.mjs` + `browser-extractor.mjs`)

**Files:**
- Create: `crunchy/deploy/provider-lab/browser-extractor.mjs`
- Modify: `crunchy/deploy/provider-lab/deep-extractor.mjs`
- Infrastructure (VPS 1): Instalar `playwright-core` + Chromium headless en `/opt/provider-lab` con limpieza de recursos por ejecución.
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- Produces in `browser-extractor.mjs`:
  - `interceptMediaInBrowser(url, { mode: 'video' | 'manga', timeoutMs }) -> Promise<{ ok, mediaUrls: string[], imageUrls: string[], apiEndpoints: string[], headers, error }>`
- Produces in `deep-extractor.mjs`:
  - `probeConsumetOrAniwatchApi(apiBaseUrl, category)` (prueba `/anime/.../watch` o `/api/v2/hianime/...` o `/meta/anilist/...` para sacar stream `.m3u8` real)
  - `probeStremioAddon(manifestUrl)` (`manifest.json` → `catalog` → `stream` → `.m3u8`/`.mp4`)
  - `verifyQueueItem(item, { captureDir, geminiKey, useBrowserFallback })` -> ejecuta protocolo acorde al `kind` (`api`, `stremio`, `extractor`, `web`) usando Node directo primero y activando `interceptMediaInBrowser` cuando haya JS/player dinámico.

- [ ] **Step 1: Escribir tests unitarios con respuestas simuladas para `probeConsumetOrAniwatchApi` y `probeStremioAddon`**
- [ ] **Step 2: Confirmar fallo inicial**
- [ ] **Step 3: Implementar adaptadores API + `browser-extractor.mjs` (con `try/finally { await browser.close(); }` garantizado)**
- [ ] **Step 4: Verificar PASS en `vitest`**

---

### Task 5: Orquestador Exhaustivo Fase 1 ↔ Fase 2 (`agent.mjs`)

**Files:**
- Modify: `crunchy/deploy/provider-lab/agent.mjs`
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- Consumes: `db.mjs`, `github-researcher.mjs`, `deep-extractor.mjs`, `visual-inspector.mjs`, `ui-dashboard.mjs`
- Produces: `runDaemonLoop(baseDir, { researchMs, useBrowserFallback })`

- [ ] **Step 1: Escribir test de integración simulando ciclo completo Fase 1 → Fase 2 hasta vaciar cola**
  - Verificar que `runCycle` / máquina de estados no regresa a Fase 1 mientras haya ítems `pending` y genera snapshot diario + reportes ordenados del mejor al peor al vaciar la cola.
- [ ] **Step 2: Correr test y verificar fallo**
- [ ] **Step 3: Refactorizar `agent.mjs` para separar claramente `Fase 1 (15 min)` → `Fase 2 (100% cola)` con actualización continua de `status.json` y `ranking.json` tras cada ítem probado**
- [ ] **Step 4: Verificar PASS en `vitest`**

---

### Task 6: Proxy Seguro de Media y App Web con Reproductor Video HLS/MP4 + Visor Manga (`server.mjs` + `ui-dashboard.mjs`)

**Files:**
- Create: `crunchy/deploy/provider-lab/ui-dashboard.mjs`
- Modify: `crunchy/deploy/provider-lab/server.mjs`
- Test: `crunchy/tests/unit/provider-lab.test.ts`

**Interfaces:**
- `server.mjs` endpoints:
  - `GET /status.json` -> fase actual, cronómetro restante de 15 min, ítem actual en prueba y progreso de cola (`done/total`).
  - `GET /ranking.json` -> ranking completo actualizado, cola organizada en Anime y Manga, capturas y metadata `probe_id`.
  - `GET /api/proxy-media?probeId=<id>&target=<optionalSegmentUrl>` -> busca `probe` en SQLite; valida que `target` coincida con `media_url` o su mismo origen/CDN HLS; inyecta `headers_json` (`Referer`/`User-Agent`); si es `.m3u8` reescribe playlists hijas/segmentos a `/api/proxy-media?probeId=...&target=...`; si es `.mp4`/imagen soporta HTTP `Range` (`206 Partial Content`) para poder adelantar/retroceder en el reproductor del móvil.
  - `POST /api/control` -> acciones seguras autenticas por Caddy (`add-seed`, `skip-to-phase2`) para controlar la VPS 1 desde el teléfono.
- `ui-dashboard.mjs`:
  - **1. Semáforo y Cronómetro en Vivo (0 recargas bruscas):** Muestra cronómetro real `15:00` en Fase 1 y barra exacta `14 / 42 probados` en Fase 2; actualiza tablas vía `fetch('/ranking.json')` para no cortar nunca el reproductor si estás viendo un capítulo.
  - **2. Organizado de Investigación (Anime vs Manga):** Pestañas con todo lo encontrado en GitHub (APIs, Stremio, repos) y badge en tiempo real de su estado en cola.
  - **3. Reproductor Video (HLS.js + MP4) y Visor de Manga Integrado:** Botón `▶ Reproducir / Inspeccionar` en cada fila del ranking que abre un reproductor en la propia página con el video proxyeado, las 3 capturas sacadas por `ffmpeg`, telemetría `ffprobe` (`kbps`, códec, pistas audio) y veredicto de marcas de agua; y para Manga abre el visor con la imagen real a tamaño completo.
  - **4. Ranking del Mejor al Peor:** Orden estricto descendente por `total_score`, separado en Anime y Manga.

- [ ] **Step 1: Escribir tests de seguridad del proxy (`/api/proxy-media` rechaza `probeId` inexistente o URL arbitraria fuera de origen) y presencia de reproductor HLS/Visor Manga en `buildHtmlReport`**
- [ ] **Step 2: Confirmar fallo inicial**
- [ ] **Step 3: Implementar `ui-dashboard.mjs` y endpoints `/api/proxy-media` + `/api/control` en `server.mjs`**
- [ ] **Step 4: Verificar PASS en `vitest`, `npm run typecheck` y `npm run lint`**

---

### Task 7: Instalación en VPS 1, Despliegue en Vivo y Auditoría Real con `/browser`

**Files:**
- Server `/opt/provider-lab/` on VPS 1 (alias local histórico `vps1`)

- [ ] **Step 1: Instalar `playwright-core` + Chromium y librerías del sistema requeridas en VPS 1 (`/opt/provider-lab`), verificando memoria libre**
- [ ] **Step 2: Subir todos los módulos v2, limpiar registros ruidosos previos en `lab.db`, reiniciar `provider-lab-web` y `provider-lab-worker` en PM2 (`pm2 save`)**
- [ ] **Step 3: Verificar en vivo un ciclo completo de investigación (con timeout de prueba corto si hace falta validar transición 1→2 y luego dejar 15 min) + probar `/api/proxy-media` con `curl`**
- [ ] **Step 4: Abrir `http://<HOST_VPS1>:8088/` con `/browser`, verificar el semáforo con cronómetro, las pestañas Anime/Manga organizadas, hacer clic en `▶ Reproducir / Inspeccionar` para comprobar que el video/manga y las capturas cargan en el reproductor integrado sin errores de consola, y verificar `sync-from-vps1.ps1`**
