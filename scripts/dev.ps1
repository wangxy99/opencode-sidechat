$ErrorActionPreference = 'Stop'
$exe = (Get-Process opencode-desktop -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)
if (!$exe) { $exe = "$env:LOCALAPPDATA\Programs\@opencode-aidesktop\opencode-desktop.exe" }
if (!(Test-Path -LiteralPath $exe)) { $exe = (Get-Command opencode-desktop.exe).Source }
$plugin = (Resolve-Path "$PSScriptRoot\..\gui").Path
Start-Process -FilePath $exe -ArgumentList @('--plugin-dir', "`"$plugin`"", '--plugin-hot')
