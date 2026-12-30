# Compilación en la nube (GitHub Actions)

> Actualizado: 30 de diciembre de 2026. Web, resolver y APK se compilan en **GitHub Actions**: ni el PC ni la VM compilan. Los scripts locales quedan como respaldo.

## Resumen

| Workflow | Archivo | Cuándo corre | Qué hace |
| --- | --- | --- | --- |
| **Build web (Orunei)** | `.github/workflows/build-web.yml` | Push a `main` (solo rutas de la web) → compila y deja artefacto. Manual con `deploy=true` → además despliega | `npm ci` + `next build` (Node 22) → paquete standalone → Blob privado → Azure Run Command activa el release en `kaze-unified-vm` y purga Cloudflare |
| **Build APK (KAZE)** | `.github/workflows/build-apk.yml` | Solo manual (`workflow_dispatch`) | Compila `assembleRelease` (JDK 17); si `verify=true && !deploy`, corre `ReleaseContractsTest` y prueba en emulador Android 15 (`-gpu swangle_indirect`); si `deploy=true`, publica APK + `app-version.json` en `kaze-unified-vm` y sincroniza con PanBot |
| **Build resolver** | `.github/workflows/build-resolver.yml` | Push a `main` (solo compila) o manual con `deploy=true` | Compila el bundle (`esbuild`) con `deploy/resolver/segment-proxy.js` y, al desplegar, publica por Azure Run Command en `kaze-unified-vm` limpiando el caché `stream:*` |
| **CI** | `.github/workflows/ci.yml` | Push a `main` | Typecheck, lint y tests. No produce releases |

## Web (`Build web`)

- **Compila** en cada push a `main` cuando cambian `src/**`, `public/**`, `package.json`, `package-lock.json`, `next.config.ts`, `tsconfig.json`, configuración de estilos o el propio workflow. El artefacto `orunei-web.tgz` queda 7 días.
- **Despliega** solo si se lanza a mano con `deploy=true`: sube el artefacto al contenedor privado `deployments` y ejecuta `/usr/local/sbin/orunei-activate-web-release` mediante Azure Run Command. La identidad administrada de `kaze-unified-vm` descarga el paquete; el activador conserva el release anterior y hace rollback si falla el healthcheck. No se abre SSH ni se asigna una IP pública. Tras el healthcheck, purga Cloudflare si el token está cargado.
- El paso de compilación **reintenta hasta 3 veces con 75 s de espera**: el prerender pega a AniList y su rate limit por IP (~90 pet/min) es la causa habitual de fallos (`AniList rate limit reached` al prerenderizar `/seasonal` o `/`). Si aun así falla, re-lanza el workflow (otro runner = otra IP).
- Las variables `NEXT_PUBLIC_*` se escriben tal cual en `.env.production.local` desde el secreto `ENV_PRODUCTION_LOCAL` (solo líneas `NEXT_PUBLIC_*`).

## APK (`Build APK`)

- Entradas manuales: `notes` (obligatorio), `required` (actualización obligatoria), `deploy` (publicar en producción), `verify` (correr suite E2E en emulador Android 15), `reuse_run` (ID de corrida previa verificada para publicar o re-probar sin recompilar), `verify_live` y `verify_update_code`.
- Flujo recomendado:
  1. Lanzar primero `-f verify=true -f deploy=false` → corre `./gradlew testDebugUnitTest --tests '*ReleaseContractsTest' assembleRelease` y el job `verify` (`mobile/tools/verify-android.py` sobre emulador API 35 con `-gpu swangle_indirect`).
  2. Publicar exactamente esa APK verificada con `-f reuse_run=<id> -f deploy=true -f notes="…"`. El job `deploy` comprueba vía GitHub API que `reuse_run` coincide en SHA y tiene `verify` en `success` antes de subirla a Blob Storage y activar en `kaze-unified-vm`.
- `versionCode`/`versionName` se leen de `mobile/app/build.gradle.kts`. **Sube el `versionCode` en el repo antes de compilar** (igual que con `publish-apk.ps1`): la app compara ese código para avisar y `deploy` exige que supere al publicado.
- La firma sale de los secretos (abajo): el workflow decodifica la keystore y genera un `local.properties` temporal con la firma y los valores públicos de Supabase/AniList. **Es la misma llave de siempre**: si cambiara, las apps instaladas tendrían que desinstalarse para actualizar.
- La VM Kaze no tiene IP pública: el deploy ya no intenta abrir SSH. El runner obtiene un enlace temporal al artefacto de su propia ejecución y ordena a Azure Run Command descargarlo dentro de la VM. La VM verifica el ZIP, actualiza `kaze.apk` de forma atómica, publica después `app-version.json`, comprueba permisos del usuario Caddy y devuelve el hash SHA-256. A continuación el workflow sincroniza el JSON a `/opt/panbot/app-version.json` mediante Run Command.
- PanBot lee el archivo local porque Cloudflare puede desafiar peticiones desde la VM de Azure. La URL pública lleva `?v=<versionCode>`. El deploy confirma el origen privado; un `403` de Cloudflare en la URL pública desde Azure no significa que el archivo falte.

## Resolver de streaming

- `.github/workflows/build-resolver.yml` compila y prueba el bundle en Actions. Con `deploy=true`, empaqueta el bundle y `segment-proxy.js`, y Azure Run Command los instala en la VM privada.
- El workflow conserva copias en `/opt/kaze-resolver/rollback/`, reinicia el servicio systemd `kaze-resolver`, verifica `/health` y purga solo las claves Redis `stream:*` para que no sobrevivan coincidencias antiguas.

## Secretos y variables (nunca valores en el repo)

En *Settings → Secrets and variables → Actions* del repo:

| Nombre | Tipo | Origen |
| --- | --- | --- |
| `AZURE_CREDENTIALS` | Secreto | Principal de servicio de Actions para `kaze-unified-vm` (`Reader`, `Run Command`, `Storage Blob Data Contributor` en `deployments`) y `panbot-vm` |
| `PANBOT_SSH_KEY`, `PANBOT_HOST`, `PANBOT_USER` | Secretos | SSH de la VM de PanBot (`RG-PANBOT`, usado por `deploy-panbot.yml` abriendo NSG temporalmente) |
| `KEYSTORE_BASE64` | Secreto | Keystore de firma en base64 (vive fuera del repo) |
| `KAZE_KEYSTORE_PASSWORD`, `KAZE_KEY_ALIAS`, `KAZE_KEY_PASSWORD` | Secretos | `mobile/local.properties` |
| `ENV_PRODUCTION_LOCAL` | Secreto | Solo las líneas `NEXT_PUBLIC_*` de tu `.env.production.local` (la `SUPABASE_SERVICE_ROLE_KEY` **nunca** va al build: el servidor la lee de `/opt/orunei-web/shared/.env`) |
| `CF_PURGE_TOKEN` | Secreto (opcional) | Token con `Zone → Cache Purge → Purge` para `orunei.sbs`; sin él, el paso se omite. Si el token existe pero carece del alcance, el workflow falla para que no se reporte una purga inexistente |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_ANILIST_CLIENT_ID` | Variables | Las mismas `NEXT_PUBLIC_*` de producción (públicas por diseño; alimentan el `BuildConfig` de la app) |

Rotación: si cambia alguna llave, actualiza su secreto (`gh secret set NOMBRE < archivo`). Los nombres de secretos no pueden usarse en condiciones `if:` de los workflows (GitHub lo rechaza al validar el archivo); las guardas van dentro del script del paso.

## Uso diario

```powershell
# Desplegar la web (compila + despliega + purga Cloudflare)
gh workflow run build-web.yml -f deploy=true

# Solo compilar la web y dejar el artefacto
gh workflow run build-web.yml -f deploy=false

# Compilar y verificar la APK en emulador Android 15 (sube antes el versionCode en mobile/app/build.gradle.kts)
gh workflow run build-apk.yml -f verify=true -f deploy=false -f notes="Qué cambió en esta versión"

# Publicar la APK ya verificada (sin recompilar)
gh workflow run build-apk.yml -f reuse_run=<id> -f deploy=true -f notes="Qué cambió en esta versión"

# Publicar el resolver y vaciar sus coincidencias cacheadas
gh workflow run build-resolver.yml -f deploy=true

# Ver corridas
gh run list
gh run watch <id>
```

Sin `gh`: pestaña **Actions** del repo → *Build web (Orunei)* / *Build APK (KAZE)* → *Run workflow*.

## Respaldo local (cuando Actions no está disponible)

Los scripts de siempre siguen funcionando y producen el mismo resultado (compilan en el PC):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\deploy-vps.ps1
powershell -ExecutionPolicy Bypass -File deploy\publish-apk.ps1 -Build -Notes "…"
```

En una mudanza de VPS, el script local acepta `-Server <alias>` (ver [`GUIA_MUDANZA_VPS.md`](GUIA_MUDANZA_VPS.md)); el workflow usa siempre el host de los secretos (`VPS_HOST`), así que allí hay que actualizar el secreto o usar el script.

## Trampas conocidas

- **Rate limit de AniList (429)** al prerenderizar: el workflow ya reintenta (3 × 75 s). Si persiste, re-lanza el workflow recién pasado un minuto.
- **`secrets` en `if:` no vale**: GitHub rechaza el archivo completo ("Unrecognized named-value: 'secrets'"). Las condiciones van con `inputs.*`/`vars.*` o como guarda dentro del `run:`.
- **Avisos deprecados de Node 20** en `actions/checkout@v4`/`setup-node@v4`/`upload-artifact@v4`: cosméticos; GitHub los fuerza a Node 24.
- El artefacto de GitHub (7 días) **no** es el respaldo: el release vivo y su historial están en la VM (`/opt/orunei-web/releases/`), y no se borra ninguno.
- La VM Kaze es privada. Web, resolver y APK ya publican por Run Command; el despliegue de PanBot conserva su ruta SSH de respaldo.
