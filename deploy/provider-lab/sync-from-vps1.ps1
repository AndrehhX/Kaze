# Sincroniza los hallazgos (HTML, capturas y SQLite) desde la VPS 1 directo a tu Escritorio.
param(
    [string]$Server = "vps1"
)
$ErrorActionPreference = "Stop"
$desktop = [Environment]::GetFolderPath("Desktop")
$dest = Join-Path $desktop "KAZE-Provider-Lab"
$repoSnap = Join-Path $PSScriptRoot "snapshots"
New-Item -ItemType Directory -Force -Path $dest, $repoSnap | Out-Null

$tmp = Join-Path $env:TEMP "provider-lab-sync.tgz"
try {
    ssh -o BatchMode=yes -o ConnectTimeout=10 $Server "tar -czf /tmp/provider-lab-sync.tgz -C /opt/provider-lab data reports captures"
    scp -q "${Server}:/tmp/provider-lab-sync.tgz" $tmp
    ssh -o BatchMode=yes $Server "rm -f /tmp/provider-lab-sync.tgz"
    tar -xzf $tmp -C $repoSnap
    Copy-Item -Path (Join-Path $repoSnap "reports\index.html") -Destination (Join-Path $dest "KAZE-Lab-Reporte.html") -Force -ErrorAction SilentlyContinue
    Copy-Item -Path (Join-Path $repoSnap "reports\ranking.md") -Destination (Join-Path $dest "ranking.md") -Force -ErrorAction SilentlyContinue
    Copy-Item -Path (Join-Path $repoSnap "captures") -Destination $dest -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Sincronizado en Escritorio: $dest\KAZE-Lab-Reporte.html" -ForegroundColor Green
} finally {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
