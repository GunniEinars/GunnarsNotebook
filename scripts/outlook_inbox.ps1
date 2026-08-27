# outlook_inbox.ps1 - read recent Outlook mail and emit JSON for Atlas.
#
# Gives the app a SENSE. Until now the only way information entered Gunnars
# Notebook was a human typing or pasting it, so Atlas could reason beautifully
# about a project and learn nothing on its own. This is the inbound half.
#
# Emits a single JSON object on stdout:
#   { "ok": true, "startedOutlook": false, "count": 2, "messages": [ ... ] }
# or, on any failure:
#   { "ok": false, "reason": "<why, in plain words>" }
#
# It NEVER writes to the mailbox: no send, no move, no delete, no mark-as-read.
# Reading is safe to retry; anything else needs a human decision.
#
# Three traps this inherits from a working Outlook integration on this machine,
# each of which caused a real failure:
#
#  1. CLASSIC vs NEW OUTLOOK. `Outlook.Application` resolves through the registry
#     to classic OUTLOOK.EXE. New Outlook (olk.exe) is a web wrapper with NO
#     COM/MAPI surface, so having it open does not help at all.
#
#  2. LOCALE. Outlook DASL filters want US-formatted dates, but ToString uses the
#     CURRENT culture. This machine is is-IS, where "MM/dd/yyyy" renders with
#     dots and Outlook silently reads the date back wrong. Always format with
#     InvariantCulture.
#
#  3. Restrict() IS NOT TRUSTWORTHY on this mailbox - it returns items well
#     outside the requested window. The list is sorted newest-first, so we stop
#     at the first item older than the cutoff rather than believing the filter.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File outlook_inbox.ps1 [-HoursBack 24] [-MaxItems 25] [-UnreadOnly]

param(
    [int]$HoursBack = 24,
    [int]$MaxItems  = 25,
    [switch]$UnreadOnly,
    [int]$BodyChars = 1500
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
        Fail "Outlook did not finish starting within 30 seconds, so the inbox could not be read."
    }
}

# --- Read ---------------------------------------------------------------------
try {
    $outlook = New-Object -ComObject Outlook.Application
    $ns      = $outlook.GetNamespace('MAPI')
    $inbox   = $ns.GetDefaultFolder(6)     # 6 = olFolderInbox

    $since = (Get-Date).AddHours(-$HoursBack)
    $items = $inbox.Items
    $items.Sort('[ReceivedTime]', $true)   # newest first

    $messages = @()
    $scanned  = 0

    foreach ($mail in $items) {
        if ($messages.Count -ge $MaxItems) { break }
        $scanned++
        if ($scanned -gt 500) { break }    # safety bound on a large mailbox

        # Calendar responses and non-mail items have no ReceivedTime.
        $received = $null
        try { $received = $mail.ReceivedTime } catch { continue }
        if (-not $received) { continue }

        # Sorted newest-first, so the first item past the cutoff ends the scan.
        if ($received -lt $since) { break }

        if ($UnreadOnly) {
            $unread = $true
            try { $unread = $mail.UnRead } catch { $unread = $true }
            if (-not $unread) { continue }
        }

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

        $messages += [pscustomobject]@{
            entryId      = [string]$mail.EntryID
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
    }

    Write-Result ([pscustomobject]@{
        ok             = $true
        startedOutlook = $startedByUs
        hoursBack      = $HoursBack
        scanned        = $scanned
        count          = $messages.Count
        messages       = $messages
    })
}
catch {
    Fail ("Could not read the Outlook inbox: " + $_.Exception.Message)
}
