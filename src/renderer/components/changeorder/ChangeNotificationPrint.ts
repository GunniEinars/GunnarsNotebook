/**
 * Tilkynning um breytingu í verkefni — A4 print renderer
 *
 * Produces an HTML string matching the Verkís document format.
 * Caller passes the result to printHtmlReport() from exportUtils.ts.
 *
 * Page layout strategy:
 *   @page { margin: 0 }  ← kills browser native header/footer (removes "Gunnars Notebook" strip)
 *   body { margin: 16mm } ← our own margins, reapplied each page
 *
 * Break-inside control:
 *   .no-break  → break-inside: avoid  (compact boxes: header, overview, sig, Svar Verkkaupa)
 *   No class   → allow natural reflow  (long text: Lýsing, Áhrif, Tilvísanir)
 */

import { type ChangeNotificationData, computeTotals, lineAmount, formatIsk, getTilkynningLabels } from './changeNotificationTypes';

// Vite resolves this PNG import to a tauri://localhost/... URL at runtime
import verkisLogoUrl from '../../assets/verkis-logo.png';
import { formatNumber } from '../../lib/currencyFormat';

function esc(s: string | number): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

function fmtDate(iso: string): string {
  if (!iso) return '—';
  try {
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  } catch {
    return iso;
  }
}

export function buildChangeNotificationHtml(data: ChangeNotificationData): string {
  const L = getTilkynningLabels(data.language);
  const { allsAnVsk, vsk, allsMVsk } = computeTotals(data);

  const costRows = data.linur.map((l, i) => {
    const isCost = l.lineType === 'cost';
    const amount = lineAmount(l);
    return `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'};break-inside:avoid;page-break-inside:avoid">
      <td style="padding:6px 8px;border:1px solid #d1d5db;vertical-align:top">
        <div style="font-weight:600;color:#111827">${esc(l.verkþattur)}</div>
        ${l.lysing ? `<div style="font-size:7.5pt;color:#6b7280;margin-top:2px;white-space:pre-wrap">${esc(l.lysing)}</div>` : ''}
        ${isCost ? `<div style="font-size:7pt;color:#b45309;margin-top:2px;font-weight:600">Kostnaðarlína</div>` : ''}
      </td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:center;vertical-align:top;white-space:nowrap;color:${isCost ? '#9ca3af' : 'inherit'}">${isCost ? '—' : l.timar > 0 ? formatNumber(l.timar) : '—'}</td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;vertical-align:top;white-space:nowrap;font-family:monospace;color:${isCost ? '#9ca3af' : 'inherit'}">${isCost ? '—' : l.timagjald > 0 ? formatIsk(l.timagjald) : '—'}</td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;vertical-align:top;font-weight:600;white-space:nowrap;font-family:monospace">${amount > 0 ? formatIsk(amount) : '—'}</td>
    </tr>
  `}).join('');

  const totalHours = data.linur.filter(l => l.lineType !== 'cost').reduce((s, l) => s + l.timar, 0);

  const impactRow = (label: string, val: string) => val ? `
    <tr>
      <td style="padding:5px 8px;border:1px solid #d1d5db;font-weight:600;width:40%;background:#f9fafb">${label}</td>
      <td style="padding:5px 8px;border:1px solid #d1d5db;white-space:pre-wrap">${esc(val)}</td>
    </tr>
  ` : '';

  return `<!DOCTYPE html>
<html lang="is">
<head>
<meta charset="utf-8">
<title>${L.printNotifNo} ${esc(data.tilkynningNr)} · ${esc(data.verkheiti)}</title>
<style>
  /*
   * @page margin: 0 eliminates the browser-native print header/footer strip entirely.
   * This removes the "Gunnars Notebook" app title and any URL that WebView2 injects.
   * Body margin provides the visual page margin instead.
   */
  @page { size: A4 portrait; margin: 0mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Calibri', 'Arial', sans-serif;
    font-size: 9pt;
    color: #111827;
    line-height: 1.4;
    margin: 16mm 16mm 14mm 16mm;
  }
  h2 { font-size: 12pt; font-weight: 700; color: #1e3a5f; margin-bottom: 6px; }
  h3 { font-size: 9.5pt; font-weight: 700; color: #1e3a5f; margin-bottom: 4px; border-bottom: 1.5px solid #1e3a5f; padding-bottom: 2px; }
  table { width: 100%; border-collapse: collapse; }
  .section { margin-bottom: 12px; }
  .meta-table td { padding: 3px 8px; border: 1px solid #d1d5db; vertical-align: top; }
  .meta-table td:first-child { background: #f0f4f8; font-weight: 600; width: 38%; }
  .sig-box { border: 1px solid #d1d5db; padding: 10px 12px; min-height: 60px; }
  .highlight { background: #1e3a5f; color: #fff; font-weight: 700; }
  .total-row td { font-weight: 700; background: #f0f4f8; }
  .grand-total td { font-weight: 700; background: #1e3a5f; color: #fff; font-size: 10pt; }

  /*
   * .no-break — applied to compact blocks that must never split across pages.
   * (document header, overview table, signature block, Svar Verkkaupa, cost totals)
   * Long-text sections (Lýsing, Áhrif, Tilvísanir) deliberately omit this class.
   */
  .no-break {
    break-inside: avoid;
    page-break-inside: avoid;
  }

  /* Keep cost table thead attached to the first data row */
  thead { break-after: avoid; page-break-after: avoid; }

  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
</head>
<body>

<!-- ═══════════════ DOCUMENT HEADER ═══════════════ -->
<!-- no-break: header is compact and must stay whole on first page -->
<div class="no-break" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;padding-bottom:10px;border-bottom:2.5px solid #1e3a5f">
  <div>
    <img src="${verkisLogoUrl}" alt="Verkís" style="height:40px;object-fit:contain">
  </div>
  <div style="text-align:center">
    <div style="font-size:13pt;font-weight:700;color:#1e3a5f">${L.docTitle}</div>
    <div style="font-size:8pt;color:#6b7280;margin-top:2px">${data.sentAGrunvelli ? `${L.printSentBasedOn} ${esc(data.sentAGrunvelli)}` : ''}</div>
  </div>
  <div style="text-align:right;font-size:8pt;color:#374151">
    <div><strong>${L.notificationNo}:</strong> ${esc(data.tilkynningNr)}</div>
    <div><strong>${L.issueNo}:</strong> ${esc(data.utgafaNr)}</div>
    <div><strong>${L.date}:</strong> ${fmtDate(data.dagsetning)}</div>
  </div>
</div>

<!-- ═══════════════ SECTION 1: PROJECT INFO ═══════════════ -->
<!-- no-break: compact 4-row table, always fits on one page -->
<div class="section no-break">
  <h3>${L.sectionProject}</h3>
  <table class="meta-table" style="margin-top:6px">
    <tr>
      <td>${L.projectName}</td>
      <td style="font-weight:700">${esc(data.verkheiti)}</td>
      <td>${L.projectNo}</td>
      <td style="font-weight:700">${esc(data.verknumer)}</td>
    </tr>
    <tr>
      <td>${L.workPortion}</td>
      <td>${esc(data.verkhluti)}</td>
      <td>${L.client}</td>
      <td>${esc(data.verkkaupi)}</td>
    </tr>
    <tr>
      <td>${L.clientPm}</td>
      <td>${esc(data.verkefnisstjoriVerkkaupa)}</td>
      <td>${L.verkisPm}</td>
      <td>${esc(data.verkefnisstjoriVerkis)}</td>
    </tr>
    <tr>
      <td>${L.distribution}</td>
      <td colspan="3">${esc(data.dreifing)}</td>
    </tr>
  </table>
</div>

<!-- ═══════════════ SECTION 2: OVERVIEW ═══════════════ -->
<!-- no-break: compact 2-row table -->
<div class="section no-break">
  <h3>${L.sectionOverview}</h3>
  <table class="meta-table" style="margin-top:6px">
    <tr>
      <td>${L.printChangeTitle}</td>
      <td style="font-weight:700">${esc(data.heitiBreytingar)}</td>
      <td>${L.printType}</td>
      <td>${esc(data.tegund)}</td>
    </tr>
    <tr>
      <td>${L.printReason}</td>
      <td>${esc(data.forsendurBreytingar)}</td>
      <td>${L.printAffects}</td>
      <td>${esc(data.ahrifA)}</td>
    </tr>
  </table>
</div>

<!-- ═══════════════ SECTION 3: DESCRIPTION ═══════════════ -->
<!--
  NO no-break here — Lýsing breytingar can be many pages long.
  The h3 heading is kept with the first line via break-after:avoid on the heading.
-->
<div class="section">
  <h3 style="break-after:avoid;page-break-after:avoid">${L.printSectionDesc}</h3>
  <div style="margin-top:6px;font-weight:600;color:#374151;margin-bottom:4px;font-size:8.5pt;break-after:avoid;page-break-after:avoid">${L.printDescLabel}</div>
  <div style="border:1px solid #d1d5db;padding:8px 10px;min-height:50px;background:#fff;white-space:pre-wrap;font-size:8.5pt;line-height:1.5">${esc(data.lysingBreytingar)}</div>
</div>

<!-- ═══════════════ SECTION 4: COST TABLE ═══════════════ -->
<!--
  Totals are intentionally placed OUTSIDE the <table> as a separate no-break block.
  Using <tfoot> caused the totals to repeat on every printed page when the table
  spans multiple pages (standard Chromium/WebView2 tfoot-repeat behaviour).
-->
<div class="section">
  <h3 style="break-after:avoid;page-break-after:avoid">${L.sectionCost}</h3>
  <table style="margin-top:6px;border:1px solid #d1d5db;border-bottom:none">
    <thead>
      <tr class="highlight">
        <th style="padding:6px 8px;text-align:left;border:1px solid #4b6fa8">${L.printWorkItem}</th>
        <th style="padding:6px 8px;text-align:center;border:1px solid #4b6fa8;white-space:nowrap">${L.printHoursHeader}</th>
        <th style="padding:6px 8px;text-align:right;border:1px solid #4b6fa8;white-space:nowrap">${L.printRateHeader}</th>
        <th style="padding:6px 8px;text-align:right;border:1px solid #4b6fa8;white-space:nowrap">${L.printCostHeader}</th>
      </tr>
    </thead>
    <tbody>
      ${costRows || `<tr><td colspan="4" style="padding:10px;text-align:center;color:#9ca3af;border:1px solid #d1d5db">${L.printNoCostLines}</td></tr>`}
    </tbody>
  </table>
  <!-- Totals block — outside the table so it never repeats on multi-page tables -->
  <div class="no-break" style="border:1px solid #d1d5db;border-top:2px solid #9ca3af">
    <table style="border-collapse:collapse;width:100%">
      <tr class="total-row">
        <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;width:70%" colspan="2">
          ${totalHours > 0 ? `<span style="font-weight:600">${formatNumber(totalHours)} ${L.printAllHours}</span>` : ''}
        </td>
        <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;width:17%">${L.printTotalExVat}</td>
        <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;font-family:monospace;white-space:nowrap;width:13%">${formatIsk(allsAnVsk)}</td>
      </tr>
      <tr class="total-row">
        <td colspan="3" style="padding:6px 8px;border:1px solid #d1d5db;text-align:right">${data.vskProsenta}% ${L.printVat}</td>
        <td style="padding:6px 8px;border:1px solid #d1d5db;text-align:right;font-family:monospace;white-space:nowrap">${formatIsk(vsk)}</td>
      </tr>
      <tr class="grand-total">
        <td colspan="3" style="padding:7px 8px;border:1px solid #4b6fa8;text-align:right">${L.printTotalIncVat}</td>
        <td style="padding:7px 8px;border:1px solid #4b6fa8;text-align:right;font-family:monospace;white-space:nowrap">${formatIsk(allsMVsk)}</td>
      </tr>
    </table>
  </div>
</div>

${data.tilvísanir ? `
<!-- ═══════════════ SECTION 5: REFERENCES ═══════════════ -->
<!-- No no-break — references can be a long list -->
<div class="section">
  <h3 style="break-after:avoid;page-break-after:avoid">${L.printRefs}</h3>
  <div style="margin-top:6px;border:1px solid #d1d5db;padding:6px 10px;background:#f9fafb;font-size:8.5pt;white-space:pre-wrap">${esc(data.tilvísanir)}</div>
</div>
` : ''}

<!-- ═══════════════ SECTION 6: IMPACTS ═══════════════ -->
<!-- No no-break on the section — impacts can be long across multiple rows.
     Each individual <tr> is allowed to break naturally. -->
${(data.ahrifThokun || data.ahrifFramvinda || data.ahrifAfurdir || data.ahrifOryggi || data.ahrifAnnad || data.lysingAgerda) ? `
<div class="section">
  <h3 style="break-after:avoid;page-break-after:avoid">${L.printImpacts}</h3>
  <table class="meta-table" style="margin-top:6px">
    ${impactRow(L.printFeeImpact, data.ahrifThokun)}
    ${impactRow(L.printScheduleImpact, data.ahrifFramvinda)}
    ${impactRow(L.printDeliverables, data.ahrifAfurdir)}
    ${impactRow(L.printSafety, data.ahrifOryggi)}
    ${impactRow(L.printOther, data.ahrifAnnad)}
    ${data.lysingAgerda ? impactRow(L.printActions, data.lysingAgerda) : ''}
  </table>
</div>
` : ''}

<!-- ═══════════════ SECTION 7: VERKÍS SIGNATURE ═══════════════ -->
<!-- no-break: signature block is compact and looks bad split -->
<div class="section no-break">
  <h3>${L.printSig}</h3>
  <div style="margin-top:8px;display:flex;gap:20px">
    <div style="flex:1">
      <div style="font-size:8pt;color:#6b7280;margin-bottom:4px">${L.printOnBehalf}</div>
      <div class="sig-box">
        <div style="font-weight:600">${esc(data.verkefnisstjoriVerkis || data.undirskriftVerkis)}</div>
        ${data.undirskriftVerkis && data.undirskriftVerkis !== data.verkefnisstjoriVerkis ? `<div style="color:#6b7280;font-size:8pt;margin-top:2px">${esc(data.undirskriftVerkis)}</div>` : ''}
        <div style="border-top:1px solid #d1d5db;margin-top:30px;padding-top:4px;font-size:8pt;color:#6b7280">${L.printDateLine}</div>
      </div>
    </div>
    <div style="flex:1">
      <div style="font-size:8pt;color:#6b7280;margin-bottom:4px">${L.printConfirmation}</div>
      <div class="sig-box">
        <div style="font-size:8pt;color:#9ca3af">${L.printSignature}</div>
        <div style="border-top:1px solid #d1d5db;margin-top:30px;padding-top:4px;font-size:8pt;color:#6b7280">${L.printDateLine}</div>
      </div>
    </div>
  </div>
</div>

<!-- ═══════════════ SECTION 8: CLIENT RESPONSE ═══════════════ -->
<!--
  no-break: this is the most important box to keep whole.
  It's compact by design and must never split across pages.
  break-before: auto allows it to start anywhere, but once started it stays whole.
-->
<div class="section no-break" style="margin-top:16px;border:2px solid #1e3a5f;border-radius:4px;padding:12px;break-before:auto;page-break-before:auto">
  <div style="font-weight:700;font-size:10pt;color:#1e3a5f;margin-bottom:4px">${L.printClientResponse}</div>
  <div style="font-size:8pt;color:#6b7280;margin-bottom:10px">${L.printClientNote}</div>

  <table style="width:100%;margin-bottom:10px">
    <tr>
      <td style="width:18px;vertical-align:top;padding-top:1px">☐</td>
      <td>
        <div style="font-weight:600">${L.printApproved}</div>
        <div style="font-size:8pt;color:#6b7280;margin-top:2px">${L.printClientComments}</div>
        <div style="font-size:8pt;color:#6b7280;margin-top:4px">${L.printDateLine}</div>
      </td>
    </tr>
  </table>

  <table style="width:100%;margin-bottom:10px">
    <tr>
      <td style="width:18px;vertical-align:top;padding-top:1px">☐</td>
      <td>
        <div style="font-weight:600">${L.printNotApproved}</div>
        <div style="font-size:8pt;color:#6b7280;margin-top:2px">${L.printClientComments}</div>
        <div style="font-size:8pt;color:#6b7280;margin-top:4px">${L.printDateLine}</div>
      </td>
    </tr>
  </table>

  <div style="display:flex;gap:20px;margin-top:12px">
    <div style="flex:1">
      <div style="font-size:8pt;color:#6b7280;margin-bottom:4px">${L.printOnBehalfOf} ${esc(data.verkkaupi)}</div>
      <div class="sig-box" style="min-height:50px">
        <div style="font-weight:600">${esc(data.verkefnisstjoriVerkkaupa)}</div>
        <div style="border-top:1px solid #d1d5db;margin-top:26px;padding-top:4px;font-size:8pt;color:#6b7280">${L.printDateLine}</div>
      </div>
    </div>
  </div>
</div>

<!-- Footer — appears once at the end of the document (last page) -->
<div style="margin-top:16px;padding-top:8px;border-top:1px solid #e5e7eb;display:flex;justify-content:space-between;font-size:7.5pt;color:#9ca3af">
  <span>Verkís hf. · ${L.printFooter}</span>
  <span>${L.printNotifNo} ${esc(data.tilkynningNr)} · ${L.printIssue} ${esc(data.utgafaNr)} · ${fmtDate(data.dagsetning)}</span>
</div>

</body>
</html>`;
}
