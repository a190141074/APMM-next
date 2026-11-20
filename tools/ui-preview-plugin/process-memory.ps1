# 仅采样指定验收应用及其子进程，不写入或终止任何进程。
param([Parameter(Mandatory = $true)][int]$RootProcessId)
$ErrorActionPreference = 'Stop'
$taskProcesses = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name)
$taskIds = [System.Collections.Generic.HashSet[int]]::new()
$null = $taskIds.Add($RootProcessId)
do {
    $taskChanged = $false
    foreach ($taskProcess in $taskProcesses) {
        if ($taskIds.Contains([int]$taskProcess.ParentProcessId) -and $taskIds.Add([int]$taskProcess.ProcessId)) { $taskChanged = $true }
    }
} while ($taskChanged)
$taskSamples = @(foreach ($taskId in $taskIds) {
    $taskHandle = Get-Process -Id $taskId -ErrorAction SilentlyContinue
    if ($null -ne $taskHandle) {
        [pscustomobject]@{ pid = $taskId; name = $taskHandle.ProcessName; workingSetBytes = $taskHandle.WorkingSet64; privateBytes = $taskHandle.PrivateMemorySize64 }
    }
})
[pscustomobject]@{
    processes = $taskSamples
    workingSetBytes = ($taskSamples | Measure-Object -Property workingSetBytes -Sum).Sum
    privateBytes = ($taskSamples | Measure-Object -Property privateBytes -Sum).Sum
} | ConvertTo-Json -Depth 4 -Compress
