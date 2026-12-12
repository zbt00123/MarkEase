# MarkEase 界面回归测试启动器
#
# 用法：
#   pwsh -File scripts/tests/run-sync-test.ps1              # 完整同步 + Ctrl+B 测试
#   pwsh -File scripts/tests/run-sync-test.ps1 --shots      # 另存多缩放截图
#   pwsh -File scripts/tests/run-sync-test.ps1 --debug      # 打印锚点诊断
#   pwsh -File scripts/tests/run-sync-test.ps1 --bold-test  # Ctrl+B / 预览加粗
#   pwsh -File scripts/tests/run-sync-test.ps1 --shortcuts  # v2.2.2 格式快捷键
#   pwsh -File scripts/tests/run-sync-test.ps1 --preview-blocks   # 预览内标题 / 列表
#   pwsh -File scripts/tests/run-sync-test.ps1 --preview-inline   # 预览内行内代码 / 链接
#   pwsh -File scripts/tests/run-sync-test.ps1 --table-number     # 带前缀表格序号
#   pwsh -File scripts/tests/run-sync-test.ps1 --number-mode-table  # 表格自动/手动跨窗口共享
#   pwsh -File scripts/tests/run-sync-test.ps1 --number-mode-list   # 列表自动/手动跨窗口共享
#
# --shortcuts / --preview-* / --number-mode-* 需要配合文档：
#   $env:MK_DOC = 'scripts/tests/fixtures/shortcuts.md'
#   $env:MK_DOC = 'scripts/tests/fixtures/numbering-modes.md'
# --table-number 使用 scripts/tests/fixtures/table-number.md
#
# 说明：无头 Edge 需要由本脚本拉起（Node 在受限环境下无法创建 Edge 需要的
# 命名管道），脚本结束后会关闭浏览器并清理临时配置。

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$NodeArgs
)

$ErrorActionPreference = 'Stop'

$edge = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $edge) {
    Write-Error '未找到 Microsoft Edge，无法运行界面测试。'
}

$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$profile = Join-Path $env:TEMP ('mk-edge-test-' + [guid]::NewGuid().ToString('N'))
$port = 9400 + (Get-Random -Minimum 0 -Maximum 400)

New-Item -ItemType Directory -Force $profile | Out-Null
$browser = Start-Process -FilePath $edge -PassThru -ArgumentList @(
    '--headless=new',
    "--remote-debugging-port=$port",
    "--user-data-dir=$profile",
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-gpu',
    '--force-device-scale-factor=1',
    '--window-size=1600,1000',
    '--remote-allow-origins=*',
    'about:blank'
)

try {
    Start-Sleep -Seconds 3
    $env:MK_EDGE_PORT = "$port"
    Push-Location $repo
    try {
        node 'scripts/tests/sync-harness.mjs' @NodeArgs
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
} finally {
    try { taskkill /PID $browser.Id /T /F 2>$null | Out-Null } catch { }
    try { Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue } catch { }
}

exit $code
