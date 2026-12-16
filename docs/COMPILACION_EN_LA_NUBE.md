# Compilación en la nube (GitHub Actions)

> Actualizado: 8 de diciembre de 2026. La web y la APK de producción se compilan en **GitHub Actions**: ni el PC ni la VPS compilan. Los scripts locales (`deploy\deploy-vps.ps1`, `deploy\publish-apk.ps1`) quedan como **respaldo** y siguen funcionando igual.

## Resumen

| Workflow | Archivo | Cuándo corre | Qué hace |
| --- | --- | --- | --- |
| **Build web (Orunei)** | `.github/workflows/build-web.yml` | Push a `main` (solo rutas de la web) → compila y deja artefacto. Manual con `deploy=true` → además despliega | `npm ci` + `next build` (Node 22) → paquete standalone → Blob privado → Azure Run Command activa el release en `kaze-unified-vm` y purga Cloudflare |
| **Build APK (KAZE)** | `.github/workflows/build-apk.yml` | Solo manual (`workflow_dispatch`) | Gradle `assembleRelease` (JDK 17) y, si `deploy=true`, publica APK + `app-version.json` en la VPS y copia el JSON a PanBot (Azure) |
| **CI** (existente) | `.github/workflows/ci.yml` | Push a `main` | Typecheck, lint y tests. No produce releases |

Validado el 8/12/2026: build web verde (4m05s) con despliegue real a la VPS verificado (release `20261208-013149`, web y API en 200) y build APK verde (5m51s, solo compilar; su publicación se estrena en el próximo release).

## Web (`Build web`)

- **Compila** en cada push a `main` cuando cambian `src/**`, `public/**`, `package.json`, `package-lock.json`, `next.config.ts`, `tsconfig.json`, configuración de estilos o el propio workflow. El artefacto `orunei-web.tgz` queda 7 días.
- **Despliega** solo si se lanza a mano con `deploy=true`: sube el artefacto al contenedor privado `deployments` y ejecuta `/usr/local/sbin/orunei-activate-web-release` mediante Azure Run Command. La identidad administrada de `kaze-unified-vm` descarga el paquete; el activador conserva el release anterior y hace rollback si falla el healthcheck. No se abre SSH ni se asigna una IP pública. Tras el healthcheck, purga Cloudflare si el token está cargado.
- El paso de compilación **reintenta hasta 3 veces con 75 s de espera**: el prerender pega a AniList y su rate limit por IP (~90 pet/min) es la causa habitual de fallos (`AniList rate limit reached` al prerenderizar `/seasonal` o `/`). Si aun así falla, re-lanza el workflow (otro runner = otra IP).
- Las variables `NEXT_PUBLIC_*` se escriben tal cual en `.env.production.local` desde el secreto `ENV_PRODUCTION_LOCAL` (solo líneas `NEXT_PUBLIC_*`).

## APK (`Build APK`)

- Entradas manuales: `notes` (obligatorio), `required` (actualización obligatoria) y `deploy` (publicar en la VPS; sin esto solo compila y deja el artefacto).

- `versionCode`/`versionName` se leen de `mobile/app/build.gradle.kts`. **Sube el `versionCode` en el repo antes de lanzar** (igual que con `publish-apk.ps1`): las apps solo avisan si el publicado es mayor que el suyo.
- La firma sale de los secretos (abajo): el workflow decodifica la keystore y genera un `local.properties` temporal con la firma y los valores públicos de Supabase/AniList. **Es la misma llave de siempre**: si cambiara, las apps instaladas tendrían que desinstalarse para actualizar.
- Al publicar: primero la APK y después `app-version.json` en `/opt/orunei-web/shared/downloads` de la VPS (para que nadie vea el aviso antes de que la APK exista), con su `sha256sum` en el log; luego copia el JSON a `/opt/panbot/app-version.json` en Azure (best-effort, PanBot lo lee de archivo local porque Cloudflare lo reta desde esa IP). La URL pública lleva `?v=<versionCode>` (anti-caché; Cloudflare no cachea ese JSON) y PanBot anuncia la nueva versión en Discord al detectar el cambio. El workflow verifica al final que el JSON publicado ya trae el `versionCode` esperado. Es el mismo flujo de siempre: no cambió el orden ni los destinos, solo quién compila.

## Secretos y variables (nunca valores en el repo)

En *Settings → Secrets and variables → Actions* del repo:

| Nombre | Tipo | Origen |
| --- | --- | --- |
| `VPS_SSH_KEY` | Secreto | Contenido de `~/.ssh/vps_orunei` |
| `VPS_HOST`, `VPS_USER` | Secretos | `HostName`/`User` del alias `vps` en tu `~/.ssh/config` |
| `AZURE_CREDENTIALS` | Secreto | Principal de servicio de Actions; `Reader` en `rg-kaze-unificado`, permiso `Kaze VM Run Command` en `kaze-unified-vm` y `Storage Blob Data Contributor` solo en el contenedor `deployments` |
| `PANBOT_SSH_KEY`, `PANBOT_HOST`, `PANBOT_USER` | Secretos | Igual, del alias `panbot-azure` |
| `KEYSTORE_BASE64` | Secreto | Keystore de firma en base64 (vive fuera del repo) |
| `KAZE_KEYSTORE_PASSWORD`, `KAZE_KEY_ALIAS`, `KAZE_KEY_PASSWORD` | Secretos | `mobile/local.properties` |
| `ENV_PRODUCTION_LOCAL` | Secreto | Solo las líneas `NEXT_PUBLIC_*` de tu `.env.production.local` (la `SUPABASE_SERVICE_ROLE_KEY` **nunca** va al build: el servidor la lee de `/opt/orunei-web/shared/.env`) |
| `CF_PURGE_TOKEN` | Secreto (opcional) | Token con permiso de purga de caché de la zona; sin él, el paso se omite |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_ANILIST_CLIENT_ID` | Variables | Las mismas `NEXT_PUBLIC_*` de producción (públicas por diseño; alimentan el `BuildConfig` de la app) |

Rotación: si cambia alguna llave, actualiza su secreto (`gh secret set NOMBRE < archivo`). Los nombres de secretos no pueden usarse en condiciones `if:` de los workflows (GitHub lo rechaza al validar el archivo); las guardas van dentro del script del paso.

## Uso diario

```powershell
# Desplegar la web (compila + despliega + purga Cloudflare)
gh workflow run build-web.yml -f deploy=true

# Solo compilar la web y dejar el artefacto
gh workflow run build-web.yml -f deploy=false

# Publicar una APK nueva (sube antes el versionCode en mobile/app/build.gradle.kts)
gh workflow run build-apk.yml -f notes="Qué cambió en esta versión"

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
- El artefacto de GitHub (7 días) **no** es el respaldo: el release vivo y su historial están en la VPS (`/opt/orunei-web/releases/`), y no se borra ninguno.
