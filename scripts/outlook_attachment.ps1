# outlook_attachment.ps1
#
# Phase 4 -- safe attachment acquisition from CLASSIC Outlook (COM).
#
# One job: given a message EntryID that the APPLICATION resolved from its own
# ledger, and an attachment ordinal, save exactly those bytes to an
# application-generated temp path. Nothing else. This script never sends,
# replies, forwards, moves, deletes or marks anything read; SaveAsFile writes a
# copy and does not mutate the message.
#
# The caller (Rust) owns the temp path and the size limit and re-verifies the
# bytes afterwards. The attachment's own filename never becomes a path
# component anywhere.
#
# Output is one line of compact JSON:
#   { "ok": true,  "fileName": "...", "sizeBytes": 123, "attachmentType": 1 }
#   { "ok": false, "reason": "<code>", "detail": "<short, for the app log>" }
# Failures are data (exit 0) so the caller always has a sentence.
#
# Parameters bind verbatim via the `-Param:value` form used throughout this
# codebase: free-text values can start with '-', contain ';', '$', quotes or
# Icelandic characters, and must never be parsed as a parameter name.
#
# -FixturePath is a TEST SEAM ONLY. When set, no COM is touched and the
# attachment bytes are copied from a fixture file named in the fixture JSON.
# Production never passes it (Rust adds it only when GNN_ATTACHMENT_FIXTURE is
# set in the environment, which no product flow sets).

param(
    [string]$EntryId = '',
    [int]$Index = -1,
    [string]$OutPath = '',
    [long]$MaxBytes = 26214400,
    [string]$ExpectName = '',
    [string]$FixturePath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Result($obj) {
    $json = $obj | ConvertTo-Json -Depth 4 -Compress
    [Console]::Out.WriteLine($json)
}

function Fail($reason, $detail) {
    Write-Result @{ ok = $false; reason = $reason; detail = [string]$detail }
    exit 0
}

function Measure-File($path) {
    try { return [long](Get-Item -LiteralPath $path -ErrorAction Stop).Length }
    catch { return [long]0 }
}

try {
    if ($EntryId -eq '') { Fail 'bad_request' 'EntryId is required' }
    if ($Index -lt 0) { Fail 'bad_request' 'Index is required' }
    if ($OutPath -eq '') { Fail 'bad_request' 'OutPath is required' }

    # ---------------------------------------------------------------- fixture
    if ($FixturePath -ne '') {
        if (-not (Test-Path -LiteralPath $FixturePath)) { Fail 'fixture_not_found' $FixturePath }
        $rows = Get-Content -LiteralPath $FixturePath -Raw | ConvertFrom-Json
        $row = $null
        foreach ($r in @($rows)) { if ([string]$r.entryId -eq $EntryId) { $row = $r; break } }
        if ($null -eq $row) { Fail 'message_not_found' 'the fixture has no such entryId' }

        $items = @($row.attachments)
        if ($Index -ge $items.Count) { Fail 'attachment_missing' 'index out of range in fixture' }
        $att = $items[$Index]

        $fileName = [string]$att.fileName
        if ($ExpectName -ne '' -and $fileName -ne $ExpectName) {
            Fail 'attachment_changed' 'fixture name does not match the recorded name'
        }
        $declared = [long]0
        if ($null -ne $att.sizeBytes) { $declared = [long]$att.sizeBytes }
        if ($MaxBytes -gt 0 -and $declared -gt $MaxBytes) { Fail 'too_large' "$declared bytes" }

        $src = [string]$att.sourcePath
        if ($src -eq '' -or -not (Test-Path -LiteralPath $src)) { Fail 'fixture_not_found' 'fixture sourcePath missing' }
        $srcSize = Measure-File $src
        if ($MaxBytes -gt 0 -and $srcSize -gt $MaxBytes) { Fail 'too_large' "$srcSize bytes" }
        try { Copy-Item -LiteralPath $src -Destination $OutPath -Force -ErrorAction Stop }
        catch { Fail 'attachment_read_failed' 'fixture copy failed' }
        $size = Measure-File $OutPath
        if ($size -le 0) { Fail 'attachment_read_failed' 'fixture copy produced no bytes' }

        Write-Result @{ ok = $true; fileName = $fileName; sizeBytes = $size; attachmentType = 1 }
        exit 0
    }

    # -------------------------------------------------------------- live COM
    # Classic Outlook must already be running. This reader never starts it.
    $outlookProcs = @(Get-Process -Name OUTLOOK -ErrorAction SilentlyContinue)
    if ($outlookProcs.Count -eq 0) { Fail 'outlook_unavailable' 'classic Outlook is not running' }
    if ($outlookProcs.Count -gt 1) { Fail 'outlook_unavailable' "several Outlook instances are running ($($outlookProcs.Count))" }
    if (-not $outlookProcs[0].Responding) { Fail 'outlook_unavailable' 'Outlook is not responding' }
    if ($outlookProcs[0].MainWindowTitle -match 'Outlook Data File' -or $outlookProcs[0].MainWindowTitle -match '^Opening - ') {
        Fail 'outlook_unavailable' "Outlook is showing '$($outlookProcs[0].MainWindowTitle)'"
    }

    $outlook = $null
    # GetActiveObject attaches to the RUNNING instance and never starts one.
    try { $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { }
    if ($null -eq $outlook) {
        try { $outlook = New-Object -ComObject Outlook.Application }
        catch { Fail 'outlook_unavailable' 'could not start Outlook COM' }
    }

    $ns = $null
    try { $ns = $outlook.GetNamespace('MAPI') }
    catch { Fail 'outlook_unavailable' 'could not open the MAPI namespace' }

    # Fast path: the default store. Then each store by its own StoreID, which is
    # how an item that has been filed into an archive store is still reachable.
    $item = $null
    try { $item = $ns.GetItemFromID($EntryId) } catch { $item = $null }
    if ($null -eq $item) {
        try {
            foreach ($store in $ns.Stores) {
                try {
                    $candidate = $ns.GetItemFromID($EntryId, $store.StoreID)
                    if ($null -ne $candidate) { $item = $candidate; break }
                } catch { }
            }
        } catch { }
    }
    if ($null -eq $item) { Fail 'message_not_found' 'no message with this EntryID is reachable' }

    $attachments = $null
    try { $attachments = $item.Attachments } catch { Fail 'attachment_read_failed' 'the item exposes no attachments collection' }
    if ($null -eq $attachments) { Fail 'attachment_read_failed' 'the item exposes no attachments collection' }

    $count = 0
    try { $count = [int]$attachments.Count } catch { Fail 'attachment_read_failed' 'could not count attachments' }
    if ($Index -ge $count) { Fail 'attachment_missing' "the message has $count attachment(s)" }

    # COM collections are 1-based; the app's ordinal is 0-based.
    $att = $null
    try { $att = $attachments.Item($Index + 1) } catch { Fail 'attachment_missing' 'the attachment could not be selected' }
    if ($null -eq $att) { Fail 'attachment_missing' 'the attachment could not be selected' }

    # 1 = olByValue (a regular file attachment). 4 = olByReference,
    # 5 = olEmbeddedItem, 6 = olOLE -- none of those is a file we may read.
    $attType = 0
    try { $attType = [int]$att.Type } catch { $attType = 0 }
    if ($attType -ne 1) { Fail 'attachment_type_unsupported' "attachment type $attType" }

    $fileName = ''
    try { $fileName = [string]$att.FileName } catch { $fileName = '' }
    if ($ExpectName -ne '' -and $fileName -ne $ExpectName) {
        # The message changed since it was synced -- refuse rather than read a
        # file that is not the one the ledger recorded.
        Fail 'attachment_changed' 'the live attachment name differs from the recorded name'
    }

    $declared = [long]0
    try { $declared = [long]$att.Size } catch { $declared = [long]0 }
    if ($MaxBytes -gt 0 -and $declared -gt $MaxBytes) { Fail 'too_large' "$declared bytes" }

    try { $att.SaveAsFile($OutPath) } catch { Fail 'attachment_read_failed' 'SaveAsFile failed' }

    $size = Measure-File $OutPath
    if ($size -le 0) { Fail 'attachment_read_failed' 'no bytes were written' }
    if ($MaxBytes -gt 0 -and $size -gt $MaxBytes) { Fail 'too_large' "$size bytes" }

    Write-Result @{ ok = $true; fileName = $fileName; sizeBytes = $size; attachmentType = $attType }
}
catch {
    Fail 'attachment_read_failed' 'unexpected failure in the attachment reader'
}
