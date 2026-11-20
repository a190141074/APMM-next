#requires -Version 7.2
<#
.SYNOPSIS
按本轮计划准备、续传、公开和核验 GitHub Release。
.DESCRIPTION
默认只在本机核对计划与附件摘要。Draft 创建草稿或续传，Publish 公开已核验的草稿。
Verify 下载公开附件复核。-Execute 保留为向现有草稿续传的入口。
#>
[CmdletBinding(DefaultParameterSetName = 'Release')]
param(
    [Parameter(Mandatory)]
    [ValidateSet('App', 'Previews')]
    [string]$Repository,

    [Parameter(Mandatory, ParameterSetName = 'Release')]
    [string]$PlanPath,

    [Parameter(ParameterSetName = 'Release')]
    [ValidateSet('Check', 'Status', 'Draft', 'Publish', 'Verify')]
    [string]$Action = 'Check',
    [Parameter(ParameterSetName = 'Release')]
    [ValidatePattern('\A[0-9a-fA-F]{40}\z')]
    [string]$ExpectedCommit,
    [Parameter(ParameterSetName = 'Release')]
    [switch]$Check,
    [Parameter(ParameterSetName = 'Release')]
    [switch]$Execute,
    [Parameter(Mandatory, ParameterSetName = 'Auth')]
    [switch]$ProbeAuth
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:RepositoryTargets = @{
    App = @{ Key = 'application'; Slug = 'a190141074/APMM-next'; TagPattern = '\Av[0-9]+\.[0-9]+\.[0-9]+\z' }
    Previews = @{ Key = 'previews'; Slug = 'a190141074/AstralPartyModManager-Previews'; TagPattern = '\Apreview-v[0-9]+\z' }
}
. (Join-Path $PSScriptRoot 'GitHub-ReleaseApi.ps1')

function Get-LocalReleasePlan {
    if (-not [IO.Path]::IsPathFullyQualified($PlanPath) -or -not (Test-Path -LiteralPath $PlanPath -PathType Leaf)) {
        throw 'PlanPath 必须是存在的绝对 publication-plan.json 路径。'
    }

    try {
        $plan = Get-Content -LiteralPath $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable
    } catch {
        throw '无法解析 publication-plan.json。请重新生成并检查本轮发布计划。'
    }

    $target = $script:RepositoryTargets[$Repository]
    if (-not $plan.github -or -not $plan.github[$target.Key]) {
        throw "发布计划中没有 $Repository 附件计划。"
    }
    $release = $plan.github[$target.Key]
    # 发行准备工具写入完整 URL，请求始终使用上面固定的仓库标识。
    $repositoryUrl = 'https://github.com/' + $target.Slug
    if ($release.repository -cnotin @($target.Slug, $repositoryUrl) -or $release.tag -cnotmatch $target.TagPattern) {
        throw '发布计划仓库或标签与固定目标不符。'
    }
    if (-not [IO.Path]::IsPathFullyQualified([string]$release.directory) -or
        -not (Test-Path -LiteralPath $release.directory -PathType Container)) {
        throw '发布计划中的暂存目录必须是存在的绝对路径。'
    }
    if (-not $release.attachments -or $release.attachments.Count -eq 0) {
        throw '发布计划没有附件。'
    }
    if (-not $plan.files) { throw '发布计划缺少附件摘要清单。' }

    $stage = [IO.Path]::TrimEndingDirectorySeparator((Get-Item -LiteralPath $release.directory).FullName)
    $expectedNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($name in $release.attachments) {
        if ($name -isnot [string] -or $name -notmatch '\A[A-Za-z0-9][A-Za-z0-9._-]*\z' -or
            -not $expectedNames.Add($name)) {
            throw '附件清单含无效或重复文件名。'
        }
    }

    $notesFile = [string]$release['notesFile']
    if ($notesFile -and ($notesFile -notmatch '\A[A-Za-z0-9][A-Za-z0-9._-]*\z' -or $expectedNames.Contains($notesFile))) {
        throw '发布说明文件名无效或被重复列为附件。'
    }

    $stageChildren = @(Get-ChildItem -LiteralPath $stage -Force)
    if (@($stageChildren | Where-Object { $_.PSIsContainer }).Count -gt 0) {
        throw 'GitHub Release 暂存目录必须是扁平文件集合。'
    }
    $actualFiles = @($stageChildren | Where-Object { -not $_.PSIsContainer })
    $actualNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($file in $actualFiles) {
        if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw '暂存目录不能包含符号链接或重解析点。'
        }
        $null = $actualNames.Add($file.Name)
        if (-not $expectedNames.Contains($file.Name) -and $file.Name -cne $notesFile) {
            throw "暂存目录含未列入发布计划的文件：$($file.Name)"
        }
    }
    if ($notesFile -and -not $actualNames.Contains($notesFile)) {
        throw '发布计划指定的 RELEASE-NOTES.md 不在暂存目录中。'
    }

    $releasePrefix = '{0}/{1}/' -f $target.Key, $release.tag
    $plannedFiles = @{}
    foreach ($entry in $plan.files) {
        $relativePath = [string]$entry.path
        # 一份计划可以同时准备应用和预览；这里只校验指定仓库和标签的文件。
        if ($entry.channel -ceq 'github' -and $relativePath.StartsWith($releasePrefix, [StringComparison]::Ordinal)) {
            if ($plannedFiles.ContainsKey($relativePath)) { throw '发布计划包含重复附件路径。' }
            $plannedFiles[$relativePath] = $entry
        }
    }
    $assets = foreach ($name in $release.attachments) {
        $path = Join-Path $stage $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "计划附件不存在：$name"
        }
        $file = Get-Item -LiteralPath $path -Force
        if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Length -le 0 -or $file.Length -gt [int]::MaxValue) {
            throw "计划附件必须是非空的普通文件：$name"
        }
        $hash = Get-FileHash -LiteralPath $path -Algorithm SHA256
        $digest = $hash.Hash.ToLowerInvariant()
        $relativePath = $releasePrefix + $name
        if (-not $plannedFiles.ContainsKey($relativePath)) { throw "附件不在本轮摘要清单中：$name" }
        $record = $plannedFiles[$relativePath]
        if ([long]$record.bytes -ne $file.Length -or ([string]$record.sha256).ToLowerInvariant() -cne $digest) {
            throw "本地附件与本轮计划摘要不符：$name"
        }
        [pscustomobject]@{ Name = $name; Path = $file.FullName; Bytes = [long]$file.Length; Sha256 = $digest }
    }
    if ($plannedFiles.Count -ne $release.attachments.Count + [int][bool]$notesFile) {
        throw '发布计划的 GitHub 文件清单与目标 Release 附件数量不一致。'
    }

    $notes = ''
    if ($notesFile) {
        $notesPath = Join-Path $stage $notesFile
        $content = [IO.File]::ReadAllBytes($notesPath)
        $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($content)).ToLowerInvariant()
        $record = $plannedFiles[$releasePrefix + $notesFile]
        if (-not $record -or $record.bytes -ne $content.Length -or $record.sha256 -ine $digest) {
            throw '本地发布说明与本轮计划摘要不符。'
        }
        try { $notes = [Text.UTF8Encoding]::new($false, $true).GetString($content).TrimStart([char]0xfeff) }
        catch { throw '发布说明不是有效的 UTF-8。' }
    }

    [pscustomobject]@{
        Repository = $Repository
        Slug = $target.Slug
        Tag = [string]$release.tag
        Directory = $stage
        Title = [string]$release['title']
        Notes = $notes
        Assets = @($assets)
    }
}

function Assert-GitHubAccess {
    param([string]$Token, [string]$Slug)
    $account = (Invoke-GitHubRequest -Method GET -Path 'user' -Token $Token).Data
    $repo = (Invoke-GitHubRequest -Method GET -Path "repos/$Slug" -Token $Token).Data
    if ($account.login -ine 'a190141074' -or $repo.full_name -ine $Slug -or $repo.permissions.push -ne $true) {
        throw "当前 GitHub 登录不是指定账号，或没有 $Slug 的推送权限。"
    }
    return $account.login
}

# 应用标签必须是已推送的注释标签，且指向已审查的发行提交。
function Get-GitHubTagCommit {
    param($Plan, [string]$Token, [string]$Commit)
    $base = "repos/$($Plan.Slug)/git"
    $result = Invoke-GitHubRequest -Method GET -Path "$base/ref/tags/$($Plan.Tag)" -Token $Token -AllowNotFound
    if ($result.Status -eq 404) { throw "GitHub 尚无标签 $($Plan.Tag)，请先同步并核对标签。" }
    $reference = $result.Data
    if ($reference.ref -cne "refs/tags/$($Plan.Tag)" -or $reference.object.sha -cnotmatch '\A[0-9a-f]{40}\z') {
        throw 'GitHub 返回的 Git 标签与计划不符。'
    }
    $object = $reference.object
    if ($object.type -ceq 'tag') {
        $tag = (Invoke-GitHubRequest -Method GET -Path "$base/tags/$($object.sha)" -Token $Token).Data
        if ($tag.tag -cne $Plan.Tag) { throw 'GitHub 注释标签的名称与计划不符。' }
        $object = $tag.object
    } elseif ($Plan.Repository -eq 'App') {
        throw 'GitHub 应用发行需要已核对的注释标签。'
    }
    if ($object.type -cne 'commit' -or $object.sha -cnotmatch '\A[0-9a-f]{40}\z' -or ($Commit -and $object.sha -ine $Commit)) {
        throw 'GitHub 标签未指向预期的发行提交。'
    }
    return $object.sha
}

function Find-GitHubRelease {
    param($Plan, [string]$Token)
    $matched = $null
    $page = 1
    do {
        # 按标签读取的 API 返回公开发行，登录后的列表也会列出草稿。
        $result = Invoke-GitHubRequest -Method GET -Path "repos/$($Plan.Slug)/releases?per_page=100&page=$page" -Token $Token
        if ($result.Data -isnot [array]) { throw 'GitHub 返回的发行列表格式不符。' }
        foreach ($item in $result.Data) {
            if ($item.tag_name -cne $Plan.Tag) { continue }
            if ($matched) { throw 'GitHub 存在多个同名标签的发行，请先核对远端。' }
            $matched = $item
        }
        $page++
    } while ($result.HasNext)
    return $matched
}

function Assert-ReleaseMatchesPlan {
    param($Release, $Plan, [long]$Id)
    if ($Release.tag_name -cne $Plan.Tag -or $Release.id -le 0 -or ($Id -and $Release.id -ne $Id)) {
        throw 'GitHub 返回的发行 ID 或标签与计划不符。'
    }
    if ($Plan.Title -and $Release.name -cne $Plan.Title) { throw 'GitHub 发行标题与发布计划不同。' }
    # 网页复制说明时可能改变 CRLF 或末尾换行，正文仍需与已审查文件一致。
    $newline = [string][char]10
    $remoteNotes = (([string]$Release.body) -replace '\r\n', $newline).TrimEnd([char]10)
    $plannedNotes = ($Plan.Notes -replace '\r\n', $newline).TrimEnd([char]10)
    if ($Plan.Notes -and $remoteNotes -cne $plannedNotes) { throw 'GitHub 发行说明与发布计划不同。' }
}

function Get-PendingAssets {
    param($Release, $Plan)
    $remote = @{}
    foreach ($asset in $Release.assets) {
        if ($remote.ContainsKey([string]$asset.name) -or $asset.name -cnotin $Plan.Assets.Name) {
            throw "远端含重复或计划之外的附件：$($asset.name)"
        }
        $remote[[string]$asset.name] = $asset
    }
    foreach ($asset in $Plan.Assets) {
        if (-not $remote.ContainsKey($asset.Name)) { $asset; continue }
        $record = $remote[$asset.Name]
        if ($record.state -cne 'uploaded' -or $record.digest -inotmatch ('\Asha256:' + $asset.Sha256 + '\z') -or
            ($record.size -isnot [long] -and $record.size -isnot [int]) -or $record.size -ne $asset.Bytes) {
            throw "远端附件未完成或与本地大小和 SHA-256 不同：$($asset.Name)"
        }
    }
}

function Send-GitHubAsset {
    param($Asset, [string]$Endpoint, [string]$Token)
    # 在同一文件读锁内重查摘要并上传，避免预检后的并发写入。
    $stream = [IO.File]::Open($Asset.Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($stream.Length -ne $Asset.Bytes -or $hash -cne $Asset.Sha256) {
            throw "本地附件在预检后发生变化：$($Asset.Name)"
        }
        $name = [Uri]::EscapeDataString($Asset.Name)
        $null = Invoke-GitHubRequest -Method POST -Path "$Endpoint/assets?name=$name" -Token $Token -UploadFile $Asset.Path
    } finally { $stream.Dispose() }
}

function Confirm-PublicDownloads {
    param($Plan)
    # 直接回读匿名下载地址，避免公网 API 额度用尽时无法校验真实文件。
    foreach ($asset in $Plan.Assets) { Assert-GitHubPublicDownload -Slug $Plan.Slug -Tag $Plan.Tag -Asset $asset }
}

if ($ProbeAuth) {
    $credential = Get-GitHubCredential
    try {
        $slug = $script:RepositoryTargets[$Repository].Slug
        $account = Assert-GitHubAccess $credential.Token $slug
        [pscustomobject]@{ Repository = $slug; Account = $account; CredentialSource = $credential.Source; State = 'AuthenticationVerified' }
    } finally { Remove-Variable credential -ErrorAction SilentlyContinue }
    return
}
if (($Check -or $Execute) -and ($Check -and $Execute -or $PSBoundParameters.ContainsKey('Action'))) {
    throw '请只使用 -Action、-Check 和 -Execute 中的一个。'
}
$operation = if ($Execute) { 'Upload' } else { $Action }
$localPlan = Get-LocalReleasePlan
$base = "repos/$($localPlan.Slug)/releases"
$summary = [ordered]@{
    Repository = $localPlan.Repository; Slug = $localPlan.Slug; Tag = $localPlan.Tag; Stage = $localPlan.Directory
    Title = $localPlan.Title
    Assets = @($localPlan.Assets | ForEach-Object { [ordered]@{ Name = $_.Name; Bytes = $_.Bytes; Sha256 = $_.Sha256 } })
}
if ($operation -eq 'Check') { [pscustomobject]$summary; return }
if ($operation -eq 'Verify') {
    Confirm-PublicDownloads $localPlan
    $summary.State = 'PublicVerified'
    [pscustomobject]$summary
    return
}
if ($operation -in @('Draft', 'Publish')) {
    if ([string]::IsNullOrWhiteSpace($localPlan.Title) -or [string]::IsNullOrWhiteSpace($localPlan.Notes)) {
        throw '创建草稿或公开发布需要计划中的非空标题和已核验的发行说明。'
    }
    if ($Repository -eq 'App' -and -not $ExpectedCommit) { throw '应用发行需要 -ExpectedCommit 指定已同步到两端的提交。' }
}

$credential = Get-GitHubCredential
try {
    $null = Assert-GitHubAccess $credential.Token $localPlan.Slug
    if ($operation -ne 'Status' -or $ExpectedCommit) { $summary.TagCommit = Get-GitHubTagCommit $localPlan $credential.Token $ExpectedCommit }
    $release = Find-GitHubRelease $localPlan $credential.Token
    if (-not $release) {
        if ($operation -eq 'Status') { $summary.State = 'Absent'; [pscustomobject]$summary; return }
        if ($operation -ne 'Draft') { throw '目标草稿不存在。先使用 -Action Draft 创建并上传附件。' }
        $payload = @{ tag_name = $localPlan.Tag; target_commitish = $summary.TagCommit; name = $localPlan.Title; body = $localPlan.Notes; draft = $true }
        $release = (Invoke-GitHubRequest -Method POST -Path $base -Token $credential.Token -Payload $payload).Data
        if ($release.draft -ne $true) { throw 'GitHub 没有返回草稿状态，请回读发行状态。' }
    }
    Assert-ReleaseMatchesPlan $release $localPlan
    $releaseId = $release.id
    $endpoint = "$base/$releaseId"
    $summary.ReleaseId = $releaseId
    $pending = @(Get-PendingAssets $release $localPlan)
    if ($operation -eq 'Status') {
        $summary.State = if ($release.draft) { 'Draft' } else { 'Public' }
        $summary.Pending = @($pending | ForEach-Object Name)
        [pscustomobject]$summary
        return
    }
    if (-not $release.draft) {
        if ($operation -eq 'Upload') { throw '目标 GitHub Release 必须保持为草稿。' }
        if ($pending.Count) { throw '已公开的发行缺少计划附件，请核对远端。' }
        Confirm-PublicDownloads $localPlan
        $summary.State = 'AlreadyPublished'
        [pscustomobject]$summary
        return
    }
    if ($operation -eq 'Publish') {
        if ($pending.Count) { throw '草稿仍缺附件。先用 -Action Draft 上传并核对完整附件。' }
        $null = Invoke-GitHubRequest -Method PATCH -Path $endpoint -Token $credential.Token -Payload @{ draft = $false }
        $public = (Invoke-GitHubRequest -Method GET -Path $endpoint -Token $credential.Token).Data
        Assert-ReleaseMatchesPlan $public $localPlan $releaseId
        if ($public.draft -ne $false -or @(Get-PendingAssets $public $localPlan).Count) {
            throw 'GitHub 尚未返回已公开且附件完整的发行，请先回读远端状态。'
        }
        Confirm-PublicDownloads $localPlan
        $summary.State = 'PublicVerified'
        [pscustomobject]$summary
        return
    }

    foreach ($asset in $pending) {
        Send-GitHubAsset $asset $endpoint $credential.Token
        $release = (Invoke-GitHubRequest -Method GET -Path $endpoint -Token $credential.Token).Data
        Assert-ReleaseMatchesPlan $release $localPlan $releaseId
        if ($release.draft -ne $true -or ($asset.Name -cin @(Get-PendingAssets $release $localPlan | ForEach-Object Name))) {
            throw "上传后无法核验草稿附件：$($asset.Name)"
        }
    }
    if (@(Get-PendingAssets $release $localPlan).Count) { throw '草稿附件集合未完成。' }
    $summary.State = 'AllAssetsVerified'
    [pscustomobject]$summary
} finally { Remove-Variable credential -ErrorAction SilentlyContinue }
