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
# ---------------------------------------------------------------------------
# FOLDER SCOPE - the Inbox is the default, never the whole store
# ---------------------------------------------------------------------------
# By default only the Inbox is read, exactly as before. -IncludeSubfolders adds
# the Inbox's descendant folders (where Outlook rules put things), and
# -IncludeArchive adds any top-level "Archive" folder a store exposes. Deleted
# Items and Junk are siblings of the Inbox under the store root, so a walk that
# starts at the Inbox can never reach them whatever switch is passed. Each
# source is walked with its own buffer, and the buffers are merged into the ONE
# total order before the page is cut - so paging across folders is exactly as
# lossless as paging within one.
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
#   powershell -ExecutionPolicy Bypass -File outlook_inbox.ps1 -HoursBack 2160 -FromText "hekla" -IncludeSubfolders -IncludeArchive
#
# The last two forms are PROVIDER-SIDE SEARCH: the same window walk, filtered to
# items whose subject/sender/body contain every word of the given phrases. It
# exists because a ledger search can only find mail that was ingested, and "find
# the email about X from three months ago" is exactly the mail that was not. The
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
    # --- FOLDER SCOPE (read-only, off by default) -----------------------------
    # The Inbox alone is the default and stays the cheap path. Subfolders are
    # where Outlook rules file mail, and a store may expose an Archive folder;
    # both were invisible to a reader that only looked at the Inbox root.
    [switch]$IncludeSubfolders,
    [switch]$IncludeArchive,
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

# --- Sources -------------------------------------------------------------------
# One entry per folder (or the fixture). `row` is a normalized fixture row on the
# fixture path, and the live COM MailItem otherwise; pass 2 reads whichever it
# is, so a found message is enriched from the folder it actually came from.
#
# Pass 1 needs only (ms, entryId) per item - cheap even on a large mailbox. Each
# source is buffered to MaxItems+1 qualifying items or its window floor,
# whichever comes first, and the buffers are merged into ONE total order. A
# source that stopped at the cap has at least MaxItems+1 qualifying items, so
# the globally newest MaxItems cannot include an item that a capped source left
# unseen - which is what keeps a multi-folder page as lossless as a single one.

$startedByUs = $false
$script:Sources = New-Object System.Collections.ArrayList

if ($FixturePath) {
    # Test seam: an array of normalized message objects. ConvertFrom-Json on a
    # JSON array hands back the array as ONE pipeline object, so it is unpacked
    # explicitly rather than trusted to `@(...)`.
    $raw = Get-Content -LiteralPath $FixturePath -Raw -Encoding UTF8
    if ($raw -and $raw.Trim().Length -gt 0) {
        $parsed = $raw | ConvertFrom-Json
        $rows = New-Object System.Collections.ArrayList
        foreach ($r in $parsed) { [void]$rows.Add($r) }
        [void]$script:Sources.Add([pscustomobject]@{ name = 'fixture'; rows = $rows })
    }
} else {
    # --- Classic Outlook must ALREADY be running. This reader never starts it. --
    # Starting Outlook from a background reader is what produced repeated
    # "Outlook Data File" dialogs and left MAPI sessions behind. The Rust caller
    # also serializes every Outlook read and kills a timed-out child; this check
    # makes the no-auto-start boundary explicit in the reader itself.
    $outlookProcs = @(Get-Process -Name OUTLOOK -ErrorAction SilentlyContinue)
    if ($outlookProcs.Count -eq 0) {
        Fail "Classic Outlook is not running. Open Outlook and try again; the mailbox reader never starts it."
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
    if (-not $FixturePath) {
        # GetActiveObject attaches to the RUNNING instance and never starts one.
        # New-Object is only a fallback when the running instance is not in the
        # ROT; the process check above still guarantees we are not launching it.
        $outlook = $null
        try { $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { }
        if ($null -eq $outlook) { $outlook = New-Object -ComObject Outlook.Application }
        $ns = $outlook.GetNamespace('MAPI')
        $inbox = $ns.GetDefaultFolder(6)     # 6 = olFolderInbox
        [void]$script:Sources.Add([pscustomobject]@{ name = 'Inbox'; folder = $inbox })

        if ($IncludeSubfolders) {
            # Inbox descendants only, breadth-first, depth-bounded. Deleted Items
            # and Junk are SIBLINGS of the Inbox under the store root, so this
            # walk cannot reach them whatever it is asked to do.
            $queue = New-Object System.Collections.Queue
            try { foreach ($f in $inbox.Folders) { $queue.Enqueue($f) } } catch { }
            $guard = 0
            while ($queue.Count -gt 0 -and $guard -lt 200) {
                $guard++
                $f = $queue.Dequeue()
                $name = ''
                try { $name = [string]$f.FolderPath } catch { $name = [string]$f.Name }
                [void]$script:Sources.Add([pscustomobject]@{ name = $name; folder = $f })
                try { foreach ($child in $f.Folders) { $queue.Enqueue($child) } } catch { }
            }
        }

        if ($IncludeArchive) {
            # A top-level store folder whose name contains "Archive" - the shape
            # both Classic Outlook and Exchange online archives produce. Missing
            # is normal and is not an error: the walk simply has fewer sources.
            try {
                foreach ($store in $ns.Stores) {
                    try {
                        $root = $store.GetRootFolder()
                        foreach ($f in $root.Folders) {
                            if ($f.Name -like '*Archive*') {
                                [void]$script:Sources.Add([pscustomobject]@{ name = [string]$f.FolderPath; folder = $f })
                            }
                        }
                    } catch { }
                }
            } catch { }
        }
    }

    # -- Pass 1: buffer each source, then merge into one total order ----------
    $script:Buffered = New-Object System.Collections.ArrayList
    $foldersWalked = New-Object System.Collections.ArrayList
    $visited = 0
    $windowCount = 0
    $skippedNoId = 0
    $incomplete = $false
    $allReachedFloor = $true

    foreach ($source in $script:Sources) {
        [void]$foldersWalked.Add([string]$source.name)
        $buffer = New-Object System.Collections.ArrayList
        $capped = $false
        $hitScanBound = $false
        # The cap is on the MERGE, so it may not cut a tie group: within one
        # timestamp the walk order is arbitrary (fixture order, COM tie order),
        # and the total order is only known after the merge. Buffer the whole
        # boundary group, then stop once the group closes.
        $full = $false
        $lastMs = [int64]0

        if ($FixturePath) {
            $walk = New-Object System.Collections.ArrayList
            foreach ($row in $source.rows) {
                if ($null -eq $row) { continue }
                [void]$walk.Add([pscustomobject]@{
                    ms      = [int64]$row.receivedAt
                    entryId = [string]$row.entryId
                    row     = $row
                })
            }
            # Newest first; equal timestamps are contiguous and are re-sorted by
            # id in the merge below, so this pre-sort only has to be total on ms.
            $walkArr = @($walk | Sort-Object -Property @{ Expression = { $_.ms }; Descending = $true })

            foreach ($item in $walkArr) {
                $visited++
                if ($visited -gt $MaxScan) { $incomplete = $true; $hitScanBound = $true; break }
                if ($item.ms -gt $script:UntilResolved) { continue }
                if ($item.ms -lt $script:SinceResolved) { break }
                $windowCount++
                if ([string]::IsNullOrEmpty($item.entryId)) { $skippedNoId++; continue }
                if (-not (Test-AfterCursor $item.ms $item.entryId)) { continue }
                if ($UnreadOnly) {
                    $unread = $true
                    if ($null -ne $item.row.unread) { $unread = [bool]$item.row.unread }
                    if (-not $unread) { continue }
                }
                if (-not (Test-FixtureRowMatches $item.row)) { continue }
                if ($full -and $item.ms -ne $lastMs) { break }
                [void]$buffer.Add($item)
                $lastMs = $item.ms
                if ($buffer.Count -gt $MaxItems) { $full = $true }
            }
        } else {
            $items = $source.folder.Items
            $items.Sort('[ReceivedTime]', $true)   # newest first

            foreach ($mail in $items) {
                $visited++
                if ($visited -gt $MaxScan) { $incomplete = $true; $hitScanBound = $true; break }

                # Calendar responses and non-mail items have no ReceivedTime.
                $received = $null
                try { $received = $mail.ReceivedTime } catch { continue }
                if (-not $received) { continue }
                $ms = [int64]([DateTimeOffset]$received).ToUnixTimeMilliseconds()

                # Sorted newest-first, so the first item past the floor ends this
                # source's scan.
                if ($ms -gt $script:UntilResolved) { continue }
                if ($ms -lt $script:SinceResolved) { break }
                $windowCount++

                $entryId = ''
                try { $entryId = [string]$mail.EntryID } catch { $entryId = '' }
                if ([string]::IsNullOrEmpty($entryId)) { $skippedNoId++; continue }

                if (-not (Test-AfterCursor $ms $entryId)) { continue }

                if ($UnreadOnly) {
                    $unread = $true
                    try { $unread = $mail.UnRead } catch { $unread = $true }
                    if (-not $unread) { continue }
                }

                if (-not (Test-MailItemMatches $mail)) { continue }
                if ($full -and $ms -ne $lastMs) { break }

                [void]$buffer.Add([pscustomobject]@{ ms = $ms; entryId = $entryId; row = $mail })
                $lastMs = $ms
                if ($buffer.Count -gt $MaxItems) { $full = $true }
            }
        }

        $capped = $full

        # A source that was neither capped nor cut by the enumeration bound saw
        # everything it has in the window - including an empty folder, whose
        # loop ends naturally with nothing older to find.
        if ($capped -or $hitScanBound) { $allReachedFloor = $false }

        foreach ($b in $buffer) { [void]$script:Buffered.Add($b) }
        if ($incomplete) { break }
    }

    # Merge every source's buffer into ONE total order: (ms desc, entryId desc).
    if ($script:Buffered.Count -gt 1) {
        $merged = $script:Buffered.ToArray()
        $cmp = [System.Comparison[object]]{
            param($x, $y)
            if ($x.ms -ne $y.ms) { if ($x.ms -gt $y.ms) { return -1 } else { return 1 } }
            return (-1 * [System.String]::CompareOrdinal([string]$x.entryId, [string]$y.entryId))
        }
        [Array]::Sort($merged, $cmp)
        $script:Buffered = $merged
    }

    # -- Cut the page, newest first -------------------------------------------
    $page = New-Object System.Collections.ArrayList
    foreach ($t in $script:Buffered) {
        if ($page.Count -ge $MaxItems) { break }
        [void]$page.Add($t)
    }
    $truncated = ($script:Buffered.Count -gt $page.Count)

    # -- Pass 2: enrich the page from the source it came from -----------------
    $messages = New-Object System.Collections.ArrayList
    $returned = New-Object System.Collections.ArrayList   # (ms, entryId) in page order
    $newestMs = [int64]0
    $oldestMs = [int64]0

    foreach ($t in $page) {
        if ($FixturePath) {
            [void]$messages.Add($t.row)
            [void]$returned.Add($t)
            continue
        }

        $mail = $t.row
        $received = $null
        try { $received = $mail.ReceivedTime } catch { $truncated = $true; break }
        if (-not $received) { $truncated = $true; break }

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

        [void]$messages.Add([pscustomobject]@{
            entryId      = [string]$t.entryId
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
        })
        [void]$returned.Add($t)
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

    # Coverage is complete only when every source reached its floor, nothing was
    # cut by MaxScan, and no remainder was proven. An empty page over an
    # exhausted window is a valid complete read, not a gap.
    $complete = ($allReachedFloor -and -not $incomplete -and -not $truncated)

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
        foldersWalked  = @($foldersWalked)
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
