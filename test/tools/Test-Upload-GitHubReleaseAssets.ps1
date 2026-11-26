#requires -Version 7.2
<#
.SYNOPSIS
使用临时附件和隔离的 GitHub 响应验证发行流程，不读取真实凭据或访问网络。
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot '../../tools/Upload-GitHubReleaseAssets.ps1'
$testBase = 'B:\APMM-next-work\release-workflow-tests'
$null = New-Item -ItemType Directory -Path $testBase -Force
$tempRoot = Join-Path $testBase ('apmm-github-release-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $tempRoot

try {
    $stage = Join-Path $tempRoot 'previews'
    $null = New-Item -ItemType Directory -Path $stage
    $fixturePath = Join-Path $stage 'preview.zip'
    [IO.File]::WriteAllBytes($fixturePath, [Text.Encoding]::UTF8.GetBytes('local preview fixture'))
    $bytes = [IO.File]::ReadAllBytes($fixturePath)
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
    $notesPath = Join-Path $stage 'RELEASE-NOTES.md'
    [IO.File]::WriteAllText($notesPath, 'Local test notes')
    $notesHash = (Get-FileHash -LiteralPath $notesPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $appStage = Join-Path $tempRoot 'application'
    $null = New-Item -ItemType Directory -Path $appStage
    [IO.File]::WriteAllBytes((Join-Path $appStage 'app.zip'), $bytes)
    $plan = @{
        files = @(
            @{ channel = 'github'; path = 'application/v0.4.11/app.zip'; bytes = $bytes.Length; sha256 = $hash },
            @{ channel = 'github'; path = 'previews/preview-v4/preview.zip'; bytes = $bytes.Length; sha256 = $hash },
            @{ channel = 'github'; path = 'previews/preview-v4/RELEASE-NOTES.md'; bytes = (Get-Item -LiteralPath $notesPath).Length; sha256 = $notesHash }
        )
        github = @{
            application = @{
                repository = 'https://github.com/a190141074/APMM-next'
                tag = 'v0.4.11'
                directory = $appStage
                notesFile = ''
                attachments = @('app.zip')
            }
            previews = @{
                repository = 'https://github.com/a190141074/AstralPartyModManager-Previews'
                tag = 'preview-v4'
                title = 'APMM 原图预览 4'
                directory = $stage
                notesFile = 'RELEASE-NOTES.md'
                attachments = @('preview.zip')
            }
        }
    }
    $planPath = Join-Path $tempRoot 'publication-plan.json'
    $plan | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $planPath -Encoding utf8

    $checked = & $scriptPath -Repository Previews -PlanPath $planPath -Check
    if ($checked.Slug -cne 'a190141074/AstralPartyModManager-Previews' -or
        $checked.Tag -cne 'preview-v4' -or $checked.Assets.Count -ne 1 -or
        $checked.Assets[0].Bytes -ne $bytes.Length -or $checked.Assets[0].Sha256 -cne $hash) {
        throw '有效暂存目录未通过摘要预检。'
    }

    $checkedApp = & $scriptPath -Repository App -PlanPath $planPath
    if ($checkedApp.Slug -cne 'a190141074/APMM-next' -or $checkedApp.Tag -cne 'v0.4.11' -or
        $checkedApp.Assets.Count -ne 1 -or $checkedApp.Assets[0].Name -cne 'app.zip') {
        throw '应用预检未从混合计划中选出自己的仓库与附件。'
    }

    $rejected = $false
    $notesBytes = [IO.File]::ReadAllBytes($notesPath)
    $changedNotes = $notesBytes.Clone()
    $changedNotes[0] = [byte][char]'X'
    [IO.File]::WriteAllBytes($notesPath, $changedNotes)
    try { & $scriptPath -Repository Previews -PlanPath $planPath -Check | Out-Null }
    catch { $rejected = $_.Exception.Message -match '本地发布说明与本轮计划摘要不符' }
    if (-not $rejected) { throw '同大小的发布说明变更未被拒绝。' }
    [IO.File]::WriteAllBytes($notesPath, $notesBytes)

    $rejected = $false
    [IO.File]::WriteAllText($fixturePath, 'changed local preview fixture')
    try { & $scriptPath -Repository Previews -PlanPath $planPath -Check | Out-Null }
    catch { $rejected = $_.Exception.Message -match '本地附件与本轮计划摘要不符' }
    if (-not $rejected) { throw '附件摘要变化未被拒绝。' }

    [IO.File]::WriteAllBytes($fixturePath, $bytes)
    [IO.File]::WriteAllText((Join-Path $stage 'unplanned.bin'), 'unplanned')
    $rejected = $false
    try { & $scriptPath -Repository Previews -PlanPath $planPath -Check | Out-Null }
    catch { $rejected = $_.Exception.Message -match '未列入发布计划' }
    if (-not $rejected) { throw '计划之外的暂存文件未被拒绝。' }

    Remove-Item -LiteralPath (Join-Path $stage 'unplanned.bin') -Force
    $rejected = $false
    $plan.github.previews.repository = 'attacker.example/not-allowed'
    $plan | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $planPath -Encoding utf8
    try { & $scriptPath -Repository Previews -PlanPath $planPath -Check | Out-Null }
    catch { $rejected = $_.Exception.Message -match '仓库或标签与固定目标' }
    if (-not $rejected) { throw '未授权的 Release 仓库没有被拒绝。' }

    $plan.github.previews.repository = 'https://github.com/a190141074/AstralPartyModManager-Previews'
    $plan | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $planPath -Encoding utf8
    # 只替换隔离副本中的网络和凭据入口，真实发行脚本无需为测试打开接口。
    $offlineScript = Join-Path $tempRoot 'Upload-GitHubReleaseAssets.ps1'
    Copy-Item -LiteralPath $scriptPath -Destination $offlineScript
    $fixtureState = @{ Release = $null; Uploads = 0; PublicReads = 0; Downloads = 0 }
    $fixtureApi = @'
function Get-GitHubCredential { return @{ Token = 'local-fixture'; Source = 'Fixture' } }

function Invoke-GitHubRequest {
    param([string]$Method, [string]$Path, [string]$Token, [switch]$AllowNotFound, [hashtable]$Payload, [string]$UploadFile)
    $slug = 'a190141074/AstralPartyModManager-Previews'
    $repo = "repos/$slug"
    $base = "$repo/releases"
    $commit = '0123456789abcdef0123456789abcdef01234567'
    if ($Token -cne 'local-fixture') { throw '需要本地测试凭据。' }
    switch -CaseSensitive ("$Method $Path") {
        'GET user' { $data = @{ login = 'a190141074' } }
        "GET $repo" { $data = @{ full_name = $slug; permissions = @{ push = $true } } }
        "GET $repo/git/ref/tags/preview-v4" {
            $data = @{ ref = 'refs/tags/preview-v4'; object = @{ sha = $commit; type = 'commit' } }
        }
        "GET ${base}?per_page=100&page=1" {
            $data = @()
            if ($fixtureState.Release) { $data = @($fixtureState.Release) }
        }
        "POST $base" {
            if ($fixtureState.Release -or $Payload.draft -ne $true -or $Payload.tag_name -cne 'preview-v4' -or
                $Payload.target_commitish -cne $commit -or $Payload.name -cne 'APMM 原图预览 4' -or
                $Payload.body -cne 'Local test notes') { throw '创建请求与审查的标签、标题或正文不符。' }
            $fixtureState.Release = @{
                id = 42; tag_name = 'preview-v4'; draft = $true; name = $Payload.name; body = $Payload.body; assets = @()
            }
            $data = $fixtureState.Release
        }
        "POST $base/42/assets?name=preview.zip" {
            if (-not $fixtureState.Release.draft -or $fixtureState.Release.assets.Count -ne 0 -or
                [IO.File]::ReadAllText($UploadFile) -cne 'local preview fixture') {
                throw '不应向公开发行上传、重复上传，或发送错误的附件内容。'
            }
            $fixtureState.Uploads++
            $fixtureState.Release.assets = @(@{ name = 'preview.zip'; state = 'uploaded'; digest = "sha256:$hash"; size = $bytes.Length })
            $data = $fixtureState.Release.assets[0]
        }
        "GET $base/42" {
            if (-not $fixtureState.Release.draft) { $fixtureState.PublicReads++ }
            $data = $fixtureState.Release
        }
        "PATCH $base/42" {
            if ($Payload.draft -ne $false -or $fixtureState.Release.assets.Count -ne 1) {
                throw '只有附件完整的草稿可以公开。'
            }
            $fixtureState.Release.draft = $false
            $data = $fixtureState.Release
        }
        default { throw "未预期的发行请求：$Method $Path" }
    }
    return @{ Status = 200; Data = $data; HasNext = $false }
}

function Assert-GitHubPublicDownload {
    param([string]$Slug, [string]$Tag, $Asset)
    if (-not $fixtureState.Release -or $fixtureState.Release.draft -or
        $Slug -cne 'a190141074/AstralPartyModManager-Previews' -or $Tag -cne 'preview-v4' -or
        $Asset.Name -cne 'preview.zip' -or $Asset.Bytes -ne $bytes.Length -or $Asset.Sha256 -cne $hash) {
        throw '下载回读未使用已审查的目标与摘要。'
    }
    $fixtureState.Downloads++
}
'@
    [IO.File]::WriteAllText((Join-Path $tempRoot 'GitHub-ReleaseApi.ps1'), $fixtureApi)

    $state = & $offlineScript -Repository Previews -PlanPath $planPath -Action Status
    if ($state.State -cne 'Absent') { throw '远端不存在时未返回 Absent。' }
    $draft = & $offlineScript -Repository Previews -PlanPath $planPath -Action Draft
    if ($draft.State -cne 'AllAssetsVerified' -or -not $fixtureState.Release.draft -or $fixtureState.Uploads -ne 1) {
        throw '创建草稿并上传附件后未保持草稿状态。'
    }
    $retry = & $offlineScript -Repository Previews -PlanPath $planPath -Execute
    if ($retry.State -cne 'AllAssetsVerified' -or $fixtureState.Uploads -ne 1) { throw '重试不应重传已审核附件。' }

    $uploaded = $fixtureState.Release.assets
    $fixtureState.Release.assets = @()
    $rejected = $false
    try { & $offlineScript -Repository Previews -PlanPath $planPath -Action Publish | Out-Null }
    catch { $rejected = $_.Exception.Message -match '草稿仍缺附件' }
    if (-not $rejected -or -not $fixtureState.Release.draft) { throw '缺失附件的草稿必须保持未公开。' }
    $fixtureState.Release.assets = $uploaded

    $fixtureState.Release.assets[0].digest = 'sha256:' + ('0' * 64)
    $rejected = $false
    try { & $offlineScript -Repository Previews -PlanPath $planPath -Action Publish | Out-Null }
    catch { $rejected = $_.Exception.Message -match '远端附件未完成或与本地大小和 SHA-256 不同' }
    if (-not $rejected -or -not $fixtureState.Release.draft) { throw '同名远端附件摘要不符时不得公开。' }
    $fixtureState.Release.assets[0].digest = "sha256:$hash"

    $published = & $offlineScript -Repository Previews -PlanPath $planPath -Action Publish
    if ($published.State -cne 'PublicVerified' -or $fixtureState.Release.draft -or
        $fixtureState.PublicReads -ne 1 -or $fixtureState.Downloads -ne 1) {
        throw '公开后必须回读发行，然后匿名校验下载文件。'
    }
    $verified = & $offlineScript -Repository Previews -PlanPath $planPath -Action Verify
    if ($verified.State -cne 'PublicVerified' -or $fixtureState.PublicReads -ne 1 -or $fixtureState.Downloads -ne 2) {
        throw '独立公网核验应只重试实际下载。'
    }

    [pscustomobject]@{
        Result = 'Passed'
        Cases = @('Mixed targets isolated', 'Altered notes and assets rejected', 'Unplanned files and targets rejected',
            'Draft created and verified', 'Identical asset not re-uploaded', 'Incomplete or mismatched asset blocks publication',
            'Published assets rechecked anonymously without REST quota')
        Network = 'Not used'
        Credentials = 'Not read'
    }
} finally {
    if (Test-Path -LiteralPath $tempRoot -PathType Container) {
        $resolvedRoot = (Resolve-Path -LiteralPath $tempRoot).ProviderPath
        if ([IO.Path]::GetDirectoryName($resolvedRoot) -ieq $testBase.TrimEnd([IO.Path]::DirectorySeparatorChar) -and
            [IO.Path]::GetFileName($resolvedRoot) -match '\Aapmm-github-release-test-[0-9a-f]{32}\z') {
            Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
        }
    }
}
