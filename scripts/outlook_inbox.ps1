# outlook_inbox.ps1 - read Outlook mail and emit JSON for Atlas.
#
# Gives the app a SENSE. Until now the only way information entered Gunnars
# Notebook was a human typing or pasting it, so Atlas could reason beautifully
# about a project and learn nothing on its own. This is the inbound half.
#
# Emits a single JSON object on stdout:
#   { "ok": true, "count": 2, "complete": true, "messages": [ ... ] }
# or, on any failure:
#   { "ok": false, "reason": "<why, in plain words>" }
#
# It NEVER writes to the mailbox: no send, no move, no delete, no mark-as-read.
# Reading is safe to retry; anything else needs a human decision.
#
# ---------------------------------------------------------------------------
# LOSSLESS PAGING - the reader cap must never silently skip mail
# ---------------------------------------------------------------------------
# The caller reads a WINDOW [SinceMs, UntilMs] (both inclusive) and gets one
# PAGE of at most MaxItems messages, newest first. The window is never silently
# truncated: when more qualifying messages exist after the returned page, the
# output says `truncated: true` and carries a continuation cursor
# (CursorTimeMs + CursorEntryId) for the caller's next call. When a call reports
# `complete: true`, EVERY message in the window that the source could enumerate
# is either in this page or in an earlier page of the same chain.
#
# Ordering is (ReceivedTime desc, EntryID desc) - a TOTAL order, because
# pagination on a timestamp alone loses mail when more than MaxItems messages
# share one timestamp (a digest hour, a mailbox replay). A run of equal
# timestamps is buffered whole and sorted by EntryID before the page is cut, so
# no member of the run can be skipped, whatever the provider's tie order is.
#
# `incomplete: true` means the enumeration itself hit the MaxScan bound and the
# window could NOT be fully enumerated. The caller must not advance its safe
# cursor on such a batch. A cap is always reported, never silent.
#
# The walk stops as soon as a full page is buffered and one more qualifying
# item has been seen, so a deep catch-up does not re-enumerate the whole window
# on every batch. `scanned` is the number of items visited in this call.
#
# Three traps this inherits from a working Outlook integration on this machine,
# each of which caused a real failure:
#
#  1. CLASSIC vs NEW OUTLOOK. `Outlook.Application` resolves through the registry
#     to classic OUTLOOK.EXE. New Outlook (olk.exe) is a web wrapper with NO
#     COM/MAPI surface, so having it open does not help at all.
#
#  2. LOCALE. Window math here is epoch milliseconds end to end, so no date
#     string is ever formatted and parsed back. (The previous version formatted
#     a cutoff with the current culture and let Outlook read it wrong.)
#
#  3. Restrict() IS NOT TRUSTWORTHY on this mailbox - it returns items well
#     outside the requested window. The list is sorted newest-first, so we stop
#     at the first item older than the floor rather than believing the filter.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File outlook_inbox.ps1 [-HoursBack 24] [-MaxItems 25] [-UnreadOnly]
#   powershell -ExecutionPolicy Bypass -File outlook_inbox.ps1 -SinceMs <ms> -UntilMs <ms> -CursorTimeMs <ms> -CursorEntryId <id>
#   powershell -ExecutionPolicy Bypass -File outlook_inbox.ps1 -HoursBack 2160 -SearchText "drainage" -FromText "arkis"
#
# The last form is PROVIDER-SIDE SEARCH: the same window walk, filtered to items
# whose subject/sender/body contain every word of the given phrases. It exists
# because a ledger search can only find mail that was ingested, and "find the
# email about X from three months ago" is exactly the mail that was not. The
# result is ingested through the normal path by the caller, so a found message
# gets the same canonical identity as any other read.
#
# Test seam: -FixturePath <json> reads messages from a JSON file instead of
# Outlook (the app never passes it). The paging logic under it is the real one.

param(
    [int]$HoursBack = 24,
    [long]$SinceMs = 0,
    [long]$UntilMs = 0,
    [int]$MaxItems = 25,
    [long]$CursorTimeMs = 0,
    [string]$CursorEntryId = '',
    [switch]$UnreadOnly,
    # --- PROVIDER-SIDE SEARCH (read-only) ------------------------------------
    # A bounded search over the SAME window enumeration this reader already
    # walks. Added for the case ledger search cannot answer: "find the email
    # Arkis sent me about the drainage issue three months ago" - mail that was
    # never ingested, so no stored record can match it. The window is the
    # bound; -SearchText reads each item's Body (only when given), which is why
    # the caller keeps both the window and MaxScan modest.
    #
    # Matching is case-insensitive and token-wise: every whitespace-separated
    # word must appear somewhere in the respective field, so "lift pit" matches
    # the sentence "the pit for the lift" rather than requiring the phrase.
    # Still strictly READ-ONLY: no send, move, delete or mark-as-read.
    [string]$SearchText = '',
    [string]$FromText = '',
    [string]$SubjectText = '',
    [int]$BodyChars = 3000,
    [int]$MaxScan = 50000,
    [string]$FixturePath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Invariant = [System.Globalization.CultureInfo]::InvariantCulture

function Write-Result($obj) {
    # Depth matters: the messages array is nested one level deep.
    $obj | ConvertTo-Json -Depth 6 -Compress
}

function Fail($reason) {
    Write-Result ([pscustomobject]@{ ok = $false; reason = $reason })
    exit 0   # exit 0 so the caller reads the JSON rather than a process error
}

# --- Resolve the window --------------------------------------------------------
$script:UntilResolved = if ($UntilMs -gt 0) { $UntilMs } else { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
$script:SinceResolved = if ($SinceMs -gt 0) { $SinceMs } else { $script:UntilResolved - ([int64]$HoursBack * 3600000) }
$script:HasCursor = ($CursorTimeMs -gt 0)

# Is (ms, entryId) strictly OLDER than the continuation cursor? Order is
# (ms desc, entryId desc), so "older" means a smaller timestamp, or the same
# timestamp with a smaller ordinal id. Ordinal (never culture) comparison keeps
# the order identical across every process that continues this chain.
function Test-AfterCursor($ms, $entryId) {
    if (-not $script:HasCursor) { return $true }
    if ($ms -lt $CursorTimeMs) { return $true }
    if ($ms -eq $CursorTimeMs) {
        return ([System.String]::CompareOrdinal([string]$entryId, [string]$CursorEntryId) -lt 0)
    }
    return $false
}

# --- Search matching -----------------------------------------------------------
# Every whitespace-separated token must appear (ordinal, case-insensitive) in the
# concatenated haystack a caller asked about. Ordinal comparison matters: a
# culture-aware IndexOf would treat an accented letter and its plain form as
# equal in some cultures and not others, so the same search would match
# different mail on different machines.
function Test-TokensMatch([string]$haystack, [string]$query) {
    if ([string]::IsNullOrWhiteSpace($query)) { return $true }
    if ($null -eq $haystack) { return $false }
    $text = $haystack.ToLowerInvariant()
    foreach ($token in ($query.ToLowerInvariant() -split '\s+')) {
        if ([string]::IsNullOrEmpty($token)) { continue }
        if ($text.IndexOf($token, [System.StringComparison]::Ordinal) -lt 0) { return $false }
    }
    return $true
}

# The same rules over either shape this script walks: a fixture row (normalized
# camelCase fields) or a live Outlook item (COM property names).
function Test-FixtureRowMatches($row) {
    if (-not (Test-TokensMatch ([string]$row.subject) $SubjectText)) { return $false }
    if (-not (Test-TokensMatch ("{0} {1}" -f [string]$row.senderName, [string]$row.senderEmail) $FromText)) { return $false }
    if (-not (Test-TokensMatch ("{0} {1} {2}" -f [string]$row.subject, [string]$row.senderName, [string]$row.body) $SearchText)) { return $false }
    return $true
}

function Test-MailItemMatches($mail) {
    if (-not [string]::IsNullOrWhiteSpace($SubjectText)) {
        $subject = ''
        try { $subject = [string]$mail.Subject } catch { $subject = '' }
        if (-not (Test-TokensMatch $subject $SubjectText)) { return $false }
    }
    if (-not [string]::IsNullOrWhiteSpace($FromText)) {
        $from = ''
        try { $from = "{0} {1}" -f [string]$mail.SenderName, [string]$mail.SenderEmailAddress } catch { $from = '' }
        if (-not (Test-TokensMatch $from $FromText)) { return $false }
    }
    if (-not [string]::IsNullOrWhiteSpace($SearchText)) {
        $subject = ''
        $from = ''
        $body = ''
        try { $subject = [string]$mail.Subject } catch { }
        try { $from = [string]$mail.SenderName } catch { }
        # Body is only touched when the caller asked for a text search; reading
        # it for every item of an ordinary poll would make polling slower for
        # no benefit.
        try { $body = [string]$mail.Body } catch { }
        if (-not (Test-TokensMatch ("{0} {1} {2}" -f $subject, $from, $body) $SearchText)) { return $false }
    }
    return $true
}

# --- Source -------------------------------------------------------------------
# Pass 1 needs only (ms, entryId) per item - cheap even on a large mailbox.
# Pass 2 enriches the <= MaxItems page with the full message body.

$startedByUs = $false
$script:MailItems = $null
$fixtureRows = @()

if ($FixturePath) {
    # Test seam: an array of normalized message objects. ConvertFrom-Json on a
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
            Fail "Outlook did not finish starting within 30 seconds, so the inbox could not be read."
        }
    }
}

try {
    if (-not $FixturePath) {
        $outlook = New-Object -ComObject Outlook.Application
        $ns = $outlook.GetNamespace('MAPI')
        $inbox = $ns.GetDefaultFolder(6)     # 6 = olFolderInbox
        $script:MailItems = $inbox.Items
        $script:MailItems.Sort('[ReceivedTime]', $true)   # newest first
    }

    # -- Pass 1: buffer the newest page as whole timestamp groups -------------
    # `groups` holds closed runs of equal timestamps, newest first, each sorted
    # by EntryID descending. `current` is the run still being buffered. The walk
    # stops once `accumulated` reaches a full page AND one more qualifying item
    # proves there is a remainder (truncated), or at the window floor.
    $script:Groups = New-Object System.Collections.ArrayList
    $script:Current = $null
    $script:Accumulated = 0
    $visited = 0
    $windowCount = 0
    $skippedNoId = 0
    $truncated = $false
    $incomplete = $false
    $reachedFloor = $false

    function Close-CurrentGroup {
        if ($null -eq $script:Current) { return }
        $items = @($script:Current.items)
        if ($items.Count -gt 1) {
            $cmp = [System.Comparison[object]]{
                param($x, $y)
                return (-1 * [System.String]::CompareOrdinal([string]$x.entryId, [string]$y.entryId))
            }
            [Array]::Sort($items, $cmp)
        }
        $script:Current.items = $items
        [void]$script:Groups.Add($script:Current)
        $script:Accumulated += $items.Count
        $script:Current = $null
    }

    if ($FixturePath) {
        # Normalize the fixture rows into the same (ms, entryId) walk shape.
        $walk = New-Object System.Collections.ArrayList
        foreach ($row in $fixtureRows) {
            if ($null -eq $row) { continue }
            [void]$walk.Add([pscustomobject]@{
                ms      = [int64]$row.receivedAt
                entryId = [string]$row.entryId
                row     = $row
            })
        }
        # Newest first; equal timestamps are contiguous and are re-sorted by id
        # inside Close-CurrentGroup, so this pre-sort only has to be total on ms.
        $walkArr = @($walk | Sort-Object -Property @{ Expression = { $_.ms }; Descending = $true })

        foreach ($item in $walkArr) {
            $visited++
            if ($visited -gt $MaxScan) { $incomplete = $true; break }
            if ($item.ms -gt $script:UntilResolved) { continue }
            if ($item.ms -lt $script:SinceResolved) { $reachedFloor = $true; break }
            $windowCount++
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
            if ($UnreadOnly) {
                $unread = $true
                if ($null -ne $item.row.unread) { $unread = [bool]$item.row.unread }
                if (-not $unread) { continue }
            }
            if (-not (Test-FixtureRowMatches $item.row)) { continue }
            [void]$script:Current.items.Add($item)
        }
    } else {
        foreach ($mail in $script:MailItems) {
            $visited++
            if ($visited -gt $MaxScan) { $incomplete = $true; break }

            # Calendar responses and non-mail items have no ReceivedTime.
            $received = $null
            try { $received = $mail.ReceivedTime } catch { continue }
            if (-not $received) { continue }
            $ms = [int64]([DateTimeOffset]$received).ToUnixTimeMilliseconds()

            # Sorted newest-first, so the first item past the floor ends the scan.
            if ($ms -gt $script:UntilResolved) { continue }
            if ($ms -lt $script:SinceResolved) { $reachedFloor = $true; break }
            $windowCount++

            $entryId = ''
            try { $entryId = [string]$mail.EntryID } catch { $entryId = '' }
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

            if ($UnreadOnly) {
                $unread = $true
                try { $unread = $mail.UnRead } catch { $unread = $true }
                if (-not $unread) { continue }
            }

            if (-not (Test-MailItemMatches $mail)) { continue }

            [void]$script:Current.items.Add([pscustomobject]@{ ms = $ms; entryId = $entryId; row = $mail })
        }
    }

    if (-not $truncated -and -not $incomplete) {
        # The enumeration ended on its own or at the window floor: every
        # qualifying item in the window is buffered.
        Close-CurrentGroup
        $reachedFloor = $true
    }
    if ($script:Accumulated -gt $MaxItems) { $truncated = $true }
    $complete = ($reachedFloor -and -not $truncated -and -not $incomplete)

    # -- Cut the page from the buffered groups, newest first ------------------
    $page = New-Object System.Collections.ArrayList
    foreach ($group in $script:Groups) {
        foreach ($t in $group.items) {
            if ($page.Count -ge $MaxItems) { break }
            [void]$page.Add($t)
        }
        if ($page.Count -ge $MaxItems) { break }
    }

    # -- Pass 2: enrich the page with the full message payload ----------------
    $messages = New-Object System.Collections.ArrayList
    $returned = New-Object System.Collections.ArrayList   # (ms, entryId) in page order
    $newestMs = [int64]0
    $oldestMs = [int64]0

    if ($page.Count -gt 0 -and $FixturePath) {
        foreach ($t in $page) {
            [void]$messages.Add($t.row)
            [void]$returned.Add($t)
        }
    } elseif ($page.Count -gt 0) {
        $wanted = New-Object 'System.Collections.Generic.HashSet[string]'
        foreach ($t in $page) { [void]$wanted.Add([string]$t.entryId) }
        $byId = @{}
        foreach ($mail in $script:MailItems) {
            if ($wanted.Count -eq 0) { break }
            $entryId = ''
            try { $entryId = [string]$mail.EntryID } catch { continue }
            if (-not $wanted.Contains($entryId)) { continue }

            $received = $null
            try { $received = $mail.ReceivedTime } catch { continue }
            if (-not $received) { continue }

            $body = ''
            try { $body = [string]$mail.Body } catch { $body = '' }
            $body = ($body -replace "`r`n|`n|`r", ' ').Trim()
            if ($body.Length -gt $BodyChars) { $body = $body.Substring(0, $BodyChars) }

            $senderEmail = ''
            try {
                $senderEmail = [string]$mail.SenderEmailAddress
                # Exchange senders come back as an X.500 DN, which is useless to a
                # human and to matching. Resolve to SMTP when we can.
                if ($senderEmail -like '/O=*') {
                    try { $senderEmail = [string]$mail.Sender.GetExchangeUser().PrimarySmtpAddress } catch { }
                }
            } catch { $senderEmail = '' }

            $attachmentNames = @()
            try {
                foreach ($a in $mail.Attachments) { $attachmentNames += [string]$a.FileName }
            } catch { }

            # ConversationID is the provider's own thread identity. It is what lets
            # a confirmed thread association be inherited by later messages instead
            # of re-asking the same question. Read-only, like everything else here.
            $conversationId = ''
            try { $conversationId = [string]$mail.ConversationID } catch { $conversationId = '' }

            $byId[$entryId] = [pscustomobject]@{
                entryId      = $entryId
                conversationId = $conversationId
                receivedAt   = [int64]([DateTimeOffset]$received).ToUnixTimeMilliseconds()
                receivedText = $received.ToString('dd.MM.yyyy HH:mm', $Invariant)
                senderName   = [string]$mail.SenderName
                senderEmail  = $senderEmail
                toRecipients = [string]$mail.To
                subject      = [string]$mail.Subject
                body         = $body
                unread       = [bool]$mail.UnRead
                hasAttachments = ($attachmentNames.Count -gt 0)
                attachments  = $attachmentNames
            }
            [void]$wanted.Remove($entryId)
        }

        # Emit in page order. If an item cannot be enriched, drop it and every
        # item after it and keep `truncated` true, so the continuation cursor can
        # never step over a row that was not actually returned.
        foreach ($t in $page) {
            if (-not $byId.ContainsKey([string]$t.entryId)) { $truncated = $true; break }
            [void]$messages.Add($byId[[string]$t.entryId])
            [void]$returned.Add($t)
        }
    }

    if ($returned.Count -gt 0) {
        $newestMs = [int64]$returned[0].ms
        $oldestMs = [int64]$returned[$returned.Count - 1].ms
    }

    # The continuation cursor is the LAST RETURNED item: everything at or before
    # it (in the total order) is covered by this chain, and nothing after it is
    # claimed. Only emitted when there is in fact a remainder.
    $cursorOutMs = [int64]0
    $cursorOutId = ''
    if ($truncated -and $returned.Count -gt 0) {
        $last = $returned[$returned.Count - 1]
        $cursorOutMs = [int64]$last.ms
        $cursorOutId = [string]$last.entryId
    }

    # Coverage is complete only when the enumeration reached the window floor,
    # nothing was cut by MaxScan, and no remainder was proven. An empty page over
    # an exhausted window is a valid complete read, not a gap.
    $complete = ($reachedFloor -and -not $incomplete -and -not $truncated)

    Write-Result ([pscustomobject]@{
        ok             = $true
        startedOutlook = $startedByUs
        hoursBack      = $HoursBack
        sinceMs        = $script:SinceResolved
        untilMs        = $script:UntilResolved
        scanned        = $visited
        windowCount    = $windowCount
        skippedNoId    = $skippedNoId
        count          = $messages.Count
        truncated      = [bool]$truncated
        incomplete     = [bool]$incomplete
        complete       = [bool]$complete
        cursorTimeMs   = [int64]$cursorOutMs
        cursorEntryId  = [string]$cursorOutId
        newestMs       = [int64]$newestMs
        oldestMs       = [int64]$oldestMs
        # Echoed so a caller (and the release notes) can prove what was asked
        # for; no message content is ever echoed outside `messages`.
        searchText     = [string]$SearchText
        fromText       = [string]$FromText
        subjectText    = [string]$SubjectText
        messages       = $messages
    })
}
catch {
    Fail ("Could not read the Outlook inbox: " + $_.Exception.Message)
}
