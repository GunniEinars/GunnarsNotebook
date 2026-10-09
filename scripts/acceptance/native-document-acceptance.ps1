# =============================================================================
# Gunnars Notebook - native document acceptance operator launcher
# Checkpoint 2b-3B0-N3A
#
# DEVELOPMENT-ONLY. This script prepares and launches an ISOLATED, model-free
# acceptance instance that renders the native document Save-dialog fixture.
#
# It is deliberately written so it CANNOT be used to start the ordinary
# production application:
#   * it requires an explicit operator invocation (-ConfirmAcceptance);
#   * it launches only a DEBUG build, verified by the target path;
#   * it PROVES (N3B-1) that the exact binary was compiled with the `acceptance`
#     Cargo feature, by asking it directly with a compile-time probe and refusing
#     an absent/malformed answer - a debug path and exit 78 are NOT feature proof;
#   * it re-hashes the binary immediately before launch so the attested bytes are
#     the launched bytes;
#   * it always sets GNN_ACCEPTANCE_MODE=1, so the binary refuses (exit 78)
#     even if it was built WITHOUT the `acceptance` feature;
#   * it refuses a conflicting GUNNARS_DB_PATH;
#   * it strips provider credential variables from the child environment;
#   * it never builds, never installs, never kills a process, never edits
#     machine-wide environment, and never deletes anything outside the one
#     acceptance-test directory it created.
#
# IMPORTANT (N3A): while N1_INCOMPLETE is active, running this script starts a
# process that exits 78 immediately at the pre-start guard. It must NOT be run
# during N3A. It exists, unexecuted, for the independently reviewed N3B step.
# =============================================================================

[CmdletBinding()]
param(
    [string]$Binary = '',
    [string]$DataRoot = '',
    [switch]$ConfirmAcceptance
)

$ErrorActionPreference = 'Stop'

function Fail([string]$message) {
    Write-Host "[acceptance] REFUSED: $message" -ForegroundColor Red
    exit 1
}

if (-not $ConfirmAcceptance) {
    Fail "explicit operator invocation required. Re-run with -ConfirmAcceptance. (N3A: do NOT run this yet - N1_INCOMPLETE is still active.)"
}

# Repository root: <repo>/scripts/acceptance/<this file>
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path (Join-Path $RepoRoot 'src-tauri'))) {
    Fail "could not locate the repository root from '$PSScriptRoot'."
}

# --- 1. Resolve and validate the target binary (debug build ONLY) ------------
if ([string]::IsNullOrWhiteSpace($Binary)) {
    $candidates = @(
        (Join-Path $RepoRoot 'src-tauri\target\debug\gunnars-notebook.exe'),
        (Join-Path $RepoRoot 'src-tauri\target\x86_64-pc-windows-gnu\debug\gunnars-notebook.exe')
    )
    $Binary = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if ([string]::IsNullOrWhiteSpace($Binary) -or -not (Test-Path -LiteralPath $Binary)) {
    Fail "no debug acceptance binary found. Build it first with: cargo build --manifest-path src-tauri/Cargo.toml --features acceptance (debug profile only)."
}

$BinaryFull = [System.IO.Path]::GetFullPath($Binary)
$segments = $BinaryFull -split '[\\/]'
if ($segments -contains 'release') {
    Fail "the target binary is a RELEASE build ('$BinaryFull'). The acceptance feature is development-only; refusing to avoid starting a production executable."
}
if (-not ($segments -contains 'debug')) {
    Fail "the target binary is not under a 'debug' directory ('$BinaryFull'); cannot reliably distinguish it as a development build. STOPPING."
}
$BinaryHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $BinaryFull).Hash
Write-Host "[acceptance] target binary: $BinaryFull" -ForegroundColor Cyan
Write-Host "[acceptance] sha256:        $BinaryHash" -ForegroundColor Cyan

# --- 1b. Compile-time acceptance-feature provenance (N3B-1) ------------------
# A debug PATH is not proof that Cargo compiled the `acceptance` feature, and
# exit code 78 alone is NOT proof either: a feature-off binary with the marker
# present also exits 78. The binary is asked directly. Run it with the exact
# probe argument in a CLEAN child environment (no acceptance marker, no data
# dir) and require the feature-PRESENT token AND exit code 0. The probe runs
# before the pre-start guard, reads no environment variable and starts nothing.
# Any other result (absent, malformed, unexpected, missing) is refused.
$ExpectedProbeToken = 'GNN_ACCEPTANCE_PROBE v1 present'

$probePsi = New-Object System.Diagnostics.ProcessStartInfo
$probePsi.FileName = $BinaryFull
$probePsi.Arguments = '--gnn-acceptance-probe'
$probePsi.UseShellExecute = $false
$probePsi.RedirectStandardOutput = $true
$probePsi.RedirectStandardError = $true
$probePsi.CreateNoWindow = $true
if ($probePsi.EnvironmentVariables.ContainsKey('GNN_ACCEPTANCE_MODE')) { $probePsi.EnvironmentVariables.Remove('GNN_ACCEPTANCE_MODE') | Out-Null }
if ($probePsi.EnvironmentVariables.ContainsKey('GUNNARS_DATA_DIR')) { $probePsi.EnvironmentVariables.Remove('GUNNARS_DATA_DIR') | Out-Null }
$probeProc = [System.Diagnostics.Process]::Start($probePsi)
$probeOut = $probeProc.StandardOutput.ReadToEnd()
$null = $probeProc.StandardError.ReadToEnd()
$probeProc.WaitForExit()
$probeCode = $probeProc.ExitCode
$probeLine = ($probeOut -replace "`r", '').Trim()
if ($probeCode -ne 0 -or $probeLine -ne $ExpectedProbeToken) {
    Fail "the target binary did NOT prove the acceptance feature (probe exit $probeCode, output '$probeLine'). Exit 78 alone is NOT feature proof. Rebuild with: cargo build --manifest-path src-tauri/Cargo.toml --features acceptance (debug profile only)."
}
Write-Host "[acceptance] provenance: compile-time acceptance feature PROVEN by probe." -ForegroundColor Green

# --- 2. Conflicting two-root configuration is refused ------------------------
if (-not [string]::IsNullOrWhiteSpace($env:GUNNARS_DB_PATH)) {
    Fail "GUNNARS_DB_PATH is set in this environment. Acceptance requires a single isolated root via GUNNARS_DATA_DIR; refusing the two-root configuration."
}

# --- 3. Prepare an isolated, fresh data root under system TEMP ---------------
$TempRoot = [System.IO.Path]::GetFullPath($env:TEMP)
if ([string]::IsNullOrWhiteSpace($DataRoot)) {
    $DataRoot = Join-Path $TempRoot ('gn-acceptance-' + [System.Guid]::NewGuid().ToString('N'))
}
$RootFull = [System.IO.Path]::GetFullPath($DataRoot)

$tempWithSep = $TempRoot.TrimEnd('\') + '\'
if (-not $RootFull.StartsWith($tempWithSep, [System.StringComparison]::OrdinalIgnoreCase)) {
    Fail "the acceptance root ('$RootFull') must be strictly inside the system TEMP root ('$TempRoot')."
}
if ($RootFull.TrimEnd('\') -eq $TempRoot.TrimEnd('\')) {
    Fail "the acceptance root must not be the system TEMP root itself."
}

if (Test-Path -LiteralPath $RootFull) {
    $existing = @(Get-ChildItem -LiteralPath $RootFull -Force -ErrorAction Stop)
    if ($existing.Count -gt 0) {
        Fail "the acceptance root ('$RootFull') already exists and is not empty; refusing to reuse it."
    }
} else {
    New-Item -ItemType Directory -Path $RootFull | Out-Null
}
Write-Host "[acceptance] isolated data root: $RootFull" -ForegroundColor Cyan

# --- 4. Build a child environment: acceptance-only, credentials stripped -----
# ProcessStartInfo.EnvironmentVariables is seeded from the current process, so
# these edits affect ONLY the child; the operator's session is not modified.
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $BinaryFull
$psi.WorkingDirectory = $RepoRoot
$psi.UseShellExecute = $false

$credentialNames = @(
    'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_API_KEY',
    'DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'AZURE_OPENAI_API_KEY',
    'GNN_TEST_PROVIDER'
)
foreach ($name in $credentialNames) {
    if ($psi.EnvironmentVariables.ContainsKey($name)) { $psi.EnvironmentVariables.Remove($name) | Out-Null }
}
# A provider override must never be inherited into an acceptance run.
if ($psi.EnvironmentVariables.ContainsKey('GUNNARS_DB_PATH')) { $psi.EnvironmentVariables.Remove('GUNNARS_DB_PATH') | Out-Null }
# Pin the acceptance-only values.
$psi.EnvironmentVariables['GNN_ACCEPTANCE_MODE'] = '1'
$psi.EnvironmentVariables['GUNNARS_DATA_DIR'] = $RootFull
# Make sure an acceptance launch never inherits an explicit production profile.
if ($psi.EnvironmentVariables.ContainsKey('WEBVIEW2_USER_DATA_FOLDER')) { $psi.EnvironmentVariables.Remove('WEBVIEW2_USER_DATA_FOLDER') | Out-Null }

# --- 5. Launch (no kill, no build, no installer), wait, report ---------------
# Executable-replacement mitigation (N3B-1): re-hash IMMEDIATELY before launch and
# require it to equal the hash captured BEFORE the probe, so the attested bytes
# are the launched bytes. This narrows the attestation/launch window; it does not
# eliminate a same-moment swap, which the controlled local acceptance-test threat
# model accepts and which N3B-2 must re-evaluate (see the residual-race note in
# src-tauri/src/acceptance.rs).
$LaunchHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $BinaryFull).Hash
if ($LaunchHash -ne $BinaryHash) {
    Fail "the target binary changed between attestation and launch ($BinaryHash -> $LaunchHash). Refusing to execute an un-attested binary."
}

Write-Host "[acceptance] launching (N1_INCOMPLETE should exit 78 immediately) ..." -ForegroundColor Yellow
$proc = [System.Diagnostics.Process]::Start($psi)
$proc.WaitForExit()
Write-Host "[acceptance] child exited with code $($proc.ExitCode)." -ForegroundColor Cyan
if ($proc.ExitCode -eq 78) {
    Write-Host "[acceptance] exit 78 = N1_INCOMPLETE reproduced for a PROVEN acceptance-featured binary (expected while the guard is active)." -ForegroundColor Green
} else {
    Write-Host "[acceptance] UNEXPECTED exit $($proc.ExitCode) - this is NOT N1_INCOMPLETE. Classify before acting; do not treat it as acceptance availability." -ForegroundColor Red
}
Write-Host "[acceptance] isolated root left in place for your inspection: $RootFull" -ForegroundColor Cyan
Write-Host "[acceptance] delete ONLY that directory yourself when finished." -ForegroundColor Cyan
exit $proc.ExitCode
