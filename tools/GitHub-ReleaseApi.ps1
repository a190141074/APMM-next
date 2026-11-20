# 发行工具的 GitHub REST 请求、Windows 凭据读取和公网附件校验。

function Get-GitHubCredential {
    $credentialPath = 'B:\APMM-next-work\credentials\github-token.txt'
    if (Test-Path -LiteralPath $credentialPath -PathType Leaf) {
        try { $content = [IO.File]::ReadAllText($credentialPath).Trim() }
        catch { throw '无法读取工作盘 GitHub 凭据文件。' }
        $records = [regex]::Matches($content, '(?im)^\s*Token:[ \t]*([^\r\n]+)\s*$')
        if ($records.Count -eq 1) { $content = $records[0].Groups[1].Value.Trim() }
        if ($records.Count -gt 1 -or $content -notmatch '\A[A-Za-z0-9_]+\z') {
            throw 'GitHub 凭据文件应包含单行令牌或唯一的 Token: 记录。'
        }
        return @{ Token = $content; Source = 'WorkDriveToken' }
    }

    $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $git) { throw '未找到 Git for Windows，无法读取 Git Credential Manager 登录。' }
    $start = [Diagnostics.ProcessStartInfo]::new($git.Source)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.ArgumentList.Add('credential-manager')
    $start.ArgumentList.Add('get')
    foreach ($name in @($start.Environment.Keys)) {
        if ($name -like 'GIT_*' -or $name -like 'GCM_*') { $null = $start.Environment.Remove($name) }
    }
    $start.Environment['GIT_TERMINAL_PROMPT'] = '0'
    $start.Environment['GCM_INTERACTIVE'] = 'never'
    $process = [Diagnostics.Process]::Start($start)
    try {
        $output = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $process.StandardInput.Write(('protocol=https', 'host=github.com', 'username=a190141074', '', '' -join [char]10))
        $process.StandardInput.Close()
        if (-not $process.WaitForExit(15000)) {
            $process.Kill($true)
            throw 'Git Credential Manager 凭据查询超时。'
        }
        $null = $stderr.GetAwaiter().GetResult()
        $credential = [regex]::Match($output.GetAwaiter().GetResult(), '(?m)^password=([A-Za-z0-9_]+)\r?$')
        if ($process.ExitCode -ne 0 -or -not $credential.Success) {
            throw '没有可用的 GitHub 登录。请在 PowerShell 中运行 git credential-manager github login --device --username a190141074。'
        }
        return @{ Token = $credential.Groups[1].Value; Source = 'GitCredentialManager' }
    } finally { $process.Dispose() }
}

# 不跟随认证请求的重定向，上传地址由固定域名和本地校验过的仓库、文件名构造。
function Invoke-GitHubRequest {
    param(
        [ValidateSet('GET', 'POST', 'PATCH')][string]$Method,
        [string]$Path,
        [string]$Token,
        [switch]$AllowNotFound,
        [hashtable]$Payload,
        [string]$UploadFile
    )
    $headers = @{ Accept = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }
    if ($Token) { $headers.Authorization = 'Bearer ' + $Token }
    $base = if ($UploadFile) { 'https://uploads.github.com/' } else { 'https://api.github.com/' }
    $request = @{
        Uri = $base + $Path; Method = $Method; Headers = $headers; TimeoutSec = 30
        SkipHttpErrorCheck = $true; MaximumRedirection = 0; ErrorAction = 'Stop'; Verbose = $false; Debug = $false
    }
    if ($UploadFile) {
        $request.InFile = $UploadFile
        $request.ContentType = 'application/octet-stream'
        $request.TimeoutSec = 300
    } elseif ($Payload) {
        $request.Body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $Payload -Compress))
        $request.ContentType = 'application/json; charset=utf-8'
    }
    try { $response = Invoke-WebRequest @request }
    catch { throw "GitHub $Method $Path 请求未完成。请检查网络并回读发行状态。" }
    $status = [int]$response.StatusCode
    if ($status -eq 404 -and $AllowNotFound) { return @{ Status = $status; Data = $null; HasNext = $false } }
    if ($status -eq 401) { throw 'GitHub 拒绝当前凭据（HTTP 401）。请更新工作盘令牌，或重新授权 Git Credential Manager 登录。' }
    if ($status -eq 429 -or ($status -eq 403 -and ($response.Headers['X-RateLimit-Remaining'] -join ',') -eq '0')) {
        throw 'GitHub API 已限流。请稍后先检查远端状态，再继续操作。'
    }
    if ($status -lt 200 -or $status -ge 300) {
        throw "GitHub $Method $Path 返回 HTTP $status。请核对登录权限、频率限制和远端发行状态。"
    }
    try { $data = ConvertFrom-Json -InputObject $response.Content -AsHashtable -NoEnumerate }
    catch { throw "GitHub $Method $Path 未返回可解析的 JSON。" }
    return @{ Status = $status; Data = $data; HasNext = ($response.Headers['Link'] -join ',' -match 'rel="next"') }
}

# 公网附件下载允许 GitHub 跳转到 CDN，整条下载链不带认证头。
function Assert-GitHubPublicDownload {
    param([string]$Slug, [string]$Tag, $Asset)
    $root = 'B:\APMM-next-work\temp'
    $null = New-Item -ItemType Directory -Path $root -Force
    $scratch = Join-Path $root ('github-release-verify-' + [guid]::NewGuid().ToString('N'))
    $name = [Uri]::EscapeDataString($Asset.Name)
    $uri = "https://github.com/$Slug/releases/download/$Tag/$name"
    try {
        try { Invoke-WebRequest -Uri $uri -OutFile $scratch -TimeoutSec 300 -MaximumRedirection 5 -ErrorAction Stop }
        catch { throw "无法从公网下载 $($Asset.Name)。可用 -Action Verify 重试回读。" }
        $file = Get-Item -LiteralPath $scratch
        $hash = (Get-FileHash -LiteralPath $scratch -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($file.Length -ne $Asset.Bytes -or $hash -cne $Asset.Sha256) {
            throw "公网下载的大小或 SHA-256 与发布计划不同：$($Asset.Name)"
        }
    } finally {
        if (Test-Path -LiteralPath $scratch -PathType Leaf) { Remove-Item -LiteralPath $scratch -Force }
    }
}
