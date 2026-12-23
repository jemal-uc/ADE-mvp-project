$ErrorActionPreference = "Stop"

$workspace = "C:\ADE-Isolated-Workspace"
$scratch = Join-Path $workspace "scratch"
$testFile = Join-Path $scratch "write_test.tmp"

# 1. Write and Read Test
"test write 2026" | Out-File -FilePath $testFile -Encoding utf8
$readBack = Get-Content $testFile
Remove-Item $testFile -Force
$writeSuccess = ($readBack -eq "test write 2026")

# 2. Node Execution Test
$nodeExe = "C:\Program Files\nodejs\node.exe"
$nodeVer = & $nodeExe -v

# 3. agy.exe Execution Test
$agyBin = Join-Path $workspace "bin\agy.exe"
$agyVer = & $agyBin --version

# 4. Check for absence of credential files (Strict Security Verification)
$credFiles = Get-ChildItem -Path $workspace -Recurse -Filter "*credential*" -ErrorAction SilentlyContinue
$geminiDir = Get-ChildItem -Path $workspace -Recurse -Directory -Filter ".gemini" -ErrorAction SilentlyContinue

[PSCustomObject]@{
    WorkspaceExists        = (Test-Path $workspace)
    WriteAndReadAccess     = $writeSuccess
    NodeExecutable         = $nodeExe
    NodeVersion            = $nodeVer
    AgyExecutable          = $agyBin
    AgyVersion             = $agyVer
    StartRunnerBytes       = (Get-Item (Join-Path $workspace "runner\startRunner.js")).Length
    BatInRunnerExists      = (Test-Path (Join-Path $workspace "runner\start-secondary-runner.bat"))
    Ps1InRunnerExists      = (Test-Path (Join-Path $workspace "runner\start-secondary-runner.ps1"))
    BatInRootExists        = (Test-Path (Join-Path $workspace "start-secondary-runner.bat"))
    Ps1InRootExists        = (Test-Path (Join-Path $workspace "start-secondary-runner.ps1"))
    RunnerConfigExists     = (Test-Path (Join-Path $workspace "runner\runner-config.json"))
    ZeroCredentialsPresent = ($credFiles.Count -eq 0 -and $geminiDir.Count -eq 0)
} | Format-List
