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
# gets one page of at most MaxItems meetings in
# (Start asc, EntryID asc, OriginalStart asc) order and, when more remain,
# `truncated: true` plus a continuation cursor
# (CursorStartMs + CursorEntryId + CursorOccurrenceStartMs). The caller pages until `complete: true`, so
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
    [long]$CursorOccurrenceStartMs = 0,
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

# Is (start, entryId, originalStart) strictly AFTER the continuation cursor?
# Order is (start asc, entryId asc, originalStart asc). The third component is
# REQUIRED: a recurring series gives every occurrence the SAME EntryID, and two
# moved exceptions can even share a current start, so a two-part cursor cannot
# page them apart.
function Test-AfterCursor($ms, $entryId, $occStartMs) {
    if (-not $script:HasCursor) { return $true }
    if ($ms -ne $script:CursorStartMs) { return ($ms -gt $script:CursorStartMs) }

    $idCmp = [System.String]::CompareOrdinal([string]$entryId, [string]$script:CursorEntryId)
    if ($idCmp -ne 0) { return ($idCmp -gt 0) }

    return ([int64]$occStartMs -gt [int64]$script:CursorOccurrenceStartMs)
}

# Read a value from a fixture row without assuming the property exists. Windows
# PowerShell 5.1 has no null-coalescing operator, so this stays explicit.
function Get-FixtureValue($row, [string]$name, $default) {
    $p = $row.PSObject.Properties[$name]
    if ($null -eq $p -or $null -eq $p.Value) { return $default }
    return $p.Value
}

function Get-RecurrenceState($appt) {
    try { return [int]$appt.RecurrenceState } catch { return -1 }
}

function Get-IsRecurring($appt) {
    try { return [bool]$appt.IsRecurring } catch { return $false }
}

# Resolve the ORIGINAL occurrence start for a recurrence exception.
#
# Outlook does not expose an original start on the occurrence itself. The
# documented source is Exception.OriginalDate on the series' Exceptions
# collection. We only accept it when exactly ONE exception matches this
# occurrence's current start, EntryID and subject; anything ambiguous is
# unverified, and every consumer fails closed on that.
function Get-OriginalOccurrenceStart($appt, [int]$recurrenceState, [int64]$startMs, [string]$entryId, [string]$subject) {
    if ($recurrenceState -eq 0 -or $recurrenceState -eq 2) {
        # Not recurring, or an unmodified occurrence: current start IS original.
        return [pscustomobject]@{ ms = $startMs; verified = $true }
    }
    if ($recurrenceState -ne 3) {
        return [pscustomobject]@{ ms = [int64]0; verified = $false }
    }

    $matches = New-Object System.Collections.ArrayList
    try {
        $pattern = $appt.GetRecurrencePattern()
        if ($null -ne $pattern) {
            $exceptions = $pattern.Exceptions
            foreach ($ex in $exceptions) {
                try {
                    if ([bool]$ex.Deleted) { continue }
                    $exAppt = $ex.AppointmentItem
                    if ($null -eq $exAppt) { continue }

                    $exEntryId = ''
                    try { $exEntryId = [string]$exAppt.EntryID } catch { $exEntryId = '' }
                    if ($entryId -and $exEntryId -and
                        ([System.String]::CompareOrdinal($exEntryId, $entryId) -ne 0)) { continue }

                    $exStart = [DateTimeOffset]$exAppt.Start
                    $exStartMs = $exStart.ToUnixTimeMilliseconds()
                    # Outlook can round to the minute; a wider window would match a
                    # different occurrence.
                    if ([Math]::Abs($exStartMs - $startMs) -gt 60000) { continue }

                    $exSubject = ''
                    try { $exSubject = [string]$exAppt.Subject } catch { $exSubject = '' }
                    if (-not [string]::Equals($exSubject, $subject, [System.StringComparison]::Ordinal)) { continue }

                    $original = [DateTimeOffset]$ex.OriginalDate
                    [void]$matches.Add($original.ToUnixTimeMilliseconds())
                } catch { }
            }
        }
    } catch { }

    $unique = @($matches | Sort-Object -Unique)
    if ($unique.Count -eq 1) {
        return [pscustomobject]@{ ms = [int64]$unique[0]; verified = $true }
    }
    return [pscustomobject]@{ ms = [int64]0; verified = $false }
}

# Fixture rows are already normalized; produce the same payload shape the COM
# path produces, including the occurrence fields. This is the ONE enrichment
# point for a fixture row, so a shared EntryID cannot overwrite a sibling.
function New-FixtureMeeting($row, $item) {
    $startAt = [int64]$item.ms
    $text = [string](Get-FixtureValue $row 'startText' '')
    if (-not $text) {
        $text = [DateTimeOffset]::FromUnixTimeMilliseconds($startAt).LocalDateTime.ToString('dd.MM.yyyy HH:mm', $Invariant)
    }
    $body = [string](Get-FixtureValue $row 'body' '')
    $body = ($body -replace "`r`n|`n|`r", ' ').Trim()
    if ($body.Length -gt $BodyChars) { $body = $body.Substring(0, $BodyChars) }

    return [pscustomobject]@{
        entryId               = [string](Get-FixtureValue $row 'entryId' '')
        globalId              = [string](Get-FixtureValue $row 'globalId' '')
        subject               = [string](Get-FixtureValue $row 'subject' '')
        startAt               = $startAt
        endAt                 = [int64](Get-FixtureValue $row 'endAt' $startAt)
        startText             = $text
        location              = [string](Get-FixtureValue $row 'location' '')
        organizerName         = [string](Get-FixtureValue $row 'organizerName' '')
        requiredAttendees     = [string](Get-FixtureValue $row 'requiredAttendees' '')
        body                  = $body
        isRecurring           = [bool](Get-FixtureValue $row 'isRecurring' $false)
        recurrenceState       = [int]$item.recurrenceState
        originalStartAt       = [int64]$item.occStartMs
        originalStartVerified = [bool]$item.occStartVerified
    }
}

# Build one meeting payload from the COM AppointmentItem stored in Pass 1.
# Reads the SAME occurrence fields computed there, so the payload cannot drift
# from the order/pagination decision.
function New-ComMeeting($appt, $item) {
    $start = $null
    try { $start = $appt.Start } catch { return $null }
    if ($null -eq $start) { return $null }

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

    $requiredAttendees = ''
    try { $requiredAttendees = [string]$appt.RequiredAttendees } catch { }

    $location = ''
    try { $location = [string]$appt.Location } catch { }

    $subject = ''
    try { $subject = [string]$appt.Subject } catch { }

    return [pscustomobject]@{
        entryId               = [string]$item.entryId
        globalId              = $globalId
        subject               = $subject
        # Use the ORDERING instant from Pass 1 so the payload, the page order and
        # the continuation cursor can never disagree if the item moved mid-read.
        startAt               = [int64]$item.ms
        endAt                 = [int64]([DateTimeOffset]$end).ToUnixTimeMilliseconds()
        startText             = ([DateTimeOffset]::FromUnixTimeMilliseconds([int64]$item.ms)).LocalDateTime.ToString('dd.MM.yyyy HH:mm', $Invariant)
        location              = $location
        organizerName         = $organizerName
        requiredAttendees     = $requiredAttendees
        body                  = $body
        isRecurring           = [bool]$item.isRecurring
        recurrenceState       = [int]$item.recurrenceState
        originalStartAt       = [int64]$item.occStartMs
        originalStartVerified = [bool]$item.occStartVerified
    }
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
    # --- Classic Outlook must ALREADY be running. This reader never starts it. --
    # The Rust caller serializes every Outlook read and kills a timed-out child;
    # this check makes the no-auto-start boundary explicit in the reader itself.
    $outlookProcs = @(Get-Process -Name OUTLOOK -ErrorAction SilentlyContinue)
    if ($outlookProcs.Count -eq 0) {
        Fail "Classic Outlook is not running. Open Outlook and try again; the calendar reader never starts it."
    }
    if ($outlookProcs.Count -gt 1) {
        Fail "Several Outlook instances are running ($($outlookProcs.Count)). Close all but one and try again."
    }
    $outlookProc = $outlookProcs[0]
    if (-not $outlookProc.Responding) {
        Fail "Outlook is not responding. Close any Outlook dialog or restart Outlook, then try again."
    }
    if ($outlookProc.MainWindowTitle -match 'Outlook Data File' -or $outlookProc.MainWindowTitle -match '^Opening - ') {
        Fail "Outlook is still opening or showing a warning ('$($outlookProc.MainWindowTitle)'). Wait for Outlook to finish, or restart it, then try again."
    }
}

try {
    $script:Scanned = 0
    $windowStartDate = [DateTimeOffset]::FromUnixTimeMilliseconds($script:WindowStart).LocalDateTime
    $windowEndDate = [DateTimeOffset]::FromUnixTimeMilliseconds($script:WindowEnd).LocalDateTime

    if (-not $FixturePath) {
        # GetActiveObject attaches to the RUNNING instance and never starts one.
        $outlook = $null
        try { $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { }
        if ($null -eq $outlook) { $outlook = New-Object -ComObject Outlook.Application }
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
    # A total order needs a distinct tuple. If two occurrences are identical in
    # all three provider fields, no cursor can page them apart; report the window
    # as not fully enumerable instead of silently dropping one.
    $seenOrder = New-Object 'System.Collections.Generic.HashSet[string]'
    $windowCount = 0
    $skippedPrivate = 0
    $skippedNoId = 0
    $truncated = $false
    $incomplete = $false
    $incompleteReason = ''
    $reachedEnd = $false

    function Close-CurrentGroup {
        if ($null -eq $script:Current) { return }
        $items = @($script:Current.items)
        if ($items.Count -gt 1) {
            $cmp = [System.Comparison[object]]{
                param($x, $y)
                $idCmp = [System.String]::CompareOrdinal([string]$x.entryId, [string]$y.entryId)
                if ($idCmp -ne 0) { return $idCmp }
                return ([int64]$x.occStartMs).CompareTo([int64]$y.occStartMs)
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

            $startAt = [int64](Get-FixtureValue $row 'startAt' 0)
            $entryId = [string](Get-FixtureValue $row 'entryId' '')
            $isRecurring = [bool](Get-FixtureValue $row 'isRecurring' $false)
            $rsRaw = Get-FixtureValue $row 'recurrenceState' $null
            $recurrenceState = if ($null -ne $rsRaw) { [int]$rsRaw } elseif ($isRecurring) { -1 } else { 0 }

            $origRaw = Get-FixtureValue $row 'originalStartAt' $null
            $origVerifiedRaw = Get-FixtureValue $row 'originalStartVerified' $null
            if ($null -ne $origRaw -and [int64]$origRaw -gt 0) {
                $occStartMs = [int64]$origRaw
                $occStartVerified = if ($null -ne $origVerifiedRaw) { [bool]$origVerifiedRaw } else { $true }
            } elseif ($recurrenceState -eq 0 -or $recurrenceState -eq 2) {
                $occStartMs = $startAt
                $occStartVerified = $true
            } else {
                $occStartMs = [int64]0
                $occStartVerified = $false
            }

            [void]$walk.Add([pscustomobject]@{
                ms               = $startAt
                entryId          = $entryId
                occStartMs       = $occStartMs
                occStartVerified = $occStartVerified
                recurrenceState  = $recurrenceState
                isRecurring      = $isRecurring
                sens             = [int](Get-FixtureValue $row 'sensitivity' 0)
                row              = $row
            })
        }
        # Earliest first; equal start times are contiguous and are re-sorted by
        # (id, originalStart) inside Close-CurrentGroup.
        $walkArr = @($walk | Sort-Object -Property @{ Expression = { $_.ms }; Descending = $false })

        foreach ($item in $walkArr) {
            $script:Scanned++
            if ($script:Scanned -gt $MaxScan) { $incomplete = $true; $incompleteReason = 'the reader hit MaxScan before enumerating the whole window'; break }
            if ($item.ms -lt $script:WindowStart -or $item.ms -gt $script:WindowEnd) { continue }
            $windowCount++
            if ($item.sens -eq $SENSITIVITY_PRIVATE -or $item.sens -eq $SENSITIVITY_CONFIDENTIAL) { $skippedPrivate++; continue }
            if ([string]::IsNullOrEmpty($item.entryId)) { $skippedNoId++; continue }
            if (-not (Test-AfterCursor $item.ms $item.entryId $item.occStartMs)) { continue }

            $tuple = "$($item.ms)|$($item.entryId)|$($item.occStartMs)"
            if (-not $seenOrder.Add($tuple)) {
                $incomplete = $true
                $incompleteReason = 'two occurrences share the same start, EntryID and original start, so the provider does not distinguish them'
                break
            }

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
            if ($script:Scanned -gt $MaxScan) { $incomplete = $true; $incompleteReason = 'the reader hit MaxScan before enumerating the whole window'; break }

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

            $subject = ''
            try { $subject = [string]$appt.Subject } catch { $subject = '' }

            $isRecurring = Get-IsRecurring $appt
            $recurrenceState = Get-RecurrenceState $appt
            if ($recurrenceState -lt 0 -and -not $isRecurring) { $recurrenceState = 0 }

            $original = Get-OriginalOccurrenceStart $appt $recurrenceState $ms $entryId $subject
            $occStartMs = [int64]$original.ms
            $occStartVerified = [bool]$original.verified

            if (-not (Test-AfterCursor $ms $entryId $occStartMs)) { continue }

            $tuple = "$ms|$entryId|$occStartMs"
            if (-not $seenOrder.Add($tuple)) {
                $incomplete = $true
                $incompleteReason = 'two occurrences share the same start, EntryID and original start, so the provider does not distinguish them'
                break
            }

            if ($null -ne $script:Current -and $script:Current.ms -ne $ms) {
                Close-CurrentGroup
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
            }
            if ($null -eq $script:Current) {
                if ($script:Accumulated -ge $MaxItems) { $truncated = $true; break }
                $script:Current = [pscustomobject]@{ ms = $ms; items = (New-Object System.Collections.ArrayList) }
            }
            [void]$script:Current.items.Add([pscustomobject]@{
                ms               = $ms
                entryId          = $entryId
                occStartMs       = $occStartMs
                occStartVerified = $occStartVerified
                recurrenceState  = $recurrenceState
                isRecurring      = $isRecurring
                row              = $appt
            })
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

    if ($page.Count -gt 0) {
        # Enrich each PAGE ITEM, never a dictionary keyed by EntryID. Three
        # occurrences of one recurring series share an EntryID, so a map keyed by
        # it made every sibling receive the first/last occurrence's start and
        # payload. Each item here still carries its own row and occurrence fields
        # from Pass 1.
        foreach ($t in $page) {
            $meeting = $null
            if ($FixturePath) {
                if ($null -eq $t.row) { $truncated = $true; break }
                $meeting = New-FixtureMeeting $t.row $t
            } else {
                if ($null -eq $t.row) { $truncated = $true; break }
                $meeting = New-ComMeeting $t.row $t
            }
            if ($null -eq $meeting) { $truncated = $true; break }
            [void]$meetings.Add($meeting)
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
    $cursorOutOccurrenceStartMs = [int64]0
    $cursorOutId = ''
    if ($truncated -and $returned.Count -gt 0) {
        $last = $returned[$returned.Count - 1]
        $cursorOutMs = [int64]$last.ms
        $cursorOutOccurrenceStartMs = [int64]$last.occStartMs
        $cursorOutId = [string]$last.entryId
    }

    Write-Result ([pscustomobject]@{
        ok                       = $true
        startedOutlook           = $startedByUs
        daysAhead                = $DaysAhead
        windowStartMs            = [int64]$script:WindowStart
        windowEndMs              = [int64]$script:WindowEnd
        scanned                  = $script:Scanned
        windowCount              = $windowCount
        skippedPrivate           = $skippedPrivate
        skippedNoId              = $skippedNoId
        count                    = $meetings.Count
        truncated                = [bool]$truncated
        incomplete               = [bool]$incomplete
        incompleteReason         = [string]$incompleteReason
        complete                 = [bool]$complete
        cursorStartMs            = [int64]$cursorOutMs
        cursorOccurrenceStartMs  = [int64]$cursorOutOccurrenceStartMs
        cursorEntryId            = [string]$cursorOutId
        oldestMs                 = [int64]$oldestMs
        newestMs                 = [int64]$newestMs
        meetings                 = $meetings
    })
}
catch {
    Fail ("Could not read the Outlook calendar: " + $_.Exception.Message)
}
