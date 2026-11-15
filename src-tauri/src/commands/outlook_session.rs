//! ONE serialized gate and bounded runner for every Outlook COM read.
//!
//! Outlook is a single shared COM server. Three parallel Atlas tool calls (for
//! example `fetch_inbox`, `check_calendar` and `review_communications` in one
//! turn) used to spawn three PowerShell processes, each opening its own MAPI
//! session. When Outlook is already near its shared-resource limit that produced
//! the "Outlook has exhausted all shared resources" dialog once per process.
//!
//! This module owns the two things that prevent that:
//!
//! 1. A process-wide gate: one Outlook read at a time, across the inbox reader,
//!    the calendar reader and the attachment reader. A second caller WAITS; it
//!    does not open a second COM session.
//! 2. A bounded child process: if the helper does not finish within its timeout
//!    it is KILLED. The previous `recv_timeout` path returned an error but left
//!    the PowerShell child running, so every later call added another wedged
//!    process holding a MAPI session.
//!
//! A timeout also starts a short cool-down. A wedged Outlook (a modal "Outlook
//! Data File" dialog, for example) otherwise produces a new dialog for every
//! retry from a model turn or a watcher tick. The cool-down refuses new runs
//! with an actionable sentence instead.
//!
//! The scripts themselves also refuse to start Outlook. This module does not
//! change that boundary: it never launches a desktop mail client.

use once_cell::sync::Lazy;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

/// The app-wide gate. One Outlook read at a time, for the whole process.
static GATE: Lazy<Gate> = Lazy::new(Gate::new);

/// How long a caller waits for the current read before giving up.
const GATE_WAIT: Duration = Duration::from_secs(120);

/// How long new runs are refused after a timeout.
const TIMEOUT_COOLDOWN: Duration = Duration::from_secs(60);

/// Inbox and calendar reads. A three-week page chain or a 5,000-item scan fits
/// comfortably; a modal Outlook dialog does not.
pub const READ_TIMEOUT: Duration = Duration::from_secs(90);

/// One attachment is a single COM lookup and file copy.
pub const ATTACHMENT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub enum OutlookRunError {
    /// The gate was held for `GATE_WAIT`, or a previous run is cooling down.
    Busy(String),
    /// The helper did not finish and was killed.
    Timeout(String),
    /// The helper could not be staged or started.
    Failed(String),
}

impl OutlookRunError {
    pub fn message(self) -> String {
        match self {
            OutlookRunError::Busy(m) | OutlookRunError::Timeout(m) | OutlookRunError::Failed(m) => m,
        }
    }
}

#[derive(Debug)]
pub struct OutlookScriptOutput {
    pub stdout: String,
    pub stderr: String,
}

fn cooldown_message() -> String {
    "Outlook did not respond a moment ago, so I am not opening another connection yet. \
     Dismiss any Outlook dialog (or restart Outlook) and try again in a minute."
        .to_string()
}

fn busy_message() -> String {
    "Outlook is already being read by this app. Wait for that read to finish, then try again."
        .to_string()
}

fn timeout_message(timeout: Duration) -> String {
    format!(
        "Outlook did not respond within {} seconds. It may be showing a prompt that nothing can see \
         - open classic Outlook, clear any dialog, and try again.",
        timeout.as_secs()
    )
}

struct GateState {
    busy: bool,
    cooldown_until: Option<Instant>,
}

fn cooldown_active(state: &GateState, now: Instant) -> bool {
    state.cooldown_until.map(|until| now < until).unwrap_or(false)
}

struct Gate {
    state: Mutex<GateState>,
    cv: Condvar,
}

struct GateGuard<'a> {
    gate: &'a Gate,
}

impl Gate {
    fn new() -> Self {
        Self {
            state: Mutex::new(GateState {
                busy: false,
                cooldown_until: None,
            }),
            cv: Condvar::new(),
        }
    }

    fn acquire(&self, wait: Duration) -> Result<GateGuard<'_>, OutlookRunError> {
        let deadline = Instant::now() + wait;
        let mut state = self
            .state
            .lock()
            .map_err(|_| OutlookRunError::Failed("The Outlook lock is poisoned.".to_string()))?;

        loop {
            let now = Instant::now();
            if cooldown_active(&state, now) {
                return Err(OutlookRunError::Busy(cooldown_message()));
            }
            // The cool-down has expired; clear it so state stays small.
            if state.cooldown_until.is_some() {
                state.cooldown_until = None;
            }
            if !state.busy {
                state.busy = true;
                return Ok(GateGuard { gate: self });
            }
            let remaining = deadline.saturating_duration_since(now);
            if remaining.is_zero() {
                return Err(OutlookRunError::Busy(busy_message()));
            }
            let (next, _) = self
                .cv
                .wait_timeout(state, remaining)
                .map_err(|_| OutlookRunError::Failed("The Outlook lock is poisoned.".to_string()))?;
            state = next;
        }
    }

    fn note_unresponsive(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.cooldown_until = Some(Instant::now() + TIMEOUT_COOLDOWN);
            // Wake anyone waiting on the gate so it fails fast instead of
            // starting another COM session against a wedged Outlook.
            self.cv.notify_all();
        }
    }
}

impl Drop for GateGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.gate.state.lock() {
            state.busy = false;
            self.gate.cv.notify_all();
        }
    }
}

/// Remove the staged script on every exit path.
struct TempScript(PathBuf);

impl Drop for TempScript {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn powershell_path() -> String {
    let sysroot = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    let candidates = [
        format!(r"{}\System32\WindowsPowerShell\v1.0\powershell.exe", sysroot),
        format!(r"{}\SysWOW64\WindowsPowerShell\v1.0\powershell.exe", sysroot),
    ];
    candidates
        .iter()
        .find(|c| std::path::Path::new(c).exists())
        .cloned()
        .unwrap_or_else(|| "powershell.exe".to_string())
}

fn safe_label(label: &str) -> String {
    let cleaned: String = label
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "outlook".to_string()
    } else {
        cleaned
    }
}

fn stage_script(label: &str, script: &str) -> Result<TempScript, OutlookRunError> {
    use std::io::Write;

    let mut path = std::env::temp_dir();
    path.push(format!(
        "gn_outlook_{}_{}_{}.ps1",
        safe_label(label),
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| OutlookRunError::Failed(format!("Could not stage the Outlook script: {}", e)))?;
    file.write_all(script.as_bytes())
        .map_err(|e| OutlookRunError::Failed(format!("Could not stage the Outlook script: {}", e)))?;
    Ok(TempScript(path))
}

/// Run one staged PowerShell helper with a hard timeout and a guaranteed kill.
///
/// This is deliberately ungated so it can be tested without the process-wide
/// gate. Production callers use [`run_outlook_script`].
fn run_script_ungated(
    label: &str,
    script: &str,
    args: &[String],
    timeout: Duration,
) -> Result<OutlookScriptOutput, OutlookRunError> {
    let staged = stage_script(label, script)?;
    let mut cmd = Command::new(powershell_path());
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(&staged.0)
    .args(args)
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| OutlookRunError::Failed(format!("Could not start PowerShell: {}", e)))?;
    let child_stdout = child.stdout.take();
    let child_stderr = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut stream) = child_stdout {
            let _ = stream.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut stream) = child_stderr {
            let _ = stream.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let mut wait_error: Option<String> = None;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    // Kill only THIS child. The caller's gate (and the scripts'
                    // own no-auto-start rule) ensures no other process is ours.
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                wait_error = Some(format!("Could not wait for the Outlook reader: {}", e));
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }

    let stdout = out_handle.join().unwrap_or_default();
    let stderr = err_handle.join().unwrap_or_default();

    if let Some(message) = wait_error {
        return Err(OutlookRunError::Failed(message));
    }
    if timed_out {
        return Err(OutlookRunError::Timeout(timeout_message(timeout)));
    }

    Ok(OutlookScriptOutput {
        stdout: String::from_utf8_lossy(&stdout).to_string(),
        stderr: String::from_utf8_lossy(&stderr).to_string(),
    })
}

/// Serialize, run, and clean up one Outlook helper.
///
/// The gate is held for the whole child lifetime, so no second COM session can
/// start while this one runs. A timeout kills the child and arms a cool-down.
pub fn run_outlook_script(
    label: &str,
    script: &str,
    args: &[String],
    timeout: Duration,
) -> Result<OutlookScriptOutput, OutlookRunError> {
    let _guard = GATE.acquire(GATE_WAIT)?;
    match run_script_ungated(label, script, args, timeout) {
        Err(OutlookRunError::Timeout(message)) => {
            GATE.note_unresponsive();
            Err(OutlookRunError::Timeout(message))
        }
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn state(cooldown: Option<Instant>) -> GateState {
        GateState {
            busy: false,
            cooldown_until: cooldown,
        }
    }

    #[test]
    fn a_cooldown_is_active_only_before_its_instant() {
        let now = Instant::now();
        let until = now + Duration::from_secs(10);
        assert!(cooldown_active(&state(Some(until)), now));
        assert!(cooldown_active(
            &state(Some(until)),
            until - Duration::from_millis(1)
        ));
        assert!(!cooldown_active(
            &state(Some(until)),
            until + Duration::from_millis(1)
        ));
        assert!(!cooldown_active(&state(None), now));
    }

    #[test]
    fn the_gate_serializes_two_acquirers() {
        let gate = Arc::new(Gate::new());
        let current = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();

        for _ in 0..2 {
            let gate = Arc::clone(&gate);
            let current = Arc::clone(&current);
            let peak = Arc::clone(&peak);
            handles.push(std::thread::spawn(move || {
                let _guard = gate.acquire(Duration::from_secs(5)).expect("gate");
                let now = current.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(now, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(60));
                current.fetch_sub(1, Ordering::SeqCst);
            }));
        }
        for handle in handles {
            handle.join().expect("thread");
        }
        assert_eq!(peak.load(Ordering::SeqCst), 1, "two reads overlapped");
    }

    #[test]
    fn an_active_cooldown_refuses_a_new_run() {
        let gate = Gate::new();
        gate.note_unresponsive();
        let result = gate.acquire(Duration::from_millis(50));
        match result {
            Err(OutlookRunError::Busy(message)) => {
                assert!(message.contains("did not respond a moment ago"));
            }
            _ => panic!("expected a cool-down refusal"),
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_script_returns_its_output() {
        let out = run_script_ungated(
            "test-output",
            "Write-Output 'outlook-ok'",
            &[],
            Duration::from_secs(20),
        )
        .expect("helper output");
        assert!(out.stdout.contains("outlook-ok"), "stdout: {}", out.stdout);
    }

    #[cfg(windows)]
    #[test]
    fn a_timed_out_script_is_killed_and_reported() {
        let started = Instant::now();
        let result = run_script_ungated(
            "test-timeout",
            "Start-Sleep -Seconds 30",
            &[],
            Duration::from_millis(800),
        );
        match result {
            Err(OutlookRunError::Timeout(message)) => {
                assert!(message.contains("did not respond"), "message: {}", message);
            }
            other => panic!("expected a timeout, got {:?}", other),
        }
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "the helper was not killed promptly"
        );
    }
}
