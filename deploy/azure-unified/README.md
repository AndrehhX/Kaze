# Azure unificado: KAZE, Console y PanBot

Esta carpeta configura la VM privada de Azure. GitHub Actions compila los artefactos; la VM solo los instala y ejecuta. No se compilan la web ni la APK en la VM.

## Servicios

| Servicio | Puerto local | Estado de migración |
| --- | ---: | --- |
| KAZE Next.js | 3000 | Se activa desde un artefacto standalone de GitHub Actions. |
| Resolver y Redis | 3001 / 6379 | Activos; Caddy entrega `/health` al resolver. |
| Orunei Console | 4179 | Activa en local; sin dominio público: `console.orunei.sbs` sirve Umami (ver fila siguiente). |
| Umami v3.5.1 + PostgreSQL 15 (Docker) | 3030 | Dashboard público en `console.orunei.sbs` vía Caddy (`deploy/umami/compose.yaml`); secretos en `/etc/orunei/umami.env`. |
| PanBot | salida a Discord | Preparado, pero deshabilitado hasta el corte para evitar dos bots conectados a la vez. |
| Caddy | 80 | Proxy local por host; la NSG bloquea entradas. |
| cloudflared | salida al Tunnel | Deshabilitado hasta configurar credencial y rutas de Cloudflare. |

Los puertos web escuchan en loopback. La subnet usa salida dinámica administrada por Azure, sin IP pública adjunta ni NAT Gateway. No se deben enrutar segmentos de video por esta VM: Zilla/HLS sigue pasando por el Worker y MP4 conserva su flujo actual.

## Secretos y estado

- Key Vault mantiene `kaze-env`, `resolver-segment-key`, `console-env`, `panbot-env`, `panbot-state-tgz-base64`, `umami-db-password`, `umami-app-secret` y `umami-two-factor-key`.
- La identidad administrada de la VM obtiene esos valores y escribe archivos locales con permisos restringidos. Nunca guardes sus valores en este repo, artefactos o logs.
- El archivo de acceso inicial de Console se crea fuera del repo para el dueño. No lo copies a GitHub Actions.
- PanBot restaura archivos de estado solo si aún no existen; las sincronizaciones siguientes no pisan el estado más nuevo.

## Preparación y activación

`bootstrap.sh` instala Node 22, Redis, Caddy y cloudflared desde sus repositorios oficiales, crea usuarios separados y limita Redis. `install-services.sh` instala unidades systemd y Caddy. Los releases se extraen en carpetas nuevas; los activadores verifican rutas del tar, cambian el enlace `current` y restauran el enlace anterior si falla el healthcheck. Los releases previos se conservan.

El release de KAZE debe venir de `.next/standalone`, empaquetado en GitHub Actions con `.next/static` y `public`. Se publica primero al contenedor privado `deployments` y luego se activa como root con `/usr/local/sbin/orunei-activate-web-release`.

Console usa `/usr/local/sbin/orunei-activate-console-release`. No necesita compilación: el paquete contiene `server.mjs`, `index.html` y `login.html`.

Los comandos privilegiados deben recibir un nombre de release validado y una ruta a un artefacto privado. No construyas comandos con entradas de navegador sin validar.

## Verificación y límites actuales

```bash
systemctl is-active orunei-web kaze-resolver orunei-console caddy redis-server
curl -fsS http://127.0.0.1:3000/robots.txt
curl -fsS http://127.0.0.1:3001/health
curl -fsS http://127.0.0.1:4179/api/health
curl -fsS http://127.0.0.1:3030/api/heartbeat
```

La entrada por Cloudflare Tunnel, DNS, las integraciones de Cloudflare/GitHub/Discord de la Console y el workflow de despliegue privado todavía requieren configuración y prueba. No ejecutes el corte público ni habilites PanBot hasta completar esas pruebas. No retires ni borres los servicios antiguos como parte de esta preparación.
