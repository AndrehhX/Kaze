# Orunei Console

Consola privada para administrar KAZE y Orunei. Esta primera versión incorpora acceso con sesión segura, lectura de GitHub Actions y una barrera que impide desplegar mientras los workflows sigan apuntando a la VPS antigua.

## Estado actual

- El login usa scrypt, cookie `HttpOnly`, `SameSite=Strict`, control de origen y token CSRF.
- Las ejecuciones de GitHub Actions se muestran cuando se configura un token de solo lectura.
- Las cifras de analítica, costos, logs, dominios y telemetría del diseño son datos de muestra. No deben interpretarse como mediciones reales.
- Los botones de despliegue permanecen desactivados y el servidor rechaza el despacho mientras `ORUNEI_DEPLOYMENT_TARGET` no sea `azure-private`.
- Cloudflare, Umami y Azure todavía no están conectados a la consola.

## Requisitos

- Node.js 22 o superior.
- Para GitHub, un token guardado como secreto de servidor con acceso mínimo a leer ejecuciones y disparar workflows. No se incluye en el repositorio ni en el navegador.

## Configuración

Configura estas variables en el gestor de secretos del host. En producción, el proceso debe escuchar solo en `127.0.0.1` y recibir tráfico mediante Cloudflare Tunnel.

| Variable | Requerida | Uso |
| --- | --- | --- |
| `NODE_ENV` | Sí | Usa `production` en la VM. |
| `ORUNEI_SESSION_SECRET` | Sí | Secreto aleatorio de al menos 32 bytes. |
| `ORUNEI_ADMIN_USERNAME` | Sí | Usuario único de administración. |
| `ORUNEI_ADMIN_PASSWORD_HASH` | Sí | Hash `scrypt` generado con `hashAdminPassword()` desde `server.mjs`. |
| `ORUNEI_CONSOLE_ORIGIN` | Sí | Origen HTTPS exacto de la consola, sin ruta. |
| `ORUNEI_GITHUB_TOKEN` | No | Token de GitHub guardado únicamente en el host. |
| `ORUNEI_GITHUB_REPOSITORY` | No | Por defecto `AndrehhX/Kaze`. |
| `CLOUDFLARE_API_TOKEN` | No | Token de servidor con lectura de Analytics para la zona. |
| `CLOUDFLARE_ZONE_ID` | No | ID de zona de `orunei.sbs`; nunca se muestra al cliente. |
| `CLOUDFLARE_ACCOUNT_ID` | No | ID de cuenta necesario para consultar invocaciones de Workers. |
| `CLOUDFLARE_WORKER_NAME` | No | Nombre del Worker; por defecto `orunei-stream`. |
| `ORUNEI_DATA_DIR` | No | Carpeta del registro de auditoría; por defecto `.local-data`. |
| `ORUNEI_DEPLOYMENT_TARGET` | No | No habilitar hasta completar y probar la migración. Valor reservado: `azure-private`. |

No pongas los valores reales en este archivo, en otros archivos versionados ni en comandos que queden guardados en el historial.

## Ejecutar localmente

El servidor solo escucha en `127.0.0.1`:

```powershell
npm start
```

Antes, define las variables de desarrollo en la sesión de PowerShell. No uses claves de producción para probar en local.

## Comprobaciones

```powershell
npm test
node --check server.mjs
```

El despliegue desde la consola sigue bloqueado hasta migrar los workflows de web y APK al destino privado nuevo, verificar la publicación y confirmar que ya no referencian la VPS anterior.
