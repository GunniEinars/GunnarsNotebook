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
# N3B-2B1A - bounded GUI observation. Once the N3B-2B1B transition is in effect a
# healthy acceptance startup is a long-running GUI, so this script uses a BOUNDED
# wait (-StartupTimeoutSeconds, default 45) instead of an unbounded
# WaitForExit(). It distinguishes a pre-start REFUSAL (exit 78), an unexpected
# early exit, and a still-running GUI (exit 20) - and NEVER terminates any process
# itself. A running process is explicitly NOT treated as evidence of successful
# isolation; shutdown and evidence collection are operator-controlled (see the
# printed procedure).
#
# IMPORTANT: this launcher must NOT be run until the frozen N3B-2B1B transition has
# separate operator authorization for the first native launch. It exists,
# unexecuted, for the independently reviewed transition.
# =============================================================================

[CmdletBinding()]
param(
    [string]$Binary = '',
    [string]$DataRoot = '',
    # Bounded startup-observation window, in seconds. A healthy acceptance startup
    # is a long-running GUI and will NOT exit on its own, so the launcher must
    # never wait indefinitely. The default is deliberately short because a startup
    # either refuses (exit 78) or reaches an observable window quickly; a longer
    # window is only for slow cold starts.
    [ValidateRange(1, 600)]
    [int]$StartupTimeoutSeconds = 45,
    [switch]$ConfirmAcceptance
)

$ErrorActionPreference = 'Stop'

# Distinct exit code for "launched and still running after the bounded window".
# Deliberately NOT 78 (the pre-start refusal) and NOT 0: it means "a GUI process
# exists and requires the operator to observe and shut it down", not success.
$StillRunningExitCode = 20

function Fail([string]$message) {
    Write-Host "[acceptance] REFUSED: $message" -ForegroundColor Red
    exit 1
}

if (-not $ConfirmAcceptance) {
    Fail "explicit operator invocation required. Re-run with -ConfirmAcceptance. (Do not run until the transition has separate operator authorization for the first native launch.)"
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

# --- 5a. Evidence plan (printed only; NOTHING here is read, hashed or copied) -
# Everything an operator needs to verify the N3B-2B2 launch by INDEPENDENT
# observation. Every path is DERIVED from the acceptance root; the launcher never
# opens, hashes or copies the production salt, API keys or project data.
Write-Host ""
Write-Host "[acceptance] EVIDENCE PLAN (verify by independent observation):" -ForegroundColor Cyan
Write-Host "  isolated root:    $RootFull"
Write-Host "  native DB:        $(Join-Path $RootFull 'database\gunnars.db')"
Write-Host "  native logs:      $(Join-Path $RootFull 'logs')"
Write-Host "  WebView2 profile: $(Join-Path $RootFull 'webview2')"
Write-Host "  - the window must show ONLY the acceptance fixture (banner + ResultPanel); never the normal shell."
Write-Host "  - Task Manager: this PID must start no model-server child and no second gunnars-notebook instance."
Write-Host "  - this process must raise no OS notification; the stable app's notification identity stays untouched."
Write-Host ""

# --- 5b. Launch (no kill, no build, no installer), BOUNDED observation -------
Write-Host "[acceptance] launching a fully validated acceptance instance (expect a long-running GUI; exit 78 only on a refusal) ..." -ForegroundColor Yellow
$launchedAt = Get-Date
$proc = [System.Diagnostics.Process]::Start($psi)
$childPid = $proc.Id
Write-Host "[acceptance] child PID: $childPid (record this BEFORE choosing a shutdown path)" -ForegroundColor Cyan

# Bounded wait. A GUI application will NOT exit on its own once N1 is lifted, so
# there is NO unbounded WaitForExit() here. $true = it exited within the window;
# $false = it is still running and requires operator-controlled shutdown.
$timeoutMs = $StartupTimeoutSeconds * 1000
$exited = $proc.WaitForExit($timeoutMs)

# Evidence manifest written INTO the acceptance root ONLY (never into production).
$manifestPath = Join-Path $RootFull 'acceptance-launch-evidence.json'
$manifest = [ordered]@{
    schema             = 'gn-acceptance-launch-evidence/1'
    binary             = $BinaryFull
    binarySha256       = $BinaryHash
    launchedAtUtc      = $launchedAt.ToUniversalTime().ToString('o')
    childPid           = $childPid
    startupTimeoutSec  = $StartupTimeoutSeconds
    exitedWithinWindow = $exited
    exitCode           = $(if ($exited) { $proc.ExitCode } else { $null })
    acceptanceRoot     = $RootFull
    expectedDb         = (Join-Path $RootFull 'database\gunnars.db')
    expectedLogs       = (Join-Path $RootFull 'logs')
    expectedWebview    = (Join-Path $RootFull 'webview2')
    envPins            = [ordered]@{ GNN_ACCEPTANCE_MODE = '1'; GUNNARS_DATA_DIR = $RootFull }
    note               = 'A running process is NOT evidence of isolation. Verify by independent observation.'
}
try {
    $json = ($manifest | ConvertTo-Json -Depth 4)
    [System.IO.File]::WriteAllText($manifestPath, $json, (New-Object System.Text.UTF8Encoding($false)))
} catch {
    Write-Host "[acceptance] could not write evidence manifest: $($_.Exception.Message)" -ForegroundColor Yellow
}

if ($exited) {
    $code = $proc.ExitCode
    Write-Host "[acceptance] child exited with code $code." -ForegroundColor Cyan
    if ($code -eq 78) {
        Write-Host "[acceptance] exit 78 = the pre-start guard REFUSED this launch (invalid isolated root, root-continuity failure, or a build without the acceptance feature). This is a REFUSAL - NOT an acceptance run." -ForegroundColor Yellow
    } elseif ($code -eq 0) {
        Write-Host "[acceptance] UNEXPECTED clean exit 0 within ${StartupTimeoutSeconds}s. A quick clean exit is NOT acceptance availability. Classify before acting." -ForegroundColor Red
    } else {
        Write-Host "[acceptance] UNEXPECTED early exit $code - not the pre-start refusal (78) and not a running GUI. Classify before acting; do not treat it as acceptance availability." -ForegroundColor Red
    }
    Write-Host "[acceptance] isolated root LEFT IN PLACE for inspection: $RootFull" -ForegroundColor Cyan
    Write-Host "[acceptance] evidence manifest: $manifestPath" -ForegroundColor Cyan
    Write-Host "[acceptance] review the evidence above, THEN delete ONLY that directory yourself." -ForegroundColor Cyan
    exit $code
}

# Still running after the bounded window: a GUI process, which is NOT proof that
# isolation succeeded. The launcher NEVER terminates it - shutdown is the
# operator's decision, targeting ONLY the recorded PID.
Write-Host ""
Write-Host "[acceptance] child PID $childPid is STILL RUNNING after ${StartupTimeoutSeconds}s." -ForegroundColor Yellow
Write-Host "[acceptance] A running process is NOT, by itself, evidence that isolation succeeded." -ForegroundColor Yellow
Write-Host "[acceptance] SHUTDOWN IS OPERATOR-CONTROLLED. The launcher will not terminate it." -ForegroundColor Yellow
Write-Host "  1) OBSERVE: the window must show ONLY the acceptance fixture. In Task Manager confirm PID $childPid started no model-server child and no second gunnars-notebook instance." -ForegroundColor Gray
Write-Host "  2) COLLECT: window contents; root ($RootFull); manifest ($manifestPath); the process tree for PID $childPid." -ForegroundColor Gray
Write-Host "  3) SHUT DOWN: close the acceptance window with its OWN window control." -ForegroundColor Gray
Write-Host "     If it will not close, end ONLY PID $childPid (Task Manager > Details, or: Stop-Process -Id $childPid). NEVER kill by image name and NEVER touch any other gunnars-notebook process." -ForegroundColor Gray
Write-Host "  4) Only AFTER the evidence is reviewed, delete ONLY the acceptance root directory yourself." -ForegroundColor Gray
Write-Host "[acceptance] isolated root left in place: $RootFull" -ForegroundColor Cyan
Write-Host "[acceptance] exiting $StillRunningExitCode (launched; still running; operator shutdown required)." -ForegroundColor Cyan
exit $StillRunningExitCode
