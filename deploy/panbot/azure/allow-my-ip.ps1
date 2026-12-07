# Actualiza la regla de SSH para que solo entre tu IP actual.
# Util si cambias de red (o si usas Cloudflare WARP y la IP cambia).
#
# Uso: .\allow-my-ip.ps1 [-ResourceGroup rg-panbot] [-VmName panbot-vm]

param(
  [string]$ResourceGroup = "rg-panbot",
  [string]$VmName = "panbot-vm"
)

$ErrorActionPreference = "Stop"

$myIp = (Invoke-RestMethod -Uri "https://api.ipify.org" -TimeoutSec 15).Trim()
$nsgName = az network nsg list -g $ResourceGroup --query "[?contains(name,'$VmName')].name | [0]" -o tsv

az network nsg rule update `
  --resource-group $ResourceGroup `
  --nsg-name $nsgName `
  --name allow-ssh-my-ip `
  --source-address-prefixes "$myIp/32" `
  --output none

Write-Host "SSH permitido desde $myIp" -ForegroundColor Green
