# outlook_calendar.ps1 - read upcoming Outlook meetings and emit JSON for Atlas.
#
# The companion to outlook_inbox.ps1: that one looks BACKWARD at mail that has
# already arrived, this one looks FORWARD at meetings already on the calendar,
# so Atlas can notice a project meeting before it happens rather than only
# hearing about it afterward in the minutes.
#
# Emits a single JSON object on stdout:
#   { "ok": true, "count": 2, "complete": true, "meetings": [ ... ] }
# or, on any failure:
#   { "ok": false, "reason": "<why, in plain words>" }
#
# It NEVER writes to the calendar: no create, no move, no delete, no response.
# Reading is safe to retry; anything else needs a human decision.
#
# ---------------------------------------------------------------------------
# PAGING - a result cap must never hide a meeting
# ---------------------------------------------------------------------------
# A forward window (now -> now + DaysAhead) is re-read on every poll, so a
# truncated read is retried rather than lost. It is still reported: the caller
# gets one page of at most MaxItems meetings in (Start asc, EntryID asc) order
# and, when more remain, `truncated: true` plus a continuation cursor
# (CursorStartMs + CursorEntryId). The caller pages until `complete: true`, so
# one poll covers the WHOLE window - including the case of many meetings at the
# same start time, where a timestamp-only page boundary would skip the rest of
# the tie group forever. `incomplete: true` means the enumeration hit MaxScan
# and the window could not be fully enumerated - a cap is never silent.
#
# Traps this inherits or adds on top of outlook_inbox.ps1's three:
#
#  1. CLASSIC vs NEW OUTLOOK, and LOCALE for date formatting - identical
#     reasoning to outlook_inbox.ps1, not repeated here.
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
#     returns by design here, not by accident. The verified failure direction is
#     OVER-return; the re-check makes extra items harmless. An under-return
#     would have to recur on every poll to hide a meeting permanently, because
#     this window has no advancing cursor.
#
#  4. PRIVATE MEETINGS. A meeting the user marked Private (or Confidential)
#     must never be read, matched to a project, or logged anywhere - skipped
#     before it is even added to the output, not filtered downstream. Skipped
#     members never consume a page slot, so they cannot shift the cursor.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File outlook_calendar.ps1 [-DaysAhead 14] [-MaxItems 50]
#   powershell -ExecutionPolicy Bypass -File outlook_calendar.ps1 -CursorStartMs <ms> -CursorEntryId <id>
#
# Test seam: -FixturePath <json> reads meetings from a JSON file instead of
# Outlook (the app never passes it). The paging logic under it is the real one.

param(
    [int]$DaysAhead = 14,
    [int]$MaxItems  = 50,
    [long]$WindowStartMs = 0,
    [long]$WindowEndMs = 0,
    [long]$CursorStartMs = 0,
    [string]$CursorEntryId = '',
    [int]$BodyChars = 800,
    [int]$MaxScan = 5000,
    [string]$FixturePath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Invariant = [System.Globalization.CultureInfo]::InvariantCulture

# olSensitivity: 0 Normal, 1 Personal, 2 Private, 3 Confidential.
$SENSITIVITY_PRIVATE = 2
$SENSITIVITY_CONFIDENTIAL = 3

function Write-Result($obj) {
    $obj | ConvertTo-Json -Depth 6 -Compress
}

function Fail($reason) {
    Write-Result ([pscustomobject]@{ ok = $false; reason = $reason })
    exit 0   # exit 0 so the caller reads the JSON rather than a process error
}

# --- Resolve the window --------------------------------------------------------
$resolvedStart = if ($WindowStartMs -gt 0) { $WindowStartMs } else { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
$script:WindowStart = $resolvedStart
$script:WindowEnd = if ($WindowEndMs -gt 0) { $WindowEndMs } else { $resolvedStart + ([int64]$DaysAhead * 86400000) }
$script:HasCursor = ($CursorStartMs -gt 0)

# Is (start, entryId) strictly AFTER the continuation cursor? Order is
# (start asc, entryId asc), so "after" means a later start, or the same start
# with a larger ordinal id.
function Test-AfterCursor($ms, $entryId) {
    if (-not $script:HasCursor) { return $true }
    if ($ms -gt $script:CursorStartMs) { return $true }
    if ($ms -eq $script:CursorStartMs) {
        return ([System.String]::CompareOrdinal([string]$entryId, [string]$script:CursorEntryId) -gt 0)
    }
    return $false
}

$startedByUs = $false
$fixtureRows = @()
$script:ApptItems = $null

if ($FixturePath) {
    # Test seam: an array of normalized meeting objects. ConvertFrom-Json on a
    # JSON array hands back the array as ONE pipeline object, so it is unpacked
    # explicitly rather than trusted to `@(...)`.
    $raw = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8
    if ($raw -and $raw.Trim().Length -gt 0) {
        $parsed = $raw | ConvertFrom-Json
        foreach ($r in $parsed) { $fixtureRows += $r }
    }
} else {
    # --- Ensure classic Outlook is up, bounded so we never hang the caller ----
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
}

try {
    $script:Scanned = 0
    $windowStartDate = [DateTimeOffset]::FromUnixTimeMilliseconds($script:WindowStart).LocalDateTime
    $windowEndDate = [DateTimeOffset]::FromUnixTimeMilliseconds($script:WindowEnd).LocalDateTime

    if (-not $FixturePath) {
        $outlook = New-Object -ComObject Outlook.Application
        $ns = $outlook.GetNamespace('MAPI')
        $calendar = $ns.GetDefaultFolder(9)     # 9 = olFolderCalendar

        $items = $calendar.Items
        # Order matters: IncludeRecurrences + Sort MUST happen before Restrict, or
        # a recurring series yields only its master with no real occurrence dates.
        $items.IncludeRecurrences = $true
        $items.Sort('[Start]')

        $startStr = $windowStartDate.ToString('MM/dd/yyyy HH:mm', $Invariant)
        $endStr = $windowEndDate.ToString('MM/dd/yyyy HH:mm', $Invariant)
        $script:ApptItems = $items.Restrict("[Start] >= '$startStr' AND [Start] <= '$endStr'")
    }

    # -- Pass 1: buffer the earliest page as whole start-time groups ----------
    # `groups` holds closed runs of equal Start, earliest first, each sorted by
    # EntryID ascending. The walk stops once `accumulated` reaches a full page
    # AND one more qualifying meeting proves there is a remainder (truncated),
    # or at the window end.
    $script:Groups = New-Object System.Collections.ArrayList
    $script:Current = $null
    $script:Accumulated = 0
    $windowCount = 0
    $skippedPrivate = 0
    $skippedNoId = 0
    $truncated = $false
    $incomplete = $false
    $reachedEnd = $false

    function Close-CurrentGroup {
        if ($null -eq $script:Current) { return }
        $items = @($script:Current.items)
        if ($items.Count -gt 1) {
            $cmp = [System.Comparison[object]]{
                param($x, $y)
                return ([System.String]::CompareOrdinal([string]$x.entryId, [string]$y.entryId))
            }
            [Array]::Sort($items, $cmp)
        }
        $script:Current.items = $items
        [void]$script:Groups.Add($script:Current)
        $script:Accumulated += $items.Count
        $script:Current = $null
    }

    if ($FixturePath) {
        $walk = New-Object System.Collections.ArrayList
        foreach ($row in $fixtureRows) {
            if ($null -eq $row) { continue }
            [void]$walk.Add([pscustomobject]@{
                ms      = [int64]$row.startAt
                entryId = [string]$row.entryId
                sens    = if ($null -ne $row.sensitivity) { [int]$row.sensitivity } else { 0 }
                row     = $row
            })
        }
        # Earliest first; equal start times are contiguous and are re-sorted by
        # id inside Close-CurrentGroup.
        $walkArr = @($walk | Sort-Object -Property @{ Expression = { $_.ms }; Descending = $false })

        foreach ($item in $walkArr) {
            $script:Scanned++
            if ($script:Scanned -gt $MaxScan) { $incomplete = $true; break }
            if ($item.ms -lt $script:WindowStart -or $item.ms -gt $script:WindowEnd) { continue }
            $windowCount++
            if ($item.sens -eq $SENSITIVITY_PRIVATE -or $item.sens -eq $SENSITIVITY_CONFIDENTIAL) { $skippedPrivate++; continue }
            if ([string]::IsNullOrEmpty($item.entryId)) { $skippedNoId++; continue }
            if (-not (Test-AfterCursor $item.ms $item.entryId)) { continue }

            if ($null -ne $script:Current -and $script:Current.ms -ne $item.ms) {
                Close-CurrentGroup
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
            }
            if ($null -eq $script:Current) {
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
                $script:Current = [pscustomobject]@{ ms = $item.ms; items = (New-Object System.Collections.ArrayList) }
            }
            [void]$script:Current.items.Add($item)
        }
    } else {
        foreach ($appt in $script:ApptItems) {
            $script:Scanned++
            if ($script:Scanned -gt $MaxScan) { $incomplete = $true; break }

            $start = $null
            try { $start = $appt.Start } catch { continue }
            if (-not $start) { continue }
            $ms = [int64]([DateTimeOffset]$start).ToUnixTimeMilliseconds()

            # Restrict() is treated as a hint, not ground truth - re-check for real.
            if ($ms -lt $script:WindowStart -or $ms -gt $script:WindowEnd) { continue }
            $windowCount++

            $sensitivity = 0
            try { $sensitivity = [int]$appt.Sensitivity } catch { $sensitivity = 0 }
            if ($sensitivity -eq $SENSITIVITY_PRIVATE -or $sensitivity -eq $SENSITIVITY_CONFIDENTIAL) { $skippedPrivate++; continue }

            $entryId = ''
            try { $entryId = [string]$appt.EntryID } catch { $entryId = '' }
            if ([string]::IsNullOrEmpty($entryId)) { $skippedNoId++; continue }

            if (-not (Test-AfterCursor $ms $entryId)) { continue }

            if ($null -ne $script:Current -and $script:Current.ms -ne $ms) {
                Close-CurrentGroup
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
            }
            if ($null -eq $script:Current) {
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
                $script:Current = [pscustomobject]@{ ms = $ms; items = (New-Object System.Collections.ArrayList) }
            }
            [void]$script:Current.items.Add([pscustomobject]@{ ms = $ms; entryId = $entryId; row = $appt })
        }
    }

    if (-not $truncated -and -not $incomplete) {
        Close-CurrentGroup
        $reachedEnd = $true
    }
    if ($script:Accumulated -gt $MaxItems) { $truncated = $true }
    $complete = ($reachedEnd -and -not $incomplete -and -not $truncated)

    # -- Cut the page from the buffered groups, earliest first ----------------
    $page = New-Object System.Collections.ArrayList
    foreach ($group in $script:Groups) {
        foreach ($t in $group.items) {
            if ($page.Count -ge $MaxItems) { break }
            [void]$page.Add($t)
        }
        if ($page.Count -ge $MaxItems) { break }
    }

    # -- Pass 2: enrich the page with the full meeting payload ----------------
    $meetings = New-Object System.Collections.ArrayList
    $returned = New-Object System.Collections.ArrayList
    $newestMs = [int64]0
    $oldestMs = [int64]0

    if ($page.Count -gt 0 -and $FixturePath) {
        foreach ($t in $page) {
            $row = $t.row
            if ($null -eq $row) { $truncated = $true; break }
            [void]$meetings.Add($row)
            [void]$returned.Add($t)
        }
    } elseif ($page.Count -gt 0) {
        $wanted = New-Object 'System.Collections.Generic.HashSet[string]'
        foreach ($t in $page) { [void]$wanted.Add([string]$t.entryId) }
        $byId = @{}
        foreach ($appt in $script:ApptItems) {
            if ($wanted.Count -eq 0) { break }
            $entryId = ''
            try { $entryId = [string]$appt.EntryID } catch { continue }
            if (-not $wanted.Contains($entryId)) { continue }

            $start = $null
            try { $start = $appt.Start } catch { continue }
            if (-not $start) { continue }

            $end = $start
            try { $end = $appt.End } catch { }

            $body = ''
            try { $body = [string]$appt.Body } catch { $body = '' }
            $body = ($body -replace "`r`n|`n|`r", ' ').Trim()
            if ($body.Length -gt $BodyChars) { $body = $body.Substring(0, $BodyChars) }

            $organizerName = ''
            try { $organizerName = [string]$appt.Organizer } catch { }

            $globalId = ''
            try { $globalId = [string]$appt.GlobalAppointmentID } catch { }

            $isRecurring = $false
            try { $isRecurring = [bool]$appt.IsRecurring } catch { }

            $requiredAttendees = ''
            try { $requiredAttendees = [string]$appt.RequiredAttendees } catch { }

            $byId[$entryId] = [pscustomobject]@{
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
            [void]$wanted.Remove($entryId)
        }

        # Emit in page order. If a meeting cannot be enriched, drop it and every
        # meeting after it and keep `truncated` true, so the continuation cursor
        # can never step over a row that was not actually returned.
        foreach ($t in $page) {
            if (-not $byId.ContainsKey([string]$t.entryId)) { $truncated = $true; break }
            [void]$meetings.Add($byId[[string]$t.entryId])
            [void]$returned.Add($t)
        }
    }

    # Recompute AFTER Pass 2. Enrichment drops a meeting (and every one after it)
    # when the payload cannot be read, setting `truncated` - but `complete` was
    # computed before this pass, so the output could say "complete:true,
    # truncated:true" and the caller, which trusts `complete` first, would treat
    # the window as fully covered and never re-read the dropped meeting. The
    # inbox script declares this property for the same reason.
    $complete = ($reachedEnd -and -not $incomplete -and -not $truncated)

    if ($returned.Count -gt 0) {
        $oldestMs = [int64]$returned[0].ms
        $newestMs = [int64]$returned[$returned.Count - 1].ms
    }

    # The continuation cursor is the LAST RETURNED meeting: everything at or
    # before it in the (start asc, id asc) order is covered by this chain.
    $cursorOutMs = [int64]0
    $cursorOutId = ''
    if ($truncated -and $returned.Count -gt 0) {
        $last = $returned[$returned.Count - 1]
        $cursorOutMs = [int64]$last.ms
        $cursorOutId = [string]$last.entryId
    }

    Write-Result ([pscustomobject]@{
        ok             = $true
        startedOutlook = $startedByUs
        daysAhead      = $DaysAhead
        windowStartMs  = [int64]$script:WindowStart
        windowEndMs    = [int64]$script:WindowEnd
        scanned        = $script:Scanned
        windowCount    = $windowCount
        skippedPrivate = $skippedPrivate
        skippedNoId    = $skippedNoId
        count          = $meetings.Count
        truncated      = [bool]$truncated
        incomplete     = [bool]$incomplete
        complete       = [bool]$complete
        cursorStartMs  = [int64]$cursorOutMs
        cursorEntryId  = [string]$cursorOutId
        oldestMs       = [int64]$oldestMs
        newestMs       = [int64]$newestMs
        meetings       = $meetings
    })
}
catch {
    Fail ("Could not read the Outlook calendar: " + $_.Exception.Message)
}
