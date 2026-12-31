# 只复用本机正式版程序文件，不运行安装器，不迁移账号、Cookies 或用户目录。
[CmdletBinding()]
param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw '需要 Windows 和 PowerShell 7。' }
$project = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$version = '0.6.6.32'
$source = Join-Path $env:ProgramFiles 'Citro Labs/ego lite/Application'
$vendor = Join-Path $project '.tools/ego'
$target = Join-Path $vendor 'Application'

function Assert-Ordinary([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "不接受链接或重解析点：$Path" }
}
function Assert-GuideFile([string]$Path, [string]$Sha256) {
    Assert-Ordinary $Path
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or !$item.Length -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256) {
        throw "官方 Skill 文件缺失、为空或与已确认版本不符：$Path"
    }
}
function Assert-Ego([string]$Base) {
    Assert-Ordinary $Base
    $dir = Join-Path $Base $version
    Assert-Ordinary $dir
    if (Get-ChildItem -LiteralPath $dir -Force -Recurse -Attributes ReparsePoint | Select-Object -First 1) {
        throw '版本目录包含链接，停止复制或调用。'
    }
    foreach ($name in @('ego.exe', "$version/ego-browser.exe", "$version/ego-browser-mcp.exe", "$version/chrome.dll")) {
        $file = Join-Path $Base $name
        Assert-Ordinary $file
        $signature = Get-AuthenticodeSignature -LiteralPath $file
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike 'CN=CITRO LABS PTE. LIMITED,*') {
            throw "官方签名核验失败：$file"
        }
    }
    if ((Get-Item -LiteralPath "$Base/ego.exe").VersionInfo.ProductVersion -ne $version) {
        throw "仅支持已核对的 ego lite $version，不混装不同版本。"
    }
    Assert-GuideFile "$dir/ego-skills/ego-browser/SKILL.md" 'c3e25d920beab22c8b80fdede163d6fd1a8ee513ec136240da3cf6d798dfa08d'
    Assert-GuideFile "$dir/ego-skills/ego-browser/references/mcp.md" '8003f0508f553de2618201514587621ced9ca1fbdbc48962dd7416097ccf2cbf'
}
foreach ($dir in @((Join-Path $project '.tools'), $vendor)) {
    if (-not $CheckOnly -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    Assert-Ordinary $dir
}
if (-not (Test-Path -LiteralPath $target)) {
    if ($CheckOnly) { throw '缺少项目内 ego lite。' }
    Assert-Ego $source
    $stage = Join-Path $vendor ('stage-' + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $stage | Out-Null
    try {
        Copy-Item -LiteralPath "$source/ego.exe" -Destination $stage
        $dest = New-Item -ItemType Directory -Path "$stage/$version"
        Get-ChildItem -LiteralPath "$source/$version" -Force | Where-Object Name -ne 'Installer' | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $dest.FullName -Recurse
        }
        Assert-Ego $stage
        [IO.Directory]::Move($stage, $target)
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
} else {
    Assert-Ego $target
}
$cli = Join-Path $target "$version/ego-browser.exe"
$encoding = [Console]::OutputEncoding
try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $guide = & $cli skill
} finally { [Console]::OutputEncoding = $encoding }
if ($LASTEXITCODE -ne 0 -or $guide[0] -cne '[ego-browser:skill] ego-browser usage guide v2.3.1 (windows)' -or $guide[-1] -cne '[ego-browser:skill] end of guide v2.3.1') { throw '未取得完整的官方 Skill。' }
# 统一行分隔符后核对整份指南，不能只相信版本首尾行。
$bytes = [Text.Encoding]::UTF8.GetBytes(($guide -join [char]10).TrimEnd())
$sha = [Security.Cryptography.SHA256]::Create()
try { $hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '') }
finally { $sha.Dispose() }
if ($hash -ne 'A8C36E65DD5C90CFF369B11411C1EB447837F5A90275E3581EF54C32F2BE5A55') {
    throw '官方 CLI 指南与已确认版本不符，请重新审阅。'
}
Write-Output "已核对 ego lite $version 程序签名与 Skill。仅文件自检，不代表浏览器、MCP 或平台已连接。"
Write-Output '交互式 Pi 已加载 /ego-check 时可执行该命令检查路径与候选工具；否则见 docs/workbench.md 的离线步骤。'
Write-Output $cli
