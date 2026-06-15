/**
 * Meeting Minutes — A4 print renderer
 * Verkís format FS-013-05
 *
 * Supports IS and EN via getMeetingLabels().
 * Blue text for isNew items, black italic for carried-forward items.
 * Same @page margin strategy as ChangeNotificationPrint.ts.
 */

import { type MeetingMinutesData, getMeetingLabels } from './meetingMinutesTypes';
import verkisLogoUrl from '../../assets/verkis-logo.png';

function esc(s: string | undefined | null): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

function fmtDate(iso: string, lang: string): string {
  if (!iso) return '—';
  try {
    const [y, m, d] = iso.split('-');
    return lang === 'is' ? `${d}.${m}.${y}` : `${d}/${m}/${y}`;
  } catch { return iso; }
}

export function buildMeetingMinutesHtml(data: MeetingMinutesData): string {
  const L = getMeetingLabels(data.language);
  const lang = data.language;

  const attendeeRows = data.attendees.map((a, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="padding:5px 8px;border:1px solid #d1d5db">${esc(a.name)}</td>
      <td style="padding:5px 8px;border:1px solid #d1d5db">${esc(a.company)}</td>
      <td style="padding:5px 8px;border:1px solid #d1d5db;color:#2563eb">${esc(a.email)}</td>
      <td style="padding:5px 8px;border:1px solid #d1d5db;white-space:nowrap">${esc(a.phone)}</td>
      <td style="padding:5px 8px;border:1px solid #d1d5db;text-align:center;font-weight:700;color:${a.present ? '#16a34a' : '#94a3b8'}">${a.present ? L.yes : ''}</td>
    </tr>
  `).join('');

  const itemRows = data.items.map((item, i) => {
    const isNew = item.isNew !== false;
    const rowBg = i % 2 === 0 ? '#fff' : '#f8fafc';
    const topicStyle = isNew
      ? 'color:#2563eb;'
      : 'color:#374151;font-style:italic;';
    const badge = isNew
      ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:3px;font-size:7pt;font-weight:700;background:#dbeafe;color:#1d4ed8;font-style:normal">${L.newBadge}</span>`
      : `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:3px;font-size:7pt;font-weight:600;background:#f1f5f9;color:#64748b;font-style:normal">${L.carriedBadge}</span>`;
    // Format content bullets — preserve line breaks and add bullet prefix if not already present
    const contentHtml = item.content?.trim()
      ? item.content.split('\n')
          .filter(l => l.trim())
          .map(l => {
            const line = l.trim();
            const hasBullet = line.startsWith('•') || line.startsWith('-') || line.startsWith('·');
            return `<div style="padding:1px 0;font-size:8pt;color:#374151;line-height:1.4">${hasBullet ? '' : '• '}${esc(line)}</div>`;
          }).join('')
      : '';
    return `
    <tr style="background:${rowBg};break-inside:avoid;page-break-inside:avoid">
      <td style="padding:6px 8px;border:1px solid #d1d5db;vertical-align:top;font-weight:700;font-size:8.5pt;white-space:nowrap;color:#374151">${esc(item.itemNo)}</td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;vertical-align:top">
        <div style="${topicStyle}font-size:8.5pt;font-weight:600;margin-bottom:${contentHtml ? '4px' : '0'}">${esc(item.topic)}${badge}</div>
        ${contentHtml ? `<div style="margin-top:2px;padding-left:4px;border-left:2px solid #e2e8f0">${contentHtml}</div>` : ''}
      </td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;vertical-align:top;white-space:nowrap;font-size:8.5pt">${esc(item.actionBy)}</td>
      <td style="padding:6px 8px;border:1px solid #d1d5db;vertical-align:top;white-space:nowrap;font-size:8.5pt">${item.dateRequired ? fmtDate(item.dateRequired, lang) : ''}</td>
    </tr>
  `}).join('');

  const meetingFullTitle = [data.meetingTitle, data.meetingNo ? `NO. ${data.meetingNo}` : ''].filter(Boolean).join(' ');

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${esc(L.docTitle)} — ${esc(data.projectName || data.projectNo)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 portrait;margin:0mm}
  body{
    font-family:'Calibri','Segoe UI',Arial,sans-serif;
    font-size:9pt;color:#111827;line-height:1.4;
    margin:14mm 15mm 14mm 15mm;
  }
  h2{font-size:11pt;font-weight:700;color:#1e3a5f;margin-bottom:4px}
  h3{font-size:9pt;font-weight:700;color:#1e3a5f;margin-bottom:3px;border-bottom:1.5px solid #1e3a5f;padding-bottom:2px}
  table{width:100%;border-collapse:collapse}
  .section{margin-bottom:10px}
  .no-break{break-inside:avoid;page-break-inside:avoid}
  thead{break-after:avoid;page-break-after:avoid}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head>
<body>

<!-- ═══ HEADER ═══ -->
<div class="no-break" style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:12px;padding-bottom:10px;border-bottom:2.5px solid #1e3a5f">
  <div>
    <img src="${verkisLogoUrl}" alt="Verkís" style="height:36px;object-fit:contain">
  </div>
  <div style="text-align:center">
    <div style="font-size:14pt;font-weight:800;color:#1e3a5f;letter-spacing:0.02em">${esc(meetingFullTitle)}</div>
    <div style="font-size:9pt;color:#374151;margin-top:3px;font-weight:600">${esc(data.projectName)}</div>
  </div>
  <div style="text-align:right;font-size:7.5pt;color:#374151">
    <div style="color:#6b7280;font-size:7pt">${esc(L.docRef)}</div>
  </div>
</div>

<!-- ═══ PROJECT INFO GRID ═══ -->
<div class="section no-break">
  <table style="border:1px solid #d1d5db;font-size:8.5pt">
    <tr>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700;width:90px">${L.projectNo}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db;width:160px">${esc(data.projectNo)}</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700;width:70px">${L.date}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db">${fmtDate(data.date, lang)}</td>
    </tr>
    <tr>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700">${L.package}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db">${esc(data.package)}</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700">${L.nr}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db">${esc(data.nr)}</td>
    </tr>
    <tr>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700">${L.location}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db" colspan="3">${esc(data.location)}</td>
    </tr>
    <tr>
      <td style="padding:4px 8px;border:1px solid #d1d5db;background:#f0f4f8;font-weight:700">${L.meetingTime}:</td>
      <td style="padding:4px 8px;border:1px solid #d1d5db" colspan="3">${data.timeStart ? `${esc(data.timeStart)} – ${esc(data.timeEnd)}` : '—'}</td>
    </tr>
  </table>
</div>

<!-- ═══ ATTENDEES TABLE ═══ -->
<div class="section no-break" style="margin-top:10px">
  <table style="border:1px solid #d1d5db;font-size:8.5pt">
    <thead>
      <tr style="background:#1e3a5f;color:#fff">
        <th style="padding:5px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em">${L.name}</th>
        <th style="padding:5px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em">${L.company}</th>
        <th style="padding:5px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em">${L.email}</th>
        <th style="padding:5px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em">${L.phone}</th>
        <th style="padding:5px 8px;text-align:center;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em;white-space:nowrap">${L.present}</th>
      </tr>
    </thead>
    <tbody>
      ${attendeeRows || `<tr><td colspan="5" style="padding:8px;text-align:center;color:#94a3b8;border:1px solid #d1d5db;font-style:italic">—</td></tr>`}
    </tbody>
  </table>
</div>

<!-- ═══ COPIES TO ═══ -->
${data.copiesTo ? `
<div class="section no-break" style="margin-top:6px;font-size:8.5pt">
  <strong>${L.copiesTo}:</strong> ${esc(data.copiesTo)}
</div>
` : ''}

<!-- ═══ LEGEND ═══ -->
<div style="margin-top:8px;margin-bottom:10px;font-size:7.5pt;color:#6b7280;font-style:italic;border-left:3px solid #e5e7eb;padding-left:8px">
  <span style="color:#2563eb;font-weight:600;font-style:normal">${lang === 'is' ? 'Nýr texti' : 'New text'}</span> ${lang === 'is' ? 'með bláum lit.' : 'in blue colour.'}&nbsp;&nbsp;
  <span style="font-style:italic;color:#374151">${lang === 'is' ? 'Texti frá fyrri fundargerð' : 'Text from earlier meeting'}</span> ${lang === 'is' ? 'með svörtum skáletu.' : 'in black "Italic" font.'}
</div>

<!-- ═══ ITEMS TABLE ═══ -->
<div class="section">
  <table style="border:1px solid #d1d5db">
    <thead>
      <tr style="background:#1e3a5f;color:#fff">
        <th style="padding:6px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em;width:70px">${L.itemNo}</th>
        <th style="padding:6px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em">${L.topicConclusion}</th>
        <th style="padding:6px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em;width:100px">${L.actionBy}</th>
        <th style="padding:6px 8px;text-align:left;border:1px solid #4b6fa8;font-size:7.5pt;font-weight:700;letter-spacing:.04em;width:85px">${L.dateRequired}</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows || `<tr><td colspan="4" style="padding:12px;text-align:center;color:#94a3b8;border:1px solid #d1d5db;font-style:italic">—</td></tr>`}
    </tbody>
  </table>
</div>

<!-- ═══ FOOTER ═══ -->
<div class="no-break" style="margin-top:14px;padding:10px 12px;border:1px solid #d1d5db;background:#f8fafc;font-size:8.5pt">
  ${data.attachments ? `<div style="margin-bottom:6px"><strong>${L.attachments}:</strong> ${esc(data.attachments)}</div>` : ''}
  <div style="display:flex;gap:30px;flex-wrap:wrap">
    ${data.meetingEnded ? `<div><strong>${L.meetingEnded}:</strong> ${esc(data.meetingEnded)}</div>` : ''}
    ${data.nextMeeting ? `<div><strong>${L.nextMeeting}:</strong> ${esc(data.nextMeeting)}</div>` : ''}
  </div>
</div>

<!-- ═══ SIGNATURE ═══ -->
<div class="no-break" style="margin-top:16px">
  <div style="font-size:8.5pt;font-weight:600;color:#374151;margin-bottom:6px">${L.minutedBy}</div>
  <div style="display:flex;gap:30px">
    <div>
      <div style="border-bottom:1px solid #374151;width:200px;margin-bottom:3px;min-height:28px;font-size:8.5pt">${esc(data.minutedBy)}</div>
      <div style="font-size:7.5pt;color:#6b7280">${L.name2}</div>
    </div>
  </div>
</div>

<!-- ═══ PAGE FOOTER ═══ -->
<div style="margin-top:16px;padding-top:6px;border-top:1px solid #e5e7eb;display:flex;justify-content:space-between;font-size:7pt;color:#9ca3af">
  <span>Verkís hf. · ${esc(L.docTitle)} · ${esc(L.docRef)}</span>
  <span>${esc(meetingFullTitle)}${data.date ? ' · ' + fmtDate(data.date, lang) : ''}</span>
</div>

</body>
</html>`;
}
