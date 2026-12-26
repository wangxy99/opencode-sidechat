param([switch]$Source)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -Raw -Encoding UTF8 -LiteralPath "$root\package.json" | ConvertFrom-Json
$base = $package.name
$suffix = if ($Source) { '-source' } else { '' }
$out = Join-Path $root "$base-$($package.version)$suffix.zip"
# Include only reviewed files. Never recurse through the working directory.
$files = @('gui/plugin.toml', 'gui/init.ts', 'gui/core.ts', 'gui/panel.ts', 'gui/thread.ts', 'gui/i18n.ts')
if ($Source) {
    $files += @(
        '.gitignore', 'LICENSE', 'package.json', 'package-lock.json', 'tsconfig.json',
        'README.md', 'README.zh-CN.md', 'CHANGELOG.md', 'AGENTS.md', 'CONTEXT.md', 'CONVENTIONS.md', 'TASKS.md',
        'docs/images/sidechat.png', 'docs/images/merge.png', 'docs/images/history.png',
        'docs/images/sidechat-en.png', 'docs/images/merge-en.png', 'docs/images/history-en.png',
        'scripts/dev.ps1', 'scripts/pack.ps1', 'scripts/plugin.mjs',
        'tests/core.test.mjs', 'tests/plugin.test.mjs', 'tests/server.mjs',
        'tests/integration.mjs', 'tests/desktop.mjs', 'tests/recovery.mjs'
    )
}
$temp = "$out.$([guid]::NewGuid()).tmp"
try {
    $archive = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $name = if ($Source) { $file } else { Split-Path -Leaf $file }
            $path = Join-Path $root $file
            foreach ($item in @((Split-Path -Parent $path), $path)) {
                if ((Get-Item -Force -LiteralPath $item).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                    throw "Refusing to package a link: $file"
                }
            }
            $entry = $archive.CreateEntry("$base/$name")
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $inputFile = [IO.File]::OpenRead($path)
            try {
                $outputStream = $entry.Open()
                try { $inputFile.CopyTo($outputStream) } finally { $outputStream.Dispose() }
            } finally {
                $inputFile.Dispose()
            }
        }
    } finally {
        $archive.Dispose()
    }
    Move-Item -LiteralPath $temp -Destination $out -Force
    Write-Output (Split-Path -Leaf $out)
} finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
}
