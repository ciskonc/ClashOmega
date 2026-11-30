$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot
# PS 5.1 的 Get-Content 按系统 ANSI 读 UTF-8 → JSON 解析失败；必须显式 UTF-8 读取
$manifestRaw = [System.IO.File]::ReadAllText((Join-Path $src 'extension/manifest.json'), [System.Text.Encoding]::UTF8)
$ver = ($manifestRaw | ConvertFrom-Json).version
$dist = Join-Path $src 'dist'
$tmp = Join-Path $dist ('pkg-' + $ver)
$dst = Join-Path $dist ('ClashOmega-v' + $ver + '.zip')

if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
if (Test-Path $dst) { Remove-Item $dst -Force }
New-Item -ItemType Directory -Path $tmp -Force | Out-Null

Copy-Item (Join-Path $src 'extension') $tmp -Recurse
Copy-Item (Join-Path $src 'native-host') $tmp -Recurse
Copy-Item (Join-Path $src 'CHANGELOG.md') $tmp
Copy-Item (Join-Path $src 'README.md') $tmp
Copy-Item (Join-Path $src 'README_EN.md') $tmp

# 排除内容（与 AGENTS.md 的打包规则同源）
Remove-Item (Join-Path $tmp 'extension/extension.7z') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $tmp 'native-host/com.clash.omega.json') -Force -ErrorAction SilentlyContinue

Compress-Archive -Path (Join-Path $tmp 'extension'), (Join-Path $tmp 'native-host'), (Join-Path $tmp 'CHANGELOG.md'), (Join-Path $tmp 'README.md'), (Join-Path $tmp 'README_EN.md') -DestinationPath $dst -CompressionLevel Optimal
Remove-Item $tmp -Recurse -Force
Write-Host ('[OK] 打包完成: ' + $dst)
