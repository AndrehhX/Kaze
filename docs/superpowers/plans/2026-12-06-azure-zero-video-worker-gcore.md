# Azure Zero-Video Worker and Gcore Implementation Plan

> **Borrador sustituido:** la configuración vigente en el código local volvió a **50 % Worker / 50 % VPS**. Consulta [el diseño actualizado](../specs/2026-12-06-azure-zero-video-worker-gcore-design.md). No uses las variables Gcore de este plan para configurar el Worker actual.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preparar una ruta de entrega de video Worker/Gcore que deje Azure solo para web y JSON, con un borrador local no desplegado.

**Architecture:** El resolver mantiene proxy por defecto y habilita entrega directa mediante flags server-side por host/proveedor. Un FastEdge app valida URL/firma contra una allowlist y reenvía `Range` directamente al proveedor. El Worker usa solo dos destinos con peso Gcore configurable (25 por defecto) y el resto en el Worker.

**Tech Stack:** TypeScript/Next.js, Cloudflare Worker JavaScript, Vitest, Gcore FastEdge WebAssembly JavaScript y un script Node.js para comprobaciones de transferencia. Rust queda opcional.

**Spec:** `docs/superpowers/specs/2026-12-06-azure-zero-video-worker-gcore-design.md`

## Global Constraints

- Preservar el árbol de trabajo existente; los archivos objetivo ya contienen cambios locales sin commit.
- Ningún despliegue a Azure, Cloudflare o Gcore en este plan.
- Flags directos vacíos por defecto; valor predeterminado del reparto: 75 % Worker / 25 % Gcore.
- Azure puede entregar JSON, nunca URLs de segmentos que tengan a Azure como host/origen.
- No añadir en esta etapa caché de segmentos ni contadores avanzados de consumo.
- FastEdge solo puede solicitar hosts de medios incluidos en allowlist, con firma vigente y método `GET`/`HEAD`.

## Review Focus

- URL de origen malformada, privada, Azure o fuera de allowlist → rechazo antes de `fetch` (Worker y FastEdge).
- Firma ausente, alterada o vencida → rechazo; ninguna respuesta queda cacheada.
- `Range` inválido/no soportado o upstream sin `206` correcto → error identificable, sin fingir `Content-Range`.
- `GCORE_SEGMENT_WEIGHT` vacío, no numérico o fuera de `0..100` → usar el valor seguro exacto `25`; Worker siempre recibe el complemento para sumar 100.
- Gcore saludable durante `/health` pero lento/fallando en el cuerpo → el ensayo debe reportar timeout/cuerpo truncado; no declarar FastEdge validado por recibir solo headers.

---

### Task 1: Entrega directa opcional por proveedor

**Files:**
- Modify: `src/lib/media/providers/stream-resolver.ts`
- Test: `tests/unit/stream-provider.test.ts`
- Create: `docs/streaming/STREAM_DIRECT_TESTING.md`

**Interfaces:**
- Add `type DirectMediaProvider = "zilla-hls" | "jkanime-hls" | "okru" | "mp4upload" | "yourupload"`.
- Add a pure helper that receives `{ provider, targetUrl, referer?, origin? }` and returns the direct target only when `ORUNEI_DIRECT_MEDIA_PROVIDERS` contains that provider; otherwise return the existing Worker proxy URL.
- The environment variable is server-side, comma-separated, and empty by default.

- [x] Add tests for every provider proving empty env keeps proxy URLs and a single enabled provider affects only matching URLs.
- [x] Run targeted `stream-provider.test.ts`; final implementation passes with all non-opted providers proxied.
- [x] Pass the provider key at every media URL call. Map AnimeAV1 Zilla/MP4Upload/YourUpload; LatAnime OK.ru/MP4Upload/YourUpload; JKAnime HLS; MonosChinos MP4Upload/YourUpload; AnimeFLV MP4Upload/YourUpload.
- [x] Add the quick browser guide with CORS, Range, Referer, playback, and seeking checks.
- [x] Run the Playwright Chromium audit against Frieren T1E1 from `https://orunei.sbs`; record per-host results in `docs/streaming/STREAM_DIRECT_TEST_RESULTS.md`. None passed all checks.

### Task 2: Minimal FastEdge direct segment proxy and real-transfer harness

**Files:**
- Create: `deploy/gcore-fastedge/Cargo.toml`
- Create: `deploy/gcore-fastedge/src/lib.rs`
- Create: `deploy/gcore-fastedge/test-segment.mjs`
- Create: `deploy/gcore-fastedge/README.md`
- Add JS alternative: `deploy/gcore-fastedge/js/src/{index.js,proxy-core.mjs}`
- Test: `tests/unit/gcore-fastedge-js.test.ts`

**Interfaces:**
- FastEdge accepts the Worker-rewritten `url`, `referer`, `origin`, `exp`, `sig` query fields. `GET /health` returns `200` without contacting an origin. JavaScript uses the official `fastedge::env` and `fastedge::secret` modules.
- Media endpoint accepts only `GET` and `HEAD`, verifies the same HMAC host/expiry format as the Worker, checks the allowed host list at every redirect (maximum 3 redirects), forwards request `Range`, `User-Agent`, `Referer`, and `Origin`, and returns upstream status plus `Content-Type`, `Content-Length`, `Accept-Ranges`, and `Content-Range` when present. Include CORS `*` and expose the range headers needed by hls.js.
- Test script reads source URL and FastEdge URL/headers from environment; it must not print full signed URLs or secrets.

- [x] Add Vitest unit tests for allowlist, Azure blocking, signature expiry/validation, Range/header forwarding, and redirect handling.
- [x] Implement the primary JavaScript FastEdge app with official SDK secrets/env, allowlist, manual redirects (max 3) and revalidation, bounded fetch timeout, streaming response body, and no cache. Rust remains optional.
- [x] Add the test script to compare full `.ts` status/length/hash and `Range: bytes=0-4095` status/Content-Range/body hash without printing signed URLs or secrets.
- [x] Document local configuration and the isolated-resource runtime-metrics procedure. No resource was created or deployed.
- [x] JavaScript WASM bundle build and Vitest pass without Rust/`link.exe`. A live FastEdge transfer remains **unverified** until run against an isolated Gcore resource and its runtime metrics.

### Task 3: Two-way Worker/Gcore split and Azure target blocking

**Files:**
- Modify: `deploy/cloudflare-worker/orunei-stream-worker.js`
- Test: `tests/unit/cloudflare-worker-split.test.ts`
- Modify: `docs/superpowers/plans/2026-12-05-optimizacion-y-mudanza-orunei.md` only if a current production instruction still says the old three-way weights are active.

**Interfaces:**
- Read integer `GCORE_SEGMENT_WEIGHT` (default `25`, valid `0..100`); Worker weight is `100 - GCORE_SEGMENT_WEIGHT`.
- `buildSegmentSplit` requires signing key and healthy Gcore, not `VPS_SEGMENT_BASE`.
- Split result includes only `worker`, `gcore`, `weights`, `exp`, and `sigs`; `rewriteM3U8` never emits `VPS_SEGMENT_BASE`.

- [x] Add tests for 75/25 distribution, missing VPS base, invalid weight, manifest/subtitle handling, Azure destinations, custom Azure origin, and redirects.
- [x] Run `npm test -- --run tests/unit/cloudflare-worker-split.test.ts tests/unit/stream-provider.test.ts`; both files pass.
- [x] Replace the three-route scheduler and VPS health path with Worker/Gcore scheduling. Allow HTTPS `.gcorecdn.com`, `*.fastedge.gcore.cloud`, and custom domains explicitly listed in `GCORE_SEGMENT_HOSTS`; reject Azure.
- [x] Keep `/api/playback/session` JSON-only and reject Azure media targets from grants while allowing the resolver JSON endpoint to use Azure.
- [x] Inspect targeted changes and preserve the existing working tree; no production deployment.

## 24-Hour Pilot Checklist

- Cloudflare Dashboard → Workers & Pages → account/Worker metrics: total daily requests across the account; target below 100,000, with a pilot stop threshold set below the limit.
- Gcore CDN resource analytics: delivered traffic, request count, FastEdge calls, origin requests, and execution errors; remain below 1 TB/month and treat usage as billable beyond the included tier.
- Azure Monitor: VM/NIC `Network Out Total`, plus application logs filtered for `/api/stream/seg`, `/api/stream/proxy`, `.m3u8`, `.ts`, `.m4s`, and `video/*`; video segment bytes must be zero.
- Compare the split actually emitted in sampled manifests with response bytes measured at Cloudflare/Gcore. Do not extrapolate the 75/25 request ratio as a byte ratio.
