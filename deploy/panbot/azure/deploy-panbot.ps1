# Copia el codigo de PanBot a la VM de Azure e instala el servicio systemd.
# NO arranca el bot: el arranque va aparte, en el corte (un solo token).
#
# Uso:
#   .\deploy-panbot.ps1                       # usa el alias panbot-azure de ~/.ssh/config
#   .\deploy-panbot.ps1 -Ip 20.1.2.3
#   .\deploy-panbot.ps1 -WithState            # copia tambien los JSON de estado desde la VPS
#
# Requiere: ssh, scp y tar (Windows 10+ los trae), clave $HOME\.ssh\panbot_azure.
#
# Ojo: no se usan tuberias de PowerShell (tar | ssh): convierten el contenido a
# texto, corrompen el .tgz y meten CRLF en el .env. Siempre por archivo + scp.

param(
  [string]$Ip = "panbot-azure",
  [string]$VmUser = "panbot",
  [string]$KeyPath = "$HOME\.ssh\panbot_azure",
  [switch]$WithState
)

$ErrorActionPreference = "Stop"
$src = Split-Path -Parent $PSScriptRoot   # deploy\panbot
$sshHost = "$VmUser@$Ip"
$sshOpts = @("-i", $KeyPath, "-o", "StrictHostKeyChecking=accept-new")

function Remove-ArchivoSeguro([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  $len = (Get-Item $Path).Length
  if ($len -gt 0) { [System.IO.File]::WriteAllBytes($Path, (New-Object byte[] $len)) }
  Remove-Item $Path -Force
}

function Assert-Ultimo([string]$Paso) {
  if ($LASTEXITCODE -ne 0) { throw "Fallo en: $Paso (codigo $LASTEXITCODE)" }
}

Write-Host "== Copiando codigo a /opt/panbot ==" -ForegroundColor Cyan
$tgz = Join-Path $env:TEMP "panbot-code.tgz"
if (Test-Path $tgz) { Remove-Item $tgz -Force }
Push-Location $src
try {
  tar -czf $tgz --exclude=node_modules --exclude=.env --exclude="*.bak-*" .
}
finally { Pop-Location }
Assert-Ultimo "empaquetar el codigo"
scp @sshOpts $tgz "${sshHost}:/tmp/panbot-code.tgz"
Assert-Ultimo "subir el paquete de codigo"
ssh @sshOpts $sshHost "tar xzf /tmp/panbot-code.tgz -C /opt/panbot && rm -f /tmp/panbot-code.tgz"
Assert-Ultimo "desempaquetar el codigo"
Remove-Item $tgz -Force

Write-Host "== Copiando .env desde la VPS (no queda copia en el disco local) ==" -ForegroundColor Cyan
$envTmp = Join-Path $env:TEMP "panbot.env"
scp vps:/opt/panbot/.env $envTmp
Assert-Ultimo "traer el .env de la VPS"
scp @sshOpts $envTmp "${sshHost}:/opt/panbot/.env"
Assert-Ultimo "subir el .env a la VM"
ssh @sshOpts $sshHost "chmod 600 /opt/panbot/.env; grep -q '^APP_VERSION_FILE=' /opt/panbot/.env || printf '\nAPP_VERSION_FILE=/opt/panbot/app-version.json\n' >> /opt/panbot/.env"
Assert-Ultimo "ajustar permisos del .env"
Remove-ArchivoSeguro $envTmp

if ($WithState) {
  Write-Host "== Copiando JSON de estado desde la VPS ==" -ForegroundColor Cyan
  Write-Host "   (hazlo con PanBot parado en la VPS para no perder mensajes)" -ForegroundColor Yellow
  $stateTmp = Join-Path $env:TEMP "panbot-state.tgz"
  $remoteTar = @'
set -e
cd /opt/panbot
rm -f /tmp/panbot-state.tgz
ARCHIVOS=$(ls *.json | grep -v -E '^(package\.json|package-lock\.json)$' | tr '\n' ' ')
tar czf /tmp/panbot-state.tgz $ARCHIVOS
'@
  $remoteTar | ssh vps "tr -d '\r' | bash -s"
  Assert-Ultimo "empaquetar el estado en la VPS"
  scp vps:/tmp/panbot-state.tgz $stateTmp
  Assert-Ultimo "traer el estado de la VPS"
  scp @sshOpts $stateTmp "${sshHost}:/tmp/panbot-state.tgz"
  Assert-Ultimo "subir el estado a la VM"
  ssh @sshOpts $sshHost "tar xzf /tmp/panbot-state.tgz -C /opt/panbot && rm -f /tmp/panbot-state.tgz"
  Assert-Ultimo "desempaquetar el estado"
  ssh vps "rm -f /tmp/panbot-state.tgz"
  Remove-Item $stateTmp -Force
}

Write-Host "== Instalando dependencias y servicio ==" -ForegroundColor Cyan
$remote = @'
set -e
cd /opt/panbot
npm ci --omit=dev
node --check panbot-service.mjs
sudo cp azure/panbot.service /etc/systemd/system/panbot.service
sudo systemctl daemon-reload
sudo systemctl enable panbot
echo "OK: servicio instalado y habilitado (sin arrancar)"
'@
$remote | ssh @sshOpts $sshHost "tr -d '\r' | bash -s"
Assert-Ultimo "instalar dependencias y servicio"

$hostArg = ($sshOpts -join ' ') + " " + $sshHost
Write-Host ""
Write-Host "Siguiente paso: arrancar o cortar." -ForegroundColor Green
Write-Host "  Si PanBot ya vive en Azure:  ssh $hostArg 'sudo systemctl restart panbot && sudo journalctl -u panbot -n 30 --no-pager'"
Write-Host "  Si es el corte (un solo token):"
Write-Host "    1) ssh vps `"pm2 stop panbot`""
Write-Host "    2) .\deploy-panbot.ps1 -WithState    # sincroniza el estado final"
Write-Host "    3) ssh $hostArg `"sudo systemctl start panbot && sudo journalctl -u panbot -f`""
exit 0
