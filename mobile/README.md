# KAZE — Tu universo anime en Android

Native Android anime app in Kotlin + Jetpack Compose (`7.0.2`, `versionCode 23`): live AniList catalogue, offline-first personal library, cloud sync, real playback (`OruneiMediaProvider` via `/api/playback/session`), offline downloads, Google Credential Manager + AniList OAuth, visual themes (including `MidnightNeon` & glass/haptics), notifications, in-app update checker, and synchronized watch parties.

**Historical initial snapshot (nov 2026):** [docs/STATUS.md](docs/STATUS.md) ·
**Initial schema notes:** [docs/BACKEND.md](docs/BACKEND.md) · **Live schema & cloud CI:** [`AGENTS.md`](../AGENTS.md) / [`docs/COMPILACION_EN_LA_NUBE.md`](../docs/COMPILACION_EN_LA_NUBE.md)

## Build

Requirements: JDK 17, Android SDK platform 35 + build-tools 35 (set `sdk.dir` in `local.properties`).

```bash
./gradlew assembleDebug        # Windows: gradlew.bat assembleDebug
```

Output: `app/build/outputs/apk/debug/app-debug.apk` (application id `com.kaze.mobile`, label "KAZE",
minSdk 26, targetSdk 35).

```bash
./gradlew testDebugUnitTest    # JVM/Robolectric unit and component tests
./gradlew testDebugUnitTest -Pkaze.uiTests=true   # includes AppSmokeTest; needs a working live catalogue
./gradlew connectedDebugAndroidTest   # on-device tests (Android Keystore); needs a device or emulator
./gradlew testDebugUnitTest --tests "*ScreenshotCapture*" -Pkaze.screenshots=true   # renders screens to app/build/screenshots
```

Install on a device: `adb install -r app/build/outputs/apk/debug/app-debug.apk`

### Optional configuration (`local.properties`, never committed)
```properties
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_ANON_KEY=...          # public anon key only
ANILIST_CLIENT_ID=...          # AniList client id (no secret)
```
Without these the app runs in guest mode: browsing, discovery, demo playback, local library,
progress, themes and a local watch-party demo all work.

## Architecture

Single Gradle module, feature-oriented packages, MVVM with unidirectional data flow, Hilt DI.

```
core/        designsystem (themes, glass/haptics, motion, components), database (Room), datastore,
             network, security (Keystore token store), text (safe rich text), analytics, di
domain/      models, recommendation engine, Anime DNA, sync planner, party sync, playback contracts, achievements, social models
data/        anilist (GraphQL client + cached repository), library (Room repos), playback (OruneiMediaProvider + DownloadRepository),
             backend (Supabase REST/auth, Realtime, social, parties, AniList OAuth, cloud sync)
feature/     home, discover, detail, player, library, profile, community, social, party, auth, settings, onboarding, update
navigation/  type-safe routes, adaptive shell (floating nav pill / tablet rail / mini player), deep links
notifications/ channels + WorkManager refresh
```

Key decisions
- **AniList over plain OkHttp + kotlinx.serialization** with hand-written typed queries (no schema
  download step). The home screen batches sections cleanly and omits unset variables.
- **Room is the library's source of truth.** Sync (AniList or KAZE cloud) goes through a three-way
  planner; when both sides changed, the user picks — progress is never silently overwritten.
- **Playback is separated from metadata.** `MediaProvider` (`OruneiMediaProvider`) calls `https://www.orunei.sbs/api/playback/session`, receives `PlaybackSource` (direct/CDN MP4 or HLS worker streams, `availableServers`, `currentServer`, `isDubbedAvailable`, `isEnglishDubAvailable`, `hardsub` detection, AniSkip markers, subtitles), and supports offline episode downloads (`DownloadRepository`) plus quick subtitle toggling in `PlayerScreen`.
- **Watch parties are server-authoritative.** `watch_party_control` stamps `state_updated_at` with the **database clock**; clients estimate offset (`server_time()`) and correct drift smoothly.
- **Supabase without the SDK**: GoTrue (PKCE / Google Credential Manager), PostgREST and Realtime over OkHttp with the user's JWT so Row Level Security applies.

## Themes
| Midnight Neon | Sakura Dream | Cyber Pulse | Zen Studio |
|---|---|---|---|
| Glow surfaces, spring motion, perspective grid | Soft cards, drifting petals, gentle motion | Cut corners, monospace labels, scanlines, directional motion | Serif editorial type, hairlines, ensō, minimal fades |

Themes animate token-by-token, follow system light/dark if desired, support Material You accent
(Android 12+), high contrast and reduced motion (also honoured from Android's animator scale).

## Signature interactions
Cinematic hero (parallax + per-theme title choreography), poster→detail shared-element expansion,
animated theme switching, Anime Roulette reel, profile reveal, player fullscreen/PiP, completion
celebration, themed navigation indicator, spoiler reveal, floating watch-party reactions.

## Release signing
Debug builds use the SDK debug key. For release, create a keystore outside the repo and supply it
via environment variables / CI secrets in a `signingConfigs` block — never commit `*.jks` (already
in `.gitignore`). Release builds enable R8 minification and resource shrinking.

Production releases are built and verified in GitHub Actions (workflow `Build APK (KAZE)`):
bump `versionCode`/`versionName` in `app/build.gradle.kts`, verify with `-f verify=true -f deploy=false` (runs `*ReleaseContractsTest`, `assembleRelease`, and Android 15 emulator E2E via `-gpu swangle_indirect`), and then publish with `-f reuse_run=<id> -f deploy=true`.
It signs with the same keystore (CI secrets), uploads the artifact, activates `kaze.apk?v=<versionCode>` + `app-version.json` in Azure (`kaze-unified-vm`), and syncs the manifest with PanBot. Local release builds still work via `local.properties` / `deploy\publish-apk.ps1`. See `docs/COMPILACION_EN_LA_NUBE.md`.

## Content & licences
Metadata, artwork and reviews come from the AniList API and belong to their owners. KAZE does not host media files.
