# Fetches the Node that goes inside the app (app/node/node.exe, not in git) and refuses any other than this very file.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$url = 'https://nodejs.org/dist/v24.24.0/win-x64/node.exe'
$hash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
$to = Join-Path $PSScriptRoot 'node\node.exe'
$is = { param($f) (Test-Path -LiteralPath $f) -and (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash -eq $hash }
if (& $is $to) { 'Node is here already.'; exit 0 }
New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
$part = "$to.part"
Invoke-WebRequest -Uri $url -OutFile $part -UseBasicParsing
if (-not (& $is $part)) { Remove-Item -LiteralPath $part -Force; throw "What came from $url is not the file that was expected. Nothing was kept." }
Move-Item -LiteralPath $part -Destination $to -Force
'Node is fetched and checked.'
