# Investigation brief: Windows Defender vs GunnarsNotebook

**Prepared for:** senior developer
**Date:** 2026-08-06
**Machine:** Verkís-managed Windows 11 Enterprise laptop, user `goe`, non-admin,
Defender Tamper Protection **on** (exclusions cannot be set locally)

---

## Why you are being asked

A sibling Rust application on this same machine (ZeroClaw, a Tauri-adjacent
Rust binary) was quarantined by Defender **four times in one working day**. In
the same period Defender also flagged one GunnarsNotebook build artifact. The
user sees Windows Security warnings while GunnarsNotebook is open and wants a
reasoned answer to: **is GunnarsNotebook at risk, and does anything need to
change?**

Please verify the claims below rather than taking them on trust. They were
gathered by an assistant, not by you.

## Observed evidence

Full Defender detection list for the last 48 hours on this machine:

```
06.08 08:00:22  C:\Users\goe\zeroclaw\zeroclaw.exe  (+ running process pid 28068)
06.08 08:00:35  C:\Users\goe\zeroclaw\zeroclaw.exe
06.08 08:41:13  C:\Users\goe\zeroclaw\zeroclaw.exe
06.08 08:42:38  C:\Users\goe\zeroclaw-source\target\release\zeroclaw.exe
06.08 12:43:21  C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\debug\build\
                  selectors-36921e46d01969bd\build_script_build-36921e46d01969bd.exe
06.08 13:37:14  C:\Users\goe\zeroclaw\zeroclaw.exe  (+ running process pid 12968)
06.08 13:37:57  C:\Users\goe\zeroclaw\zeroclaw.exe
06.08 13:38:19  C:\Users\goe\zeroclaw-source\target\release\zeroclaw.exe
06.08 14:36:29  C:\Users\goe\zeroclaw\zeroclaw.exe  (+ running process pid 26688)
06.08 14:36:58  C:\Users\goe\zeroclaw\zeroclaw.exe
06.08 14:38:36  C:\Users\goe\zeroclaw-source\target\release\zeroclaw.exe
```

Threat names seen: `Trojan:Win32/Wacatac.B!ml`, `Trojan:Win32/Wacatac.C!ml`.

**Exactly one hit relates to GunnarsNotebook, and it is NOT the application.**
It is `build_script_build-*.exe` under `target\debug\build\` — a Cargo build
script, produced and executed during compilation of the `selectors` crate.

**`gunnars-notebook.exe` itself has never been flagged.** Current release binary:
`src-tauri\target\release\gunnars-notebook.exe`, 20.1 MB, last written
**2026-06-02** — roughly two months old.

## Working hypothesis (please challenge it)

The `!ml` suffix indicates a machine-learning heuristic, not a signature match.
On the ZeroClaw side the pattern was consistent with **file prevalence** being
the dominant signal:

- The official ZeroClaw release binary is **also unsigned** and is never
  flagged — so Authenticode signing is not the differentiator.
- Locally compiled binaries are globally unique (prevalence = 1), freshly
  created, unsigned, and spawn processes / open sockets. That is a textbook
  Wacatac profile.
- Detection latency shrank across the day (≈3 h → ≈45 min → ≈15 min), which is
  consistent with a cloud reputation verdict propagating, not an on-write scan.
- **Every rebuild resets prevalence to zero**, so rebuilding is not a remedy.

If that hypothesis holds, GunnarsNotebook's exposure is **not the running app
today** but **the next time it is rebuilt**: a fresh `gunnars-notebook.exe` would
have the same zero-prevalence profile that got ZeroClaw quarantined repeatedly.
The two-month-old binary has simply aged into local trust.

## What to test and reason about

1. **Confirm or refute the prevalence hypothesis.** Is there a better
   explanation for why a 2026-06-02 binary survives while same-day Rust builds
   are quarantined within minutes?

2. **Rebuild `gunnars-notebook.exe` and watch it.** Does a freshly built release
   binary get flagged within hours? This is the decisive experiment. Do it when
   the user can tolerate the app being unavailable.

3. **Is the build itself at risk?** The 12:43 detection was a build script.
   Quarantining build artifacts mid-compile can produce confusing, non-obvious
   build failures. Check whether any recent build errors correlate.

4. **Assess the Tauri sidecar/updater path.** If the app ships or downloads
   binaries at runtime, those are also fresh, unsigned and low-prevalence.

5. **Judge whether code signing is worth it here.** Note the counter-evidence:
   the unsigned official ZeroClaw binary is not flagged. A self-signed
   certificate cannot be added to Trusted Root without admin on this machine.
   Would an organisational signing certificate actually change the ML verdict,
   or only build reputation slowly over time?

6. **Recommend the smallest durable fix.** Candidates: a Defender path exclusion
   from Verkís IT for the build tree and install location; submitting the
   binaries to Microsoft as false positives
   (https://www.microsoft.com/en-us/wdsi/filesubmission); organisational code
   signing; or CI-built artifacts that accumulate prevalence.

## Constraints to respect

- The user is **not a local administrator** and Tamper Protection is enabled,
  so Defender exclusions require Verkís IT.
- Do not disable real-time protection or Tamper Protection as a workaround.
- The machine is corporate-managed; assume security telemetry is visible to IT.
  Prefer requesting an exclusion over silently allowing detections.

## One immediate observation, unrelated to the malware question

**GunnarsNotebook is not running right now** — nothing is listening on
`127.0.0.1:9001`. It was responding earlier today. Worth establishing whether it
exited on its own, was closed, or was stopped by something, because the user's
assistant depends on that port for project data and task capture.
