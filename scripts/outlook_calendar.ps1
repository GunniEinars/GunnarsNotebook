# outlook_calendar.ps1 - read upcoming Outlook meetings and emit JSON for Atlas.
#
# The companion to outlook_inbox.ps1: that one looks BACKWARD at mail that has
# already arrived, this one looks FORWARD at meetings already on the calendar,
# so Atlas can notice a project meeting before it happens rather than only
# hearing about it afterward in the minutes.
#
# Emits a single JSON object on stdout:
#   { "ok": true, "count": 2, "meetings": [ ... ] }
# or, on any failure:
#   { "ok": false, "reason": "<why, in plain words>" }
#
# It NEVER writes to the calendar: no create, no move, no delete, no response.
# Reading is safe to retry; anything else needs a human decision.
#
# Traps this inherits or adds on top of outlook_inbox.ps1's three:
#
#  1. CLASSIC vs NEW OUTLOOK, and LOCALE for InvariantCulture date formatting -
#     identical reasoning to outlook_inbox.ps1, not repeated here.
#
#  2. RECURRING MEETINGS. By default the Items collection returns only the
#     recurring SERIES MASTER, with no real occurrence dates at all. You must
#     set IncludeRecurrences = $true and Sort by [Start] BEFORE reading
#     anything, or a weekly coordination meeting never appears in the output.
#
#  3. Restrict() WAS FOUND UNRELIABLE ON THIS MAILBOX for mail
#     (outlook_inbox.ps1). VERIFIED against this live calendar too (2026-09-02,
#     14-day window): Restrict() returned ~200 candidate items for a window
#     that genuinely held 10 real meetings - a wide over-return, same failure
#     mode as the mail folder. This script treats a date-range Restrict() as a
#     coarse pre-filter only, never as ground truth - every returned item's
#     own Start property is re-checked against the requested window before
#     being trusted, and that re-check is what actually narrowed 200 down to
#     the correct 10. Recurring meetings expanded correctly (a weekly series
#     appeared on each real occurrence date, not just its master). Do not
#     remove the re-check or trust Restrict()'s item set directly - it over-
#     returns by design here, not by accident.
#
#  4. PRIVATE MEETINGS. A meeting the user marked Private (or Confidential)
#     must never be read, matched to a project, or logged anywhere - skipped
#     before it is even added to the output, not filtered downstream.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File outlook_calendar.ps1 [-DaysAhead 14] [-MaxItems 50]

param(
    [int]$DaysAhead = 14,
    [int]$MaxItems  = 50,
    [int]$BodyChars = 800
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Invariant = [System.Globalization.CultureInfo]::InvariantCulture

function Write-Result($obj) {
    $obj | ConvertTo-Json -Depth 6 -Compress
}

function Fail($reason) {
    Write-Result ([pscustomobject]@{ ok = $false; reason = $reason })
    exit 0   # exit 0 so the caller reads the JSON rather than a process error
}

# olSensitivity: 0 Normal, 1 Personal, 2 Private, 3 Confidential.
$SENSITIVITY_PRIVATE = 2
$SENSITIVITY_CONFIDENTIAL = 3

# --- Ensure classic Outlook is up, bounded so we never hang the caller --------
$startedByUs = $false
if (-not (Get-Process -Name OUTLOOK -ErrorAction SilentlyContinue)) {
    $exe = (Get-Command outlook.exe -ErrorAction SilentlyContinue).Source
    if (-not $exe) {
        foreach ($c in @(
            "$env:ProgramFiles\Microsoft Office\root\Office16\OUTLOOK.EXE",
            "${env:ProgramFiles(x86)}\Microsoft Office\root\Office16\OUTLOOK.EXE"
        )) { if (Test-Path $c) { $exe = $c; break } }
    }
    if (-not $exe) {
        Fail "Classic Outlook is not installed on this machine. The mail API only exists there - new Outlook has no COM interface."
    }

    Start-Process -FilePath $exe -ArgumentList '/recycle' -WindowStyle Minimized | Out-Null
    $startedByUs = $true

    $deadline = (Get-Date).AddSeconds(30)
    $up = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 750
        $p = Get-Process -Name OUTLOOK -ErrorAction SilentlyContinue
        if ($p -and $p.Responding) { Start-Sleep -Seconds 2; $up = $true; break }
    }
    if (-not $up) {
        Fail "Outlook did not finish starting within 30 seconds, so the calendar could not be read."
    }
}

# --- Read ---------------------------------------------------------------------
try {
    $outlook = New-Object -ComObject Outlook.Application
    $ns       = $outlook.GetNamespace('MAPI')
    $calendar = $ns.GetDefaultFolder(9)     # 9 = olFolderCalendar

    $windowStart = Get-Date
    $windowEnd   = $windowStart.AddDays($DaysAhead)

    $items = $calendar.Items
    # Order matters: IncludeRecurrences + Sort MUST happen before Restrict, or
    # a recurring series yields only its master with no real occurrence dates.
    $items.IncludeRecurrences = $true
    $items.Sort('[Start]')

    $startStr = $windowStart.ToString('MM/dd/yyyy HH:mm', $Invariant)
    $endStr   = $windowEnd.ToString('MM/dd/yyyy HH:mm', $Invariant)
    $restricted = $items.Restrict("[Start] >= '$startStr' AND [Start] <= '$endStr'")

    $meetings = @()
    $scanned  = 0

    foreach ($appt in $restricted) {
        if ($meetings.Count -ge $MaxItems) { break }
        $scanned++
        if ($scanned -gt 500) { break }    # safety bound, same as outlook_inbox.ps1

        $start = $null
        try { $start = $appt.Start } catch { continue }
        if (-not $start) { continue }

        # Restrict() is treated as a hint, not ground truth - re-check for real.
        if ($start -lt $windowStart -or $start -gt $windowEnd) { continue }

        $sensitivity = 0
        try { $sensitivity = [int]$appt.Sensitivity } catch { $sensitivity = 0 }
        if ($sensitivity -eq $SENSITIVITY_PRIVATE -or $sensitivity -eq $SENSITIVITY_CONFIDENTIAL) { continue }

        $end = $start
        try { $end = $appt.End } catch { }

        $body = ''
        try { $body = [string]$appt.Body } catch { $body = '' }
        $body = ($body -replace "`r`n|`n|`r", ' ').Trim()
        if ($body.Length -gt $BodyChars) { $body = $body.Substring(0, $BodyChars) }

        $organizerName = ''
        try { $organizerName = [string]$appt.Organizer } catch { }

        $entryId = ''
        try { $entryId = [string]$appt.EntryID } catch { }

        $globalId = ''
        try { $globalId = [string]$appt.GlobalAppointmentID } catch { }

        $isRecurring = $false
        try { $isRecurring = [bool]$appt.IsRecurring } catch { }

        $requiredAttendees = ''
        try { $requiredAttendees = [string]$appt.RequiredAttendees } catch { }

        $meetings += [pscustomobject]@{
            entryId           = $entryId
            globalId          = $globalId
            subject           = [string]$appt.Subject
            startAt           = [int64]([DateTimeOffset]$start).ToUnixTimeMilliseconds()
            endAt             = [int64]([DateTimeOffset]$end).ToUnixTimeMilliseconds()
            startText         = $start.ToString('dd.MM.yyyy HH:mm', $Invariant)
            location          = [string]$appt.Location
            organizerName     = $organizerName
            requiredAttendees = $requiredAttendees
            body              = $body
            isRecurring       = $isRecurring
        }
    }

    Write-Result ([pscustomobject]@{
        ok             = $true
        startedOutlook = $startedByUs
        daysAhead      = $DaysAhead
        scanned        = $scanned
        count          = $meetings.Count
        meetings       = $meetings
    })
}
catch {
    Fail ("Could not read the Outlook calendar: " + $_.Exception.Message)
}
