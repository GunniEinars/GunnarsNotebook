/**
 * Launcher for scripts/check-ps1.ps1.
 *
 * `"lint:ps1": "powershell -File ..."` looked fine and failed the moment it ran from a shell
 * whose PATH lacked System32 (npm dispatches through cmd, which inherits whatever PATH the
 * caller had — Git Bash / MSYS environments routinely drop it). A lint gate that only works
 * from one shell is a gate that silently stops running, which is the exact failure mode this
 * whole check exists to prevent.
 *
 * Node is guaranteed present for an npm script, so resolve powershell.exe from %SystemRoot%
 * and spawn it explicitly.
 */

const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
const candidates = [
  join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  'pwsh.exe',
  'powershell.exe',
];

const exe = candidates.find((c) => c.includes('\\') ? existsSync(c) : true);
if (!exe) {
  console.error('[lint:ps1] Could not locate PowerShell. Checked:\n  ' + candidates.join('\n  '));
  process.exit(2);
}

const script = join(__dirname, 'check-ps1.ps1');
const res = spawnSync(exe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
  stdio: 'inherit',
});

if (res.error) {
  console.error(`[lint:ps1] Failed to run ${exe}: ${res.error.message}`);
  process.exit(2);
}
process.exit(res.status ?? 0);
