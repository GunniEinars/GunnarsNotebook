/**
 * Tilkynning um breytingu í verkefni — Word (.docx) export
 *
 * Produces a fully editable, self-calculating Word document that matches the
 * Verkís form (the same layout the A4 print / PDF produces), with REAL Word
 * tables and REAL formula fields so the cost table keeps calculating inside Word.
 *
 * This is a browser port of the proven Node generator in
 *   C:\Users\goe\Build\Formatting\Format M-Hús\generator\
 * (hand-authored WordprocessingML zipped with JSZip). The hard-won lessons kept
 * intact:
 *   - Real <w:tbl> tables (user can right-click → insert/delete rows).
 *   - The money column is Word formula fields, not typed numbers:
 *       line cost   = B{row}*C{row}   (hours × rate)
 *       Alls án VSK = SUM(ABOVE)      (bookmarked so VAT/total survive row edits)
 *       VSK         = allsanvsk * f   (f from vskProsenta)
 *       Alls m/VSK  = allsanvsk * (1+f)
 *   - <w:updateFields/> so Word offers to recalc on open (Ctrl+A, F9 recalcs).
 *   - Repeating header row on multi-page cost tables (<w:tblHeader/>).
 *   - is-IS document language; '.' thousands grouping (Icelandic convention).
 *
 * The real Verkís logo PNG is embedded when it can be read; otherwise it falls
 * back to the text wordmark used by the original generator.
 */

import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import {
  type ChangeNotificationData,
  computeTotals,
  lineAmount,
  getTilkynningLabels,
} from './changeNotificationTypes';

// Vite resolves this PNG import to a tauri://localhost/... URL at runtime.
import verkisLogoUrl from '../../assets/verkis-logo.png';

// ── Brand / layout constants (from generator/lib.js) ───────────────────────────
const NAVY = '2E4F6E';
const GREY = '808080';
const GREY_L = 'A6A6A6';
const BORDER = 'BFBFBF';
const BLACK = '1A1A1A';
const RED = 'E2231A';
const FONT = 'Calibri';

const PAGE_W = 11906;
const PAGE_H = 16838; // A4 portrait, twips
const M_LR = 1080;
const M_TB = 720;
const CONTENT_W = PAGE_W - 2 * M_LR; // 9746

// Numeric picture: under the Icelandic machine locale the grouping symbol is '.'.
const PIC = `#.##0' kr.'`;

const KV_GRID = [2660, 2686, 2300, 2100]; // label | value | label | value
const COST_GRID = [4400, 1728, 1872, 1746]; // desc | klst | tímagjald | kostnaður
const AHRIF_GRID = [2900, 6846];

let _bmId = 100;
function nextBmId(): number {
  return _bmId++;
}

// ── Low-level XML helpers (from generator/lib.js) ──────────────────────────────

function esc(s: string | number): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rPr(o: any = {}): string {
  const f = o.font || FONT;
  let s = `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`;
  if (o.b) s += '<w:b/><w:bCs/>';
  if (o.i) s += '<w:i/><w:iCs/>';
  if (o.caps) s += '<w:caps/>';
  if (o.color) s += `<w:color w:val="${o.color}"/>`;
  if (o.spacing) s += `<w:spacing w:val="${o.spacing}"/>`;
  if (o.sz) s += `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>`;
  if (o.u) s += `<w:u w:val="single"${o.uColor ? ` w:color="${o.uColor}"` : ''}/>`;
  return `<w:rPr>${s}</w:rPr>`;
}

// a normal text run; supports \n as a soft line break
function run(text: string | number, o: any = {}): string {
  const parts = String(text ?? '').split('\n');
  let body = '';
  parts.forEach((p, i) => {
    if (i > 0) body += '<w:br/>';
    body += `<w:t xml:space="preserve">${esc(p)}</w:t>`;
  });
  return `<w:r>${rPr(o)}${body}</w:r>`;
}

// underlined "fill-in" line of the given length (in spaces)
function lineRun(len: number, o: any = {}): string {
  return (
    `<w:r>${rPr({ ...o, u: true, uColor: o.uColor || GREY_L, color: o.color || GREY_L })}` +
    `<w:t xml:space="preserve">${' '.repeat(len)}</w:t></w:r>`
  );
}

// formula field. instr e.g. '=B2*C2'; cached = text shown until F9 recalc.
function formulaField(instr: string, cached: string, o: any = {}): string {
  const full = ` ${instr} ${o.picture ? `\\# "${o.picture}" ` : ''}`;
  const rp = rPr(o);
  return (
    `<w:r>${rp}<w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r>${rp}<w:instrText xml:space="preserve">${esc(full)}</w:instrText></w:r>` +
    `<w:r>${rp}<w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r>${rp}<w:t xml:space="preserve">${esc(cached)}</w:t></w:r>` +
    `<w:r>${rp}<w:fldChar w:fldCharType="end"/></w:r>`
  );
}

function wrapBookmark(name: string, inner: string): string {
  const id = nextBmId();
  return `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${inner}<w:bookmarkEnd w:id="${id}"/>`;
}

function para(content: string | string[], o: any = {}): string {
  const runs = Array.isArray(content) ? content.join('') : content;
  let p = '';
  if (o.keepNext) p += '<w:keepNext/>';
  if (o.bdrBottom) {
    p += `<w:pBdr><w:bottom w:val="single" w:sz="${o.bdrBottom.sz || 6}" w:space="${o.bdrBottom.space != null ? o.bdrBottom.space : 2}" w:color="${o.bdrBottom.color || NAVY}"/></w:pBdr>`;
  }
  if (o.shd) p += `<w:shd w:val="clear" w:color="auto" w:fill="${o.shd}"/>`;
  const before = o.before != null ? o.before : 0;
  const after = o.after != null ? o.after : 0;
  let sp = `w:before="${before}" w:after="${after}"`;
  if (o.line) sp += ` w:line="${o.line}" w:lineRule="auto"`;
  p += `<w:spacing ${sp}/>`;
  if (o.ind) p += `<w:ind${o.ind.left != null ? ` w:left="${o.ind.left}"` : ''}${o.ind.right != null ? ` w:right="${o.ind.right}"` : ''}/>`;
  if (o.jc) p += `<w:jc w:val="${o.jc}"/>`;
  return `<w:p><w:pPr>${p}</w:pPr>${runs}</w:p>`;
}

function spacer(sz = 120): string {
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${sz}" w:lineRule="exact"/></w:pPr></w:p>`;
}

function cellBorders(b: any): string {
  const def = { val: 'single', sz: 4, space: 0, color: BORDER };
  const side = (name: string, cfg: any): string => {
    if (!cfg) return `<w:${name} w:val="nil"/>`;
    const c = cfg === true ? def : { ...def, ...cfg };
    return `<w:${name} w:val="${c.val}" w:sz="${c.sz}" w:space="${c.space}" w:color="${c.color}"/>`;
  };
  const sides = b === true ? { top: true, left: true, bottom: true, right: true } : b;
  return `<w:tcBorders>${side('top', sides.top)}${side('left', sides.left)}${side('bottom', sides.bottom)}${side('right', sides.right)}</w:tcBorders>`;
}

function cell(c: any): string {
  if (typeof c === 'string') return c;
  let pr = `<w:tcW w:type="dxa" w:w="${c.w || 0}"/>`;
  if (c.span) pr += `<w:gridSpan w:val="${c.span}"/>`;
  if (c.vMerge) pr += `<w:vMerge w:val="${c.vMerge}"/>`;
  if (c.borders !== undefined) pr += cellBorders(c.borders);
  if (c.shd) pr += `<w:shd w:val="clear" w:color="auto" w:fill="${c.shd}"/>`;
  const pad = c.pad || {};
  pr +=
    `<w:tcMar>` +
    `<w:top w:type="dxa" w:w="${pad.t != null ? pad.t : 40}"/>` +
    `<w:left w:type="dxa" w:w="${pad.l != null ? pad.l : 108}"/>` +
    `<w:bottom w:type="dxa" w:w="${pad.b != null ? pad.b : 40}"/>` +
    `<w:right w:type="dxa" w:w="${pad.r != null ? pad.r : 108}"/>` +
    `</w:tcMar>`;
  pr += `<w:vAlign w:val="${c.valign || 'top'}"/>`;
  const paras = c.paras && c.paras.length ? c.paras.join('') : '<w:p/>';
  return `<w:tc><w:tcPr>${pr}</w:tcPr>${paras}</w:tc>`;
}

function row(r: any): string {
  if (typeof r === 'string') return r;
  let pr = '';
  if (r.header) pr += '<w:tblHeader/>';
  if (r.height) pr += `<w:trHeight w:val="${r.height}"${r.exact ? ' w:hRule="exact"' : ' w:hRule="atLeast"'}/>`;
  const trPr = pr ? `<w:trPr>${pr}</w:trPr>` : '';
  return `<w:tr>${trPr}${r.cells.map(cell).join('')}</w:tr>`;
}

function table(t: any): string {
  const grid = t.grid.map((w: number) => `<w:gridCol w:w="${w}"/>`).join('');
  let bdr = '';
  if (t.borders) {
    const def = { val: 'single', sz: 4, space: 0, color: BORDER };
    const o = t.borders === true ? {} : t.borders;
    const g = (name: string): string => {
      const c = { ...def, ...(o[name] || {}) };
      return `<w:${name} w:val="${c.val}" w:sz="${c.sz}" w:space="${c.space}" w:color="${c.color}"/>`;
    };
    bdr = `<w:tblBorders>${g('top')}${g('left')}${g('bottom')}${g('right')}${g('insideH')}${g('insideV')}</w:tblBorders>`;
  } else {
    bdr =
      `<w:tblBorders>` +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((n) => `<w:${n} w:val="nil"/>`).join('') +
      `</w:tblBorders>`;
  }
  const total = t.grid.reduce((a: number, b: number) => a + b, 0);
  let pr = `<w:tblW w:type="dxa" w:w="${total}"/>`;
  pr += `<w:jc w:val="left"/>`;
  pr += bdr;
  pr += `<w:tblLayout w:type="fixed"/>`;
  pr += `<w:tblCellMar><w:top w:type="dxa" w:w="40"/><w:left w:type="dxa" w:w="108"/><w:bottom w:type="dxa" w:w="40"/><w:right w:type="dxa" w:w="108"/></w:tblCellMar>`;
  pr += `<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/>`;
  return `<w:tbl><w:tblPr>${pr}</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${t.rows.map(row).join('')}</w:tbl>`;
}

// number → "1.234.567" (Icelandic: period as thousands separator)
function num(n: number): string {
  const neg = n < 0;
  let s = String(Math.round(Math.abs(n)));
  s = s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + s;
}
function kr(n: number): string {
  return num(n) + ' kr.';
}

// picture-safe VAT factors, comma decimal (matches the proven generator formulas)
function commaDecimal(n: number): string {
  return String(n).replace('.', ',');
}

// ── Logo drawing run ───────────────────────────────────────────────────────────

const PX_TO_EMU = 9525;

function logoDrawingRun(relId: string, cx: number, cy: number): string {
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="1" name="Verkís logo"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="Verkís logo"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

// text wordmark fallback (from generator/sections.js headerBand)
function logoWordmarkRuns(): string {
  return (
    run('✳', { color: RED, b: true, sz: 40 }) +
    run(' VERKÍS', { color: NAVY, b: true, sz: 36, spacing: 10 })
  );
}

interface LoadedLogo {
  relId: string;
  cx: number;
  cy: number;
  bytes: Uint8Array;
}

async function loadLogo(): Promise<LoadedLogo | null> {
  try {
    const res = await fetch(verkisLogoUrl);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    // PNG signature check + IHDR dimensions (bytes 16..24)
    if (bytes.length < 24 || dv.getUint32(0) !== 0x89504e47) return null;
    const w = dv.getUint32(16);
    const h = dv.getUint32(20);
    if (!w || !h) return null;
    const targetH = 40; // px — matches the print header logo height
    const cy = Math.round(targetH * PX_TO_EMU);
    const cx = Math.round(targetH * (w / h) * PX_TO_EMU);
    return { relId: 'rIdLogo', cx, cy, bytes };
  } catch {
    return null;
  }
}

// ── Section renderers (from generator/sections.js) ─────────────────────────────

interface KvCell {
  t: string;
  b?: boolean;
  span?: number;
  lines?: string[];
}

function headerBand(meta: any, logoParaRuns: string): string {
  const logo = [para(logoParaRuns, { after: 0, jc: 'left' })];
  const title = [
    para([run(meta.docTitle, { b: true, color: NAVY, sz: 28 })], { jc: 'center', after: 20 }),
    para([run(meta.subtitle, { i: true, color: GREY, sz: 16 })], { jc: 'center', after: 0 }),
  ];
  const right = [
    para([run(`${meta.notifNoLabel}: `, { color: BLACK, sz: 16 }), run(meta.tnr, { b: true, color: BLACK, sz: 16 })], { jc: 'right', after: 20 }),
    para([run(`${meta.issueLabel}: `, { color: BLACK, sz: 16 }), run(meta.utg, { b: true, color: BLACK, sz: 16 })], { jc: 'right', after: 20 }),
    para([run(`${meta.dateLabel}: `, { color: BLACK, sz: 16 }), run(meta.dags, { b: true, color: BLACK, sz: 16 })], { jc: 'right', after: 0 }),
  ];
  const t = table({
    grid: [3400, 3946, 2400],
    borders: false,
    rows: [
      row({
        cells: [
          { w: 3400, valign: 'center', paras: logo },
          { w: 3946, valign: 'center', paras: title },
          { w: 2400, valign: 'center', paras: right },
        ],
      }),
    ],
  });
  const rule = para([], { bdrBottom: { sz: 18, color: NAVY, space: 1 }, before: 40, after: 120 });
  return t + rule;
}

function sectionTitle(text: string): string {
  return para([run(text, { b: true, color: NAVY, sz: 21 })], { before: 160, after: 0, bdrBottom: { sz: 8, color: NAVY, space: 3 } });
}

function kvTable(rowsSpec: KvCell[][]): string {
  const rows = rowsSpec.map((spec) => {
    let col = 0;
    const cells = spec.map((cspec) => {
      const span = cspec.span || 1;
      let w = 0;
      for (let i = 0; i < span; i++) w += KV_GRID[col + i] || 0;
      col += span;
      const paras = (cspec.lines || [cspec.t]).map((t, i) => para([run(t, { b: cspec.b, color: BLACK, sz: 20 })], { before: i ? 10 : 0, after: 0 }));
      return { w, span: span > 1 ? span : undefined, valign: 'center', borders: true, pad: { t: 70, b: 70, l: 110, r: 110 }, paras };
    });
    return row({ cells });
  });
  return table({ grid: KV_GRID, borders: { sz: 4, color: BORDER }, rows });
}

function prosaBox(label: string, paragraphs: string[]): string {
  const inner = paragraphs.map((p, i) => para([run(p, { color: BLACK, sz: 20 })], { before: i ? 120 : 0, after: 0, line: 264 }));
  const labelPara = para([run(label, { b: true, color: BLACK, sz: 18 })], { before: 60, after: 60 });
  const box = table({
    grid: [CONTENT_W],
    borders: { sz: 4, color: BORDER },
    rows: [row({ cells: [{ w: CONTENT_W, borders: true, pad: { t: 120, b: 120, l: 160, r: 160 }, paras: inner }] })],
  });
  return labelPara + box;
}

interface CostModelRow {
  title: string;
  desc: string[];
  note?: string;
  hours: number | null;
  rate: number | null;
  cost: number;
}
interface CostModel {
  bmName: string;
  rows: CostModelRow[];
  hoursTotal: boolean;
  hoursTotalVal: number;
  allsAnVsk: number;
  vsk: number;
  allsMVsk: number;
  vskFactor: number;
  headers: { work: string; hours: string; rate: string; cost: string };
  labels: { hoursAll: string; exVat: string; vat: string; incVat: string };
}

function costTable(model: CostModel): string {
  const bm = model.bmName;
  const rows: string[] = [];
  const hdr = (t: string, jc?: string) => ({
    w: 0,
    shd: NAVY,
    valign: 'center',
    borders: { top: { color: NAVY }, left: { color: NAVY }, bottom: { color: NAVY }, right: { color: NAVY } },
    pad: { t: 70, b: 70, l: 110, r: 110 },
    paras: [para([run(t, { b: true, color: 'FFFFFF', sz: 18 })], { jc: jc || 'left', after: 0 })],
  });
  rows.push(
    row({
      header: true,
      cells: [
        { ...hdr(model.headers.work, 'left'), w: COST_GRID[0] },
        { ...hdr(model.headers.hours, 'center'), w: COST_GRID[1] },
        { ...hdr(model.headers.rate, 'center'), w: COST_GRID[2] },
        { ...hdr(model.headers.cost, 'center'), w: COST_GRID[3] },
      ],
    }),
  );

  // data rows (table rows are 1-based; header = row 1, first data = row 2)
  model.rows.forEach((r, idx) => {
    const tableRow = idx + 2;
    const descParas: string[] = [];
    descParas.push(para([run(r.title, { b: true, color: BLACK, sz: 20 })], { after: r.desc && r.desc.length ? 30 : 0, line: 252 }));
    (r.desc || []).forEach((d) => descParas.push(para([run(d, { color: GREY, sz: 18 })], { after: 30, line: 240 })));
    if (r.note) descParas.push(para([run(r.note, { b: true, color: NAVY, sz: 18 })], { after: 0 }));

    // Plain number (no grouping): the hours column is summed by =SUM(ABOVE),
    // and with decimalSymbol="." a grouped value like "1.200" would misparse.
    const hoursTxt = r.hours == null ? '—' : String(r.hours);
    const rateTxt = r.rate == null ? '—' : kr(r.rate);
    let costRun: string;
    if (r.hours != null && r.rate != null) {
      costRun = formulaField(`=B${tableRow}*C${tableRow}`, kr(r.cost), { b: true, color: BLACK, sz: 20, picture: PIC });
    } else {
      costRun = run(kr(r.cost), { b: true, color: BLACK, sz: 20 });
    }
    rows.push(
      row({
        cells: [
          { w: COST_GRID[0], borders: true, valign: 'top', pad: { t: 80, b: 80, l: 110, r: 110 }, paras: descParas },
          { w: COST_GRID[1], borders: true, valign: 'top', pad: { t: 80, b: 80 }, paras: [para([run(hoursTxt, { color: BLACK, sz: 20 })], { jc: 'center', after: 0 })] },
          { w: COST_GRID[2], borders: true, valign: 'top', pad: { t: 80, b: 80 }, paras: [para([run(rateTxt, { color: BLACK, sz: 20 })], { jc: 'right', after: 0 })] },
          { w: COST_GRID[3], borders: true, valign: 'top', pad: { t: 80, b: 80 }, paras: [para([costRun], { jc: 'right', after: 0 })] },
        ],
      }),
    );
  });

  // summary rows -----------------------------------------------------------
  const noB = { top: false, left: false, bottom: false, right: false };
  const allsField = wrapBookmark(bm, formulaField('=SUM(ABOVE)', kr(model.allsAnVsk), { b: true, color: BLACK, sz: 20, picture: PIC }));
  if (model.hoursTotal) {
    const hoursField = formulaField('=SUM(ABOVE)', String(model.hoursTotalVal), { b: true, color: BLACK, sz: 18 });
    rows.push(
      row({
        cells: [
          { w: COST_GRID[0], borders: noB, paras: [para([], { after: 0 })] },
          { w: COST_GRID[1], borders: { top: true, bottom: true, left: true, right: true }, valign: 'center', paras: [para([hoursField, run(` ${model.labels.hoursAll}`, { b: true, color: BLACK, sz: 18 })], { jc: 'right', after: 0 })] },
          { w: COST_GRID[2], borders: true, valign: 'center', paras: [para([run(model.labels.exVat, { b: true, color: BLACK, sz: 18 })], { jc: 'right', after: 0 })] },
          { w: COST_GRID[3], borders: true, valign: 'center', paras: [para([allsField], { jc: 'right', after: 0 })] },
        ],
      }),
    );
  } else {
    rows.push(
      row({
        cells: [
          { w: COST_GRID[0] + COST_GRID[1], span: 2, borders: noB, paras: [para([], { after: 0 })] },
          { w: COST_GRID[2], borders: true, valign: 'center', paras: [para([run(model.labels.exVat, { b: true, color: BLACK, sz: 18 })], { jc: 'right', after: 0 })] },
          { w: COST_GRID[3], borders: true, valign: 'center', paras: [para([allsField], { jc: 'right', after: 0 })] },
        ],
      }),
    );
  }
  // VSK row
  const vskFactorStr = commaDecimal(model.vskFactor);
  const vskPctLabel = `${num(model.vskFactor * 100)}% ${model.labels.vat}`;
  rows.push(
    row({
      cells: [
        { w: COST_GRID[0] + COST_GRID[1], span: 2, borders: noB, paras: [para([], { after: 0 })] },
        { w: COST_GRID[2], borders: true, valign: 'center', paras: [para([run(vskPctLabel, { b: true, color: BLACK, sz: 18 })], { jc: 'right', after: 0 })] },
        { w: COST_GRID[3], borders: true, valign: 'center', paras: [para([formulaField(`=${bm}*${vskFactorStr}`, kr(model.vsk), { color: BLACK, sz: 20, picture: PIC })], { jc: 'right', after: 0 })] },
      ],
    }),
  );
  // Alls m/VSK navy bar
  const mvskFactorStr = commaDecimal(1 + model.vskFactor);
  const navyB = { top: { color: NAVY }, left: { color: NAVY }, bottom: { color: NAVY }, right: { color: NAVY } };
  rows.push(
    row({
      cells: [
        { w: COST_GRID[0] + COST_GRID[1], span: 2, shd: NAVY, borders: navyB, paras: [para([], { after: 0 })] },
        { w: COST_GRID[2], shd: NAVY, valign: 'center', borders: navyB, paras: [para([run(model.labels.incVat, { b: true, color: 'FFFFFF', sz: 18 })], { jc: 'right', after: 0 })] },
        { w: COST_GRID[3], shd: NAVY, valign: 'center', borders: navyB, paras: [para([formulaField(`=${bm}*${mvskFactorStr}`, kr(model.allsMVsk), { b: true, color: 'FFFFFF', sz: 20, picture: PIC })], { jc: 'right', after: 0 })] },
      ],
    }),
  );

  return table({ grid: COST_GRID, borders: { sz: 4, color: BORDER }, rows });
}

function ahrifTable(rowsSpec: { label: string; value: string | string[] }[]): string {
  const rows = rowsSpec.map((r) =>
    row({
      cells: [
        { w: AHRIF_GRID[0], borders: true, valign: 'top', pad: { t: 80, b: 80, l: 110, r: 110 }, paras: [para([run(r.label, { b: true, color: BLACK, sz: 20 })], { after: 0 })] },
        {
          w: AHRIF_GRID[1],
          borders: true,
          valign: 'top',
          pad: { t: 80, b: 80, l: 110, r: 110 },
          paras: (Array.isArray(r.value) ? r.value : [r.value]).map((v, i) => para([run(v, { color: BLACK, sz: 20 })], { before: i ? 60 : 0, after: 0, line: 252 })),
        },
      ],
    }),
  );
  return table({ grid: AHRIF_GRID, borders: { sz: 4, color: BORDER }, rows });
}

function signatureBlock(verkisName: string, L: any): string {
  const labelRow = row({
    cells: [
      { w: 4673, borders: false, paras: [para([run(L.printOnBehalf, { color: GREY, sz: 18 })], { after: 0 })] },
      { w: 400, borders: false, paras: [para([], { after: 0 })] },
      { w: 4673, borders: false, paras: [para([run(L.printConfirmation, { color: GREY, sz: 18 })], { after: 0 })] },
    ],
  });
  const boxRow = row({
    height: 1500,
    cells: [
      {
        w: 4673,
        borders: true,
        valign: 'top',
        pad: { t: 120, b: 120, l: 140, r: 140 },
        paras: [
          para([run(verkisName, { b: true, color: BLACK, sz: 20 })], { after: 600 }),
          para([lineRun(60)], { after: 40 }),
          para([run(`${L.date}: `, { color: GREY, sz: 18 }), lineRun(20)], { after: 0 }),
        ],
      },
      { w: 400, borders: false, paras: [para([], { after: 0 })] },
      {
        w: 4673,
        borders: true,
        valign: 'top',
        pad: { t: 120, b: 120, l: 140, r: 140 },
        paras: [
          para([run(L.printSignature, { color: GREY_L, sz: 20 })], { after: 600 }),
          para([lineRun(60)], { after: 40 }),
          para([run(`${L.date}: `, { color: GREY, sz: 18 }), lineRun(20)], { after: 0 }),
        ],
      },
    ],
  });
  return (
    table({ grid: [4673, 400, 4673], borders: false, rows: [labelRow] }) +
    spacer(80) +
    table({ grid: [4673, 400, 4673], borders: false, rows: [boxRow] })
  );
}

function svarBox(clientOrg: string, clientName: string, L: any): string {
  const commentsLabel = (L.printClientComments || '').split(':')[0] + ':';
  const checkLine = (txt: string): string[] => [
    para([run('☐  ', { color: BLACK, sz: 22 }), run(txt, { b: true, color: BLACK, sz: 20 })], { before: 100, after: 30 }),
    para([run(`${commentsLabel} `, { color: GREY, sz: 18 }), lineRun(70)], { after: 20, ind: { left: 320 } }),
    para([run(`${L.date}: `, { color: GREY, sz: 18 }), lineRun(22)], { after: 30, ind: { left: 320 } }),
  ];
  const clientBox = table({
    grid: [CONTENT_W - 700],
    borders: { sz: 4, color: BORDER },
    rows: [
      row({
        height: 900,
        cells: [
          {
            w: CONTENT_W - 700,
            borders: true,
            pad: { t: 120, b: 120, l: 140, r: 140 },
            paras: [
              para([run(clientName, { b: true, color: BLACK, sz: 20 })], { after: 360 }),
              para([lineRun(90)], { after: 40 }),
              para([run(`${L.date}: `, { color: GREY, sz: 18 }), lineRun(22)], { after: 0 }),
            ],
          },
        ],
      }),
    ],
  });
  const inner = [
    para([run(L.printClientResponse, { b: true, color: NAVY, sz: 22 })], { after: 20 }),
    para([run(L.printClientNote, { color: GREY, sz: 16, caps: true })], { after: 60 }),
    ...checkLine(L.printApproved),
    ...checkLine(L.printNotApproved),
    para([run(`${L.printOnBehalfOf} ${clientOrg}`, { color: GREY, sz: 18 })], { before: 80, after: 60 }),
    clientBox,
    para([], { after: 0 }),
  ];
  return table({
    grid: [CONTENT_W],
    borders: { sz: 12, color: NAVY },
    rows: [
      row({
        cells: [
          {
            w: CONTENT_W,
            borders: { top: { sz: 12, color: NAVY }, left: { sz: 12, color: NAVY }, bottom: { sz: 12, color: NAVY }, right: { sz: 12, color: NAVY } },
            pad: { t: 160, b: 200, l: 200, r: 200 },
            paras: inner,
          },
        ],
      }),
    ],
  });
}

// ── Static package parts (from generator/build.js) ─────────────────────────────

const NS =
  'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" ' +
  'xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:w10="urn:schemas-microsoft-com:office:word" ' +
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ' +
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" ' +
  'xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" ' +
  'xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml" ' +
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" mc:Ignorable="w14 wp14"';

function contentTypesXml(hasLogo: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>${hasLogo ? '\n<Default Extension="png" ContentType="image/png"/>' : ''}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

function docRelsXml(hasLogo: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>
<Relationship Id="rIdFtr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${hasLogo ? '\n<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' : ''}
</Relationships>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${NS}>
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="is-IS" w:eastAsia="is-IS" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

const SETTINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings ${NS}>
<w:zoom w:percent="100"/>
<w:updateFields w:val="true"/>
<w:defaultTabStop w:val="708"/>
<w:characterSpacingControl w:val="doNotCompress"/>
<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>
<w:decimalSymbol w:val="."/><w:listSeparator w:val=","/>
</w:settings>`;

const FONTTABLE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts ${NS}>
<w:font w:name="Calibri"><w:panose1 w:val="020F0502020204030204"/><w:charset w:val="00"/><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font>
</w:fonts>`;

const APP = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><AppVersion>16.0000</AppVersion></Properties>`;

function coreXml(title: string): string {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Verkís</dc:creator><cp:lastModifiedBy>Verkís</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
}

function footerXml(meta: any): string {
  const p =
    `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${BORDER}"/></w:pBdr>` +
    `<w:tabs><w:tab w:val="right" w:pos="${CONTENT_W}"/></w:tabs><w:spacing w:before="0" w:after="0"/></w:pPr>` +
    run(`Verkís hf. · ${meta.footer}`, { color: GREY, sz: 15 }) +
    '<w:r><w:tab/></w:r>' +
    run(`${meta.notifNoLabel} ${meta.tnr} · ${meta.issueLabel} ${meta.utg} · ${meta.dags}`, { color: GREY, sz: 15 }) +
    `</w:p>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${NS}>${p}</w:ftr>`;
}

function sectPr(): string {
  return (
    `<w:sectPr><w:footerReference w:type="default" r:id="rIdFtr"/>` +
    `<w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/>` +
    `<w:pgMar w:top="${M_TB}" w:right="${M_LR}" w:bottom="${M_TB}" w:left="${M_LR}" w:header="360" w:footer="300" w:gutter="0"/>` +
    `<w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr>`
  );
}

// ── Model mapping ──────────────────────────────────────────────────────────────

function fmtDate(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length === 3) return `${parts[2]}.${parts[1]}.${parts[0]}`;
  return iso;
}

function splitLines(s: string): string[] {
  return String(s ?? '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
}

function buildDocumentXml(data: ChangeNotificationData, L: any, logo: LoadedLogo | null): string {
  _bmId = 100;
  const { allsAnVsk, vsk, allsMVsk } = computeTotals(data);
  const b = (t: string, span?: number): KvCell => ({ t, b: true, span });
  const v = (t: string, span?: number): KvCell => ({ t, span });

  const meta = {
    docTitle: L.docTitle,
    subtitle: data.sentAGrunvelli ? `${L.printSentBasedOn} ${data.sentAGrunvelli}` : '',
    tnr: data.tilkynningNr || '',
    utg: data.utgafaNr || '',
    dags: fmtDate(data.dagsetning),
    notifNoLabel: L.printNotifNo,
    issueLabel: L.printIssue,
    dateLabel: L.date,
    footer: L.printFooter,
  };

  const logoRuns = logo ? logoDrawingRun(logo.relId, logo.cx, logo.cy) : logoWordmarkRuns();

  const verkefni: KvCell[][] = [
    [b(L.projectName), b(data.verkheiti || ''), v(L.projectNo), b(data.verknumer || '')],
    [b(L.workPortion), v(data.verkhluti || ''), v(L.client), v(data.verkkaupi || '')],
    [b(L.clientPm), v(data.verkefnisstjoriVerkkaupa || ''), v(L.verkisPm), v(data.verkefnisstjoriVerkis || '')],
    [b(L.distribution), v(data.dreifing || '', 3)],
  ];

  const yfirlit: KvCell[][] = [
    [b(L.printChangeTitle), b(data.heitiBreytingar || ''), v(L.printType), v(data.tegund || '')],
    [b(L.printReason), v(data.forsendurBreytingar || ''), v(L.printAffects), v(data.ahrifA || '')],
  ];

  const forsendur = splitLines(data.lysingBreytingar);

  const totalHours = data.linur.filter((l) => l.lineType !== 'cost').reduce((s, l) => s + (l.timar || 0), 0);
  const cost: CostModel = {
    bmName: 'allsanvsk',
    hoursTotal: totalHours > 0,
    hoursTotalVal: totalHours,
    allsAnVsk,
    vsk,
    allsMVsk,
    vskFactor: (data.vskProsenta || 0) / 100,
    headers: { work: L.printWorkItem, hours: L.printHoursHeader, rate: L.printRateHeader, cost: L.printCostHeader },
    labels: { hoursAll: L.printAllHours, exVat: L.printTotalExVat, vat: L.printVat, incVat: L.printTotalIncVat },
    rows: data.linur.map((l) => {
      const isCost = l.lineType === 'cost';
      return {
        title: l.verkþattur || '',
        desc: splitLines(l.lysing),
        note: isCost ? L.printCostLine : undefined,
        hours: isCost ? null : l.timar || 0,
        rate: isCost ? null : l.timagjald || 0,
        cost: lineAmount(l),
      };
    }),
  };

  const ahrifRows = [
    { label: L.printFeeImpact, value: data.ahrifThokun },
    { label: L.printScheduleImpact, value: data.ahrifFramvinda },
    { label: L.printDeliverables, value: data.ahrifAfurdir },
    { label: L.printSafety, value: data.ahrifOryggi },
    { label: L.printOther, value: data.ahrifAnnad },
    { label: L.printActions, value: data.lysingAgerda },
  ].filter((r) => r.value && r.value.trim());

  const verkisName = data.undirskriftVerkis || data.verkefnisstjoriVerkis || '';

  let body = '';
  body += headerBand(meta, logoRuns);

  body += sectionTitle(L.sectionProject);
  body += kvTable(verkefni);

  body += sectionTitle(L.sectionOverview);
  body += kvTable(yfirlit);

  body += sectionTitle(L.printSectionDesc);
  body += prosaBox(L.printDescLabel, forsendur.length ? forsendur : [' ']);

  body += sectionTitle(L.sectionCost);
  body += costTable(cost);

  if (data.tilvísanir && data.tilvísanir.trim()) {
    body += sectionTitle(L.printRefs);
    body += prosaBox('', splitLines(data.tilvísanir));
  }

  if (ahrifRows.length) {
    body += sectionTitle(L.printImpacts);
    body += ahrifTable(ahrifRows);
  }

  body += sectionTitle(L.printSig);
  body += spacer(80);
  body += signatureBlock(verkisName, L);

  body += spacer(160);
  body += svarBox(data.verkkaupi || '', data.verkefnisstjoriVerkkaupa || '', L);

  body += '<w:p/>';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body}${sectPr()}</w:body></w:document>`;
}

// ── Public API ─────────────────────────────────────────────────────────────────

function sanitizeFilename(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Tilkynning';
}

/**
 * Build the .docx as a Blob (async — reads the logo + zips the package).
 * Exported for testing / advanced callers.
 */
export async function buildChangeNotificationDocxBlob(data: ChangeNotificationData): Promise<Blob> {
  const L = getTilkynningLabels(data.language);
  const logo = await loadLogo();

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml(!!logo));
  zip.folder('_rels')!.file('.rels', RELS);
  const wd = zip.folder('word')!;
  wd.file('document.xml', buildDocumentXml(data, L, logo));
  wd.file('styles.xml', STYLES);
  wd.file('settings.xml', SETTINGS);
  wd.file('fontTable.xml', FONTTABLE);
  wd.file(
    'footer1.xml',
    footerXml({
      tnr: data.tilkynningNr || '',
      utg: data.utgafaNr || '',
      dags: fmtDate(data.dagsetning),
      footer: L.printFooter,
      notifNoLabel: L.printNotifNo,
      issueLabel: L.printIssue,
    }),
  );
  wd.folder('_rels')!.file('document.xml.rels', docRelsXml(!!logo));
  if (logo) wd.folder('media')!.file('image1.png', logo.bytes);
  const dp = zip.folder('docProps')!;
  dp.file('core.xml', coreXml(`${L.docTitle} - ${data.heitiBreytingar || data.verkheiti || ''}`));
  dp.file('app.xml', APP);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });
}

/**
 * Build + download the Tilkynning as a Word document. Throws on failure so the
 * caller can surface a toast (mirrors the print handler contract).
 */
export async function exportChangeNotificationDocx(data: ChangeNotificationData): Promise<void> {
  const blob = await buildChangeNotificationDocxBlob(data);
  const namePart = data.heitiBreytingar || data.verkheiti || 'breyting';
  const nrPart = data.tilkynningNr ? `Tilkynning ${data.tilkynningNr} - ` : 'Tilkynning - ';
  saveAs(blob, `${sanitizeFilename(nrPart + namePart)}.docx`);
}
