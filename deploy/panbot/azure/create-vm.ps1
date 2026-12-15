# Crea la VM de PanBot en Azure desde Windows (PowerShell).
# Requiere: Azure CLI (winget install -e --id Microsoft.AzureCLI) y az login hecho.
#
# Uso:
#   .\create-vm.ps1
#   .\create-vm.ps1 -Location chilecentral -Zone 2 -Size Standard_B2ats_v2
#
# Standard_B2ats_v2 (2 vCPU / 1 GiB) entra en las 750 h/mes gratuitas de Azure
# for Students. Ojo: no existe en todas las regiones y la suscripción tiene la
# política "Allowed resource deployment regions", que solo permite:
#   canadacentral, brazilsouth, northcentralus, chilecentral, francecentral
# De esas, las que además ofrecen B2ats_v2 son chilecentral y northcentralus.

param(
  [string]$ResourceGroup = "rg-panbot",
  [string]$Location = "chilecentral",
  [string]$Zone = "2",
  [string]$VmName = "panbot-vm",
  [string]$Size = "Standard_B2ats_v2",
  [string]$AdminUser = "panbot",
  [string]$SshKeyPath = "$HOME\.ssh\panbot_azure.pub",
  [string]$MyIp = ""
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Test-Path $SshKeyPath)) {
  Write-Host "No existe la clave publica: $SshKeyPath" -ForegroundColor Yellow
  Write-Host "Generala con: ssh-keygen -t ed25519 -f `$HOME\.ssh\panbot_azure -C panbot-azure"
  exit 1
}

if (-not $MyIp) {
  $MyIp = (Invoke-RestMethod -Uri "https://api.ipify.org" -TimeoutSec 15).Trim()
}

Write-Host "== Grupo de recursos ==" -ForegroundColor Cyan
az group create --name $ResourceGroup --location $Location --output none

Write-Host "== VM (solo salida; sin reglas de entrada todavia) ==" -ForegroundColor Cyan
az vm create `
  --resource-group $ResourceGroup `
  --name $VmName `
  --location $Location `
  --zone $Zone `
  --image Ubuntu2404 `
  --size $Size `
  --admin-username $AdminUser `
  --ssh-key-values $SshKeyPath `
  --public-ip-sku Standard `
  --os-disk-size-gb 64 `
  --storage-sku Premium_LRS `
  --nsg-rule NONE `
  --custom-data (Join-Path $here "cloud-init.yaml") `
  --output json | Out-File -Encoding utf8 (Join-Path $env:TEMP "panbot-vm.json")

$ip = az vm show -d -g $ResourceGroup -n $VmName --query publicIps -o tsv
$nsgName = az network nsg list -g $ResourceGroup --query "[?contains(name,'$VmName')].name | [0]" -o tsv

Write-Host "== Abriendo SSH solo para $MyIp ==" -ForegroundColor Cyan
az network nsg rule create `
  --resource-group $ResourceGroup `
  --nsg-name $nsgName `
  --name allow-ssh-my-ip `
  --priority 1000 `
  --access Allow `
  --protocol Tcp `
  --direction Inbound `
  --source-address-prefixes "$MyIp/32" `
  --destination-port-ranges 22 `
  --output none

Write-Host ""
Write-Host "Listo." -ForegroundColor Green
Write-Host "  IP:    $ip"
Write-Host "  SSH:   ssh $AdminUser@$ip"
Write-Host "  Bajar: az group delete -n $ResourceGroup --yes   # borra TODO el grupo"
Write-Host ""
Write-Host "Si cambias de red y pierdes SSH: .\allow-my-ip.ps1"
