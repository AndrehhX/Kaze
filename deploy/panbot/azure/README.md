# PanBot en Azure

Kit para mover PanBot de la VPS a una VM pequeña de Azure. PanBot solo necesita
**salida** a internet (Gateway de Discord, Supabase, Gemini, GIPHY); no hay que
abrir ningún puerto de entrada salvo SSH para administrar.

## Requisitos

- Azure CLI: `winget install -e --id Microsoft.AzureCLI` y luego `az login`.
- Clave SSH: `ssh-keygen -t ed25519 -f $HOME\.ssh\panbot_azure -C panbot-azure`.
- Acceso `ssh vps` para copiar el `.env` y los JSONs de estado actuales.

## 1. Crear la VM

```powershell
cd crunchy\deploy\panbot\azure
.\create-vm.ps1
```

Por defecto: **Standard_B2ats_v2** (2 vCPU / 1 GiB), Ubuntu 24.04, disco Premium
de 64 GB, región `chilecentral`, zona 2. Ese tamaño es el que entra en las
**750 h/mes gratuitas** de Azure for Students, y el disco de 64 GB entra en los
2×64 GB gratis.

> **Regiones:** la suscripción tiene la política *Allowed resource deployment
> regions*, que solo deja desplegar en `canadacentral`, `brazilsouth`,
> `northcentralus`, `chilecentral` y `francecentral`. Y de esas, `B2ats_v2` solo
> existe en `chilecentral` y `northcentralus`. Por eso el script usa
> `chilecentral` (la más cercana).

El script abre el puerto 22 **solo para tu IP** y deja el resto cerrado.

Si cambias de red (o usas Cloudflare WARP y te cambia la IP):

```powershell
.\allow-my-ip.ps1
```

La tarifa pública consultada para `Standard_B2ats_v2` en Chile Central ronda
**9,64 $/mes** (730 h, Linux), antes de impuestos o descuentos. Las 750 h de la
oferta cubren una VM encendida todo el mes; confirma el consumo en Cost Analysis.
No cambies automáticamente a `Standard_B1s`: verifica primero el precio y la
disponibilidad en la suscripción, porque también tiene 1 GiB.

## 2. Copiar el código

Desde la raíz del repo, en PowerShell:

```powershell
$ip = az vm show -d -g rg-panbot -n panbot-vm --query publicIps -o tsv
scp -r .\deploy\panbot\* panbot@${ip}:/opt/panbot/
```

El `.env` real vive solo en la VPS. Cópialo sin dejarlo en el disco local:

```powershell
ssh vps "cat /opt/panbot/.env" | ssh panbot@$ip "cat > /opt/panbot/.env && chmod 600 /opt/panbot/.env"
```

## 3. Instalar

```powershell
ssh panbot@$ip
```

Y dentro de la VM:

```bash
cd /opt/panbot
npm ci --omit=dev
node --check panbot-service.mjs
sudo cp azure/panbot.service /etc/systemd/system/panbot.service
sudo systemctl daemon-reload
sudo systemctl enable panbot
```

Todavía **no lo arranques**: primero hay que hacer el corte (un solo token).

## 4. Corte (sin dos instancias a la vez)

Discord no admite dos conexiones del mismo token sin duplicar eventos. Orden:

1. Avisa en el server si quieres.
2. Para el bot viejo: `ssh vps "pm2 stop panbot"`.
3. Copia los JSONs **en ese momento** (cambian mientras corre):

   ```powershell
   ssh vps "cd /opt/panbot && tar czf - --exclude=node_modules --exclude=.env ." | ssh panbot@$ip "tar xzf - -C /opt/panbot"
   ```

4. Arranca en Azure y mira logs:

   ```powershell
   ssh panbot@$ip "sudo systemctl start panbot && sudo journalctl -u panbot -f"
   ```

5. Prueba en Discord: `/nivel`, `/hoy`, un ticket, `/top`, voz y `/resumen`.

Si algo falla, rollback inmediato:

```powershell
ssh panbot@$ip "sudo systemctl stop panbot"
ssh vps "pm2 start panbot"
```

Deja la VPS con PanBot parado unos días antes de borrar nada.

## 5. Backups

```powershell
ssh panbot-azure "sudo install -m 755 /opt/panbot/azure/backup-state.sh /usr/local/bin/panbot-backup"
ssh panbot-azure "sudo mkdir -p /var/backups/panbot && sudo chown panbot:panbot /var/backups/panbot"
ssh panbot-azure "sudo -u panbot crontab -l 2>/dev/null | grep -q panbot-backup || (sudo -u panbot crontab -l 2>/dev/null; echo '0 4 * * * /usr/local/bin/panbot-backup >> /var/backups/panbot-backup.log 2>&1') | sudo -u panbot crontab -"
ssh panbot-azure "sudo -u panbot /usr/local/bin/panbot-backup"   # prueba real
```

Guarda `.tgz` (permisos 600, 14 días) en `/var/backups/panbot`. El cron corre
como `panbot`, así que esa carpeta tiene que ser suya. Si quieres copia fuera de
la VM, súbelos a Blob con `azcopy` o desde tu PC con `scp`.

## Notas

- **`app-version.json`**: Cloudflare reta desde Azure cualquier petición a la
  web (`cf-mitigated: challenge`: web, `resolver/health` y `app-version.json`),
  así que el fallback web no sirve. Por eso el `.env` de la VM define
  `APP_VERSION_FILE=/opt/panbot/app-version.json`, y el script de publicación (`deploy\publish-apk.ps1` o el workflow `Build APK` de GitHub Actions) copia ahí el JSON al publicar (best-effort, vía el alias `panbot-azure`).
  `status.mjs` trata el reto de Cloudflare como "sin datos" y no manda avisos
  falsos de caída.
- **Sin IP pública para el bot**: solo la usas tú para SSH. El bot funciona por
  salida.
- **Node 22**: lo instala `cloud-init.yaml`, junto con `build-essential` y 2 GB
  de swap.
- **Coste aproximado**: si la cuota de 750 h cubre la VM y el disco Premium P6
  de 64 GB entra en la asignación educativa, el cargo principal restante es la
  IP pública estándar (~3,65 $/mes). Azure publica los primeros 100 GB/mes de
  salida a Internet como gratuitos; el exceso depende de la región. Revisa el
  consumo real en Cost Analysis antes de estimar la factura.
- **El MCP de Discord** (`/opt/panbot-mcp`) es aparte; no se mueve con este kit.
