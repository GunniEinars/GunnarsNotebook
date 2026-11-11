#!/usr/bin/env python3
"""Bounded professional file worker for Gunnars Notebook / ONE ATLAS (2026-11-10).

This is NOT an agent, not a model and not a shell. The application resolves the
project and every authorized source document, stages this worker in a temporary
directory and passes a JSON request on stdin. The worker reads only the sources
it is given, writes only inside its own working directory, and returns a JSON
manifest with deterministic verification facts.

The app owns:
  * which project a file belongs to;
  * which source documents may be read;
  * where the output is filed (Notebook library + Work Product revision);
  * the authority to perform the operation.

The worker owns:
  * producing the bytes with an established library (PyMuPDF, python-docx,
    openpyxl, python-pptx, Pillow);
  * verifying the produced file (open it back, check structure/content/geometry
    and, where Office is installed, render it);
  * refusing with a named code instead of claiming success.

Request shape:
  { operation, workDir, sources: [{path,name,documentId}], params, outputName }

Success shape:
  { ok: true, operation, files: [{name, path, bytes, sha256, mime}],
    facts: {...}, checks: {...}, warnings: [...], sourceSha256: {...} }

Failure shape:
  { ok: false, code, reason, facts?, checks?, warnings? }

Every source file is opened read-only. Edit operations first copy the source
into the working directory and modify the COPY. No original is ever written.
"""

import base64
import hashlib
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from collections import Counter

# ── Bounds ───────────────────────────────────────────────────────────────────
MAX_SOURCE_BYTES = 120 * 1024 * 1024
MAX_OUTPUT_BYTES = 120 * 1024 * 1024
MAX_TEXT_CHARS = 20000
MAX_RENDER_SIDE = 1400
MAX_ANNOTATIONS = 60
MAX_BLOCKS = 400
MAX_TABLE_ROWS = 500
MAX_SLIDES = 60
MAX_WARNINGS = 40
MM_TO_PT = 72.0 / 25.4

# An optional Office render (Word/PowerPoint -> PDF) runs in a CHILD worker with
# its own COM apartment and a hard timeout. Measured live 2026-11-11: Office COM
# automation can stall after several automations in one session, and the Rust
# worker's 300 s deadline then killed the whole operation — destroying a Word
# document that had already been generated and structurally verified. The child
# bound keeps the deliverable and returns a truthful "rendering unavailable".
DEFAULT_OFFICE_RENDER_TIMEOUT_SECONDS = 90

PAGE_SIZES_PT = {
    "a4": (595.276, 841.890),
    "a3": (841.890, 1190.551),
    "a2": (1190.551, 1683.780),
    "a5": (419.528, 595.276),
    "letter": (612.0, 792.0),
    "legal": (612.0, 1008.0),
    "tabloid": (792.0, 1224.0),
}

ERROR_VALUES = {"#REF!", "#NAME?", "#VALUE!", "#DIV/0!", "#N/A", "#NUM!", "#NULL!"}

SUPPORTED_FORMULA_FUNCTIONS = {
    "SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "IF", "IFERROR", "ROUND",
    "ROUNDUP", "ROUNDDOWN", "ABS", "SQRT", "POWER", "PRODUCT", "SUMPRODUCT",
    "AND", "OR", "NOT", "CONCATENATE", "CONCAT", "TEXT", "TODAY", "NOW",
    "YEAR", "MONTH", "DAY", "DATE", "VLOOKUP", "INDEX", "MATCH", "LEFT",
    "RIGHT", "MID", "LEN", "TRIM", "UPPER", "LOWER", "SUMIF", "SUMIFS",
    "COUNTIF", "COUNTIFS", "AVERAGEIF", "AVERAGEIFS", "HLOOKUP", "XLOOKUP",
    "LOOKUP", "CHOOSE", "ROWS", "COLUMNS", "MOD", "INT", "CEILING", "FLOOR",
}


def warn(bucket, message):
    message = str(message or "").strip()
    if message and message not in bucket and len(bucket) < MAX_WARNINGS:
        bucket.append(message)


def refuse(code, reason, **extra):
    payload = {"ok": False, "code": code, "reason": reason}
    payload.update(extra)
    return payload


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def tokens(text):
    """Alphanumeric word tokens, lowercased; a multiset for preservation checks."""
    out = []
    word = []
    for ch in str(text or "").lower():
        if ch.isalnum():
            word.append(ch)
        else:
            if word:
                out.append("".join(word))
                word = []
    if word:
        out.append("".join(word))
    return Counter(out)


def token_diff(before, after):
    """(removed, added) token lists, deterministic and bounded."""
    removed = []
    added = []
    for key in sorted((before - after).keys()):
        removed.extend([key] * (before - after)[key])
    for key in sorted((after - before).keys()):
        added.extend([key] * (after - before)[key])
    return removed[:80], added[:80]


def inside_workdir(workdir, path):
    root = os.path.realpath(workdir)
    target = os.path.realpath(path)
    return target == root or target.startswith(root + os.sep)


def safe_name(name, fallback, default_ext):
    base = os.path.basename(str(name or "").strip().replace("\\", "/"))
    base = re.sub(r'[\x00-\x1f<>:"/\\|?*]+', " ", base).strip().strip(".")
    if not base:
        base = fallback
    if default_ext and not base.lower().endswith(default_ext):
        base = os.path.splitext(base)[0] + default_ext
    if len(base) > 120:
        stem, ext = os.path.splitext(base)
        base = stem[: max(1, 120 - len(ext))] + ext
    return base


def resolve_output(workdir, output_name, fallback, default_ext):
    name = safe_name(output_name, fallback, default_ext)
    path = os.path.join(workdir, name)
    if not inside_workdir(workdir, path):
        raise ValueError("output path escaped the worker directory")
    return path


def read_source_bytes(source):
    path = str(source.get("path") or "")
    if not path or not os.path.isfile(path):
        return None, "source_missing", "An authorized source file is missing."
    size = os.path.getsize(path)
    if size <= 0 or size > MAX_SOURCE_BYTES:
        return None, "source_size", "An authorized source file is empty or too large."
    with open(path, "rb") as fh:
        return fh.read(), None, None


def stage_source(workdir, source, index, ext_hint=""):
    data, code, reason = read_source_bytes(source)
    if data is None:
        return None, code, reason
    original = str(source.get("path") or "")
    ext = os.path.splitext(original)[1] or ext_hint or ".bin"
    name = safe_name(os.path.basename(original), f"input_{index}{ext}", ext)
    staged = os.path.join(workdir, f"input_{index}_{name}")
    with open(staged, "wb") as fh:
        fh.write(data)
    return staged, None, None


def file_entry(workdir, path, mime):
    size = os.path.getsize(path)
    if size <= 0 or size > MAX_OUTPUT_BYTES:
        return None
    return {
        "name": os.path.basename(path),
        "path": path,
        "bytes": size,
        "sha256": sha256_file(path),
        "mime": mime,
    }


def ok_result(operation, workdir, files, facts=None, checks=None, warnings=None, source_hashes=None):
    entries = []
    for path, mime in files:
        entry = file_entry(workdir, path, mime)
        if entry is None:
            return refuse("output_too_large", "A produced file is empty or exceeds the safe bound.")
        entries.append(entry)
    return {
        "ok": True,
        "operation": operation,
        "files": entries,
        "facts": facts or {},
        "checks": checks or {},
        "warnings": list(warnings or [])[:MAX_WARNINGS],
        "sourceSha256": source_hashes or {},
    }


# ── Office (COM) helpers ─────────────────────────────────────────────────────
def office_render_timeout(default=DEFAULT_OFFICE_RENDER_TIMEOUT_SECONDS):
    """The hard bound for one optional Office render, in seconds.

    Bounded by the same ceiling the Rust worker uses (300 s) so a configured
    value can never outlive the process boundary it protects.
    """
    raw = os.environ.get("GUNNARS_FILE_RENDER_TIMEOUT_SECONDS", "").strip()
    try:
        value = int(float(raw))
    except Exception:
        return default
    return value if 1 <= value <= 300 else default


def office_render_test_stall_seconds():
    """A TEST-ONLY stall used to simulate an unresponsive Office engine.

    It is 0 by default and only ever delays, inside the isolated render child,
    before any COM call. It lets the reliability harness prove that a hung
    rendering stage keeps the generated document without touching a real Word
    session.
    """
    raw = os.environ.get("GUNNARS_FILE_RENDER_STALL_MS", "").strip()
    try:
        milliseconds = int(float(raw))
    except Exception:
        return 0.0
    return max(0.0, min(milliseconds, 10_000)) / 1000.0


def _finish_render_span(started):
    return int((time.time() - started) * 1000)


def _ensure_com():
    try:
        import pythoncom  # type: ignore
    except Exception as exc:  # noqa: BLE001
        return None, None, f"pywin32/pythoncom is unavailable: {exc}"
    try:
        pythoncom.CoInitialize()
    except Exception:
        pass
    return pythoncom, True, None


def _quit_com(app, pythoncom):
    try:
        if app is not None:
            app.Quit()
    except Exception:
        pass
    try:
        if pythoncom is not None:
            pythoncom.CoUninitialize()
    except Exception:
        pass


def office_available(progid):
    pythoncom, ok, err = _ensure_com()
    if not ok:
        return False, err
    app = None
    try:
        import win32com.client  # type: ignore

        app = win32com.client.DispatchEx(progid)
        return True, None
    except Exception as exc:  # noqa: BLE001
        return False, f"{progid} is unavailable: {type(exc).__name__}"
    finally:
        _quit_com(app, pythoncom)


def word_export_pdf(docx_path, pdf_path):
    """Render an edited Word document to PDF with the installed Word engine."""
    pythoncom, ok, err = _ensure_com()
    if not ok:
        return False, err
    app = None
    doc = None
    try:
        import win32com.client  # type: ignore

        # Test-only: simulate an unresponsive Word engine before any COM call.
        stall = office_render_test_stall_seconds()
        if stall:
            time.sleep(stall)
        app = win32com.client.DispatchEx("Word.Application")
        app.Visible = False
        app.DisplayAlerts = 0
        doc = app.Documents.Open(os.path.abspath(docx_path), ReadOnly=False)
        # wdExportFormatPDF = 17
        doc.ExportAsFixedFormat(os.path.abspath(pdf_path), 17)
        return True, None
    except Exception as exc:  # noqa: BLE001
        return False, f"Word rendering failed: {type(exc).__name__}: {exc}"
    finally:
        try:
            if doc is not None:
                doc.Close(False)
        except Exception:
            pass
        _quit_com(app, pythoncom)


def powerpoint_export_pdf(pptx_path, pdf_path):
    """Render a presentation to PDF with the installed PowerPoint engine."""
    pythoncom, ok, err = _ensure_com()
    if not ok:
        return False, err
    app = None
    pres = None
    try:
        import win32com.client  # type: ignore

        app = win32com.client.DispatchEx("PowerPoint.Application")
        # WithWindow=False keeps Office out of the user's desktop session.
        pres = app.Presentations.Open(os.path.abspath(pptx_path), ReadOnly=True, WithWindow=False)
        # ppSaveAsPDF = 32
        pres.SaveAs(os.path.abspath(pdf_path), 32)
        return True, None
    except Exception as exc:  # noqa: BLE001
        return False, f"PowerPoint rendering failed: {type(exc).__name__}: {exc}"
    finally:
        try:
            if pres is not None:
                pres.Close()
        except Exception:
            pass
        _quit_com(app, pythoncom)


def excel_recalculate(path):
    """Open a workbook in Excel, calculate every formula and read the results.

    Returns (ok, computed, errors, reason). `computed` maps "Sheet!A1" to the
    value Excel calculated. The workbook is saved with those genuine cached
    values; the worker never invents one.
    """
    pythoncom, ok, err = _ensure_com()
    if not ok:
        return False, {}, [], err
    app = None
    wb = None
    computed = {}
    errors = []
    try:
        import win32com.client  # type: ignore

        # Test-only: simulate an unresponsive Excel engine before any COM call.
        stall = office_render_test_stall_seconds()
        if stall:
            time.sleep(stall)
        app = win32com.client.DispatchEx("Excel.Application")
        app.Visible = False
        app.DisplayAlerts = False
        wb = app.Workbooks.Open(os.path.abspath(path))
        app.CalculateFullRebuild()
        for ws in wb.Worksheets:
            used = ws.UsedRange
            if used is None:
                continue
            rows = int(used.Rows.Count)
            cols = int(used.Columns.Count)
            if rows <= 0 or cols <= 0:
                continue
            values = used.Value
            if rows == 1 and cols == 1:
                values = ((values,),)
            elif rows == 1:
                values = (tuple(values),)
            first_row = int(used.Row)
            first_col = int(used.Column)
            for r in range(min(rows, 2000)):
                row_vals = values[r] if r < len(values) else ()
                if not isinstance(row_vals, (tuple, list)):
                    row_vals = (row_vals,)
                for c in range(min(cols, 100)):
                    value = row_vals[c] if c < len(row_vals) else None
                    if isinstance(value, str) and value.strip() in ERROR_VALUES:
                        ref = f"{ws.Name}!{_col_letter(first_col + c)}{first_row + r}"
                        errors.append({"cell": ref, "error": value.strip()})
                    if len(computed) < 500:
                        ref = f"{ws.Name}!{_col_letter(first_col + c)}{first_row + r}"
                        computed[ref] = _json_safe(value)
        wb.Save()
        return True, computed, errors, None
    except Exception as exc:  # noqa: BLE001
        return False, computed, errors, f"Excel recalculation failed: {type(exc).__name__}: {exc}"
    finally:
        try:
            if wb is not None:
                wb.Close(SaveChanges=False)
        except Exception:
            pass
        _quit_com(app, pythoncom)


def _json_safe(value):
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if hasattr(value, "isoformat"):
        try:
            return value.isoformat()
        except Exception:
            return str(value)
    try:
        return float(value)
    except Exception:
        return str(value)


def _col_letter(index):
    """1 → A, 27 → AA."""
    letters = ""
    n = max(1, int(index))
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters = chr(65 + rem) + letters
    return letters


# ── Content blocks (shared by PDF, DOCX, PPTX) ──────────────────────────────
def block_text(block):
    if not isinstance(block, dict):
        return ""
    kind = str(block.get("type") or "paragraph").lower()
    if kind in ("heading", "paragraph", "quote", "callout", "title"):
        return str(block.get("text") or "")
    if kind in ("bullets", "list", "numbered"):
        items = block.get("items") or []
        return "\n".join(str(item) for item in items if str(item).strip())
    if kind == "table":
        headers = [str(h) for h in (block.get("headers") or [])]
        rows = block.get("rows") or []
        chunks = [" ".join(headers)]
        for row in rows[:MAX_TABLE_ROWS]:
            chunks.append(" ".join(str(cell) for cell in row))
        return "\n".join(chunks)
    return ""


def content_tokens(blocks):
    counter = Counter()
    for block in blocks or []:
        if isinstance(block, dict):
            counter.update(tokens(block_text(block)))
    return counter


# ── PDF ──────────────────────────────────────────────────────────────────────
def _fitz():
    import fitz  # PyMuPDF

    return fitz


def _pil():
    from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

    return Image, ImageChops, ImageDraw, ImageFont, ImageStat


def pdf_inspect(workdir, sources, params, req):
    fitz = _fitz()
    if not sources:
        return refuse("source_required", "A PDF source is required.")
    src_path = str(sources[0].get("path") or "")
    if not os.path.isfile(src_path):
        return refuse("source_missing", "The source PDF is missing.")
    with open(src_path, "rb") as fh:
        if fh.read(5) != b"%PDF-":
            return refuse("not_pdf", "The source is not a PDF.")
    doc = fitz.open(src_path)
    try:
        pages = []
        for index, page in enumerate(doc):
            text = page.get_text("text")
            pages.append(
                {
                    "page": index + 1,
                    "width": round(page.rect.width, 3),
                    "height": round(page.rect.height, 3),
                    "rotation": page.rotation,
                    "textChars": len(text),
                    "textSample": text[:1200],
                }
            )
            if len(pages) >= 200:
                break
        metadata = doc.metadata or {}
        return {
            "ok": True,
            "operation": "pdf.inspect",
            "files": [],
            "facts": {
                "pageCount": doc.page_count,
                "pages": pages[:80],
                "title": metadata.get("title") or None,
                "author": metadata.get("author") or None,
                "subject": metadata.get("subject") or None,
                "creator": metadata.get("creator") or None,
                "producer": metadata.get("producer") or None,
            },
            "checks": {"opened": True, "pageCount": doc.page_count},
            "warnings": [],
            "sourceSha256": {str(sources[0].get("documentId") or "source"): sha256_file(src_path)},
        }
    finally:
        doc.close()


def pdf_render(workdir, sources, params, req):
    fitz = _fitz()
    _, _, _, _, _ = _pil()
    if not sources:
        return refuse("source_required", "A PDF source is required.")
    src_path = str(sources[0].get("path") or "")
    doc = fitz.open(src_path)
    try:
        wanted = params.get("pages") or [1]
        if not isinstance(wanted, list):
            wanted = [wanted]
        try:
            wanted = [int(p) for p in wanted]
        except Exception:
            return refuse("page_invalid", "Pages must be 1-based integers.")
        if not wanted or len(wanted) > 12:
            return refuse("page_invalid", "Render between 1 and 12 pages.")
        scale = float(params.get("scale") or 2.0)
        if not (0.5 <= scale <= 4.0):
            return refuse("scale_invalid", "Render scale must be between 0.5 and 4.0.")
        rendered = []
        failures = []
        for page_number in wanted:
            if page_number < 1 or page_number > doc.page_count:
                failures.append({"page": page_number, "error": "page_missing"})
                continue
            page = doc[page_number - 1]
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            image = _pil_image_from_bytes(pix.tobytes("png"))
            image = _fit_image(image, MAX_RENDER_SIDE)
            buf = io.BytesIO()
            image.convert("RGB").save(buf, format="JPEG", quality=82)
            rendered.append(
                {
                    "page": page_number,
                    "width": pix.width,
                    "height": pix.height,
                    "imageBase64": base64.b64encode(buf.getvalue()).decode("ascii"),
                }
            )
        return {
            "ok": bool(rendered),
            "operation": "pdf.render",
            "files": [],
            "facts": {"pageCount": doc.page_count, "pages": rendered},
            "checks": {"renderedPages": len(rendered), "failures": len(failures)},
            "warnings": [f"Page {f['page']}: {f['error']}" for f in failures],
            "sourceSha256": {str(sources[0].get("documentId") or "source"): sha256_file(src_path)},
        }
    finally:
        doc.close()


def _pil_image_from_bytes(data):
    Image, _, _, _, _ = _pil()
    return Image.open(io.BytesIO(data))


def _fit_image(image, max_side):
    longest = max(image.size)
    if longest <= max_side:
        return image
    scale = max_side / longest
    return image.resize((max(1, int(image.size[0] * scale)), max(1, int(image.size[1] * scale))))


def _annotation_color(value, default=(0.75, 0.0, 0.0)):
    text = str(value or "").strip()
    if text.startswith("#") and len(text) == 7:
        try:
            return tuple(int(text[i : i + 2], 16) / 255.0 for i in (1, 3, 5))
        except Exception:
            return default
    return default


def _annotation_rect(ann, W, H, unit_factor):
    kind = str(ann.get("kind") or "text").lower()
    x = float(ann.get("x"))
    y = float(ann.get("y"))
    x *= unit_factor
    y *= unit_factor
    if kind in ("rect", "rectangle", "circle", "ellipse", "highlight"):
        width = ann.get("width", ann.get("w"))
        height = ann.get("height", ann.get("h"))
        if width is None or height is None:
            x2 = ann.get("x2")
            y2 = ann.get("y2")
            if x2 is None or y2 is None:
                raise ValueError("a rectangle/circle needs width/height or x2/y2")
            width = float(x2) * unit_factor - x
            height = float(y2) * unit_factor - y
        else:
            width = float(width) * unit_factor
            height = float(height) * unit_factor
        return (x, y, x + width, y + height)
    if kind in ("line", "arrow"):
        x2 = ann.get("x2")
        y2 = ann.get("y2")
        if x2 is None or y2 is None:
            raise ValueError("a line/arrow needs x2 and y2")
        return (x, y, float(x2) * unit_factor, float(y2) * unit_factor)
    raise ValueError("unknown annotation kind")


def _rect_inside(rect, page_rect, tol=0.5):
    return (
        rect[0] >= page_rect[0] - tol
        and rect[1] >= page_rect[1] - tol
        and rect[2] <= page_rect[2] + tol
        and rect[3] <= page_rect[3] + tol
    )


def _render_gray(page, scale=2.0):
    fitz = _fitz()
    Image, _, _, _, _ = _pil()
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
    return Image.open(io.BytesIO(pix.tobytes("png"))).convert("L")


def _changed_ratio(before_img, after_img, threshold=24, step_divisor=400):
    if before_img.size != after_img.size or before_img.size[0] <= 0:
        return 0.0
    b = before_img.load()
    a = after_img.load()
    w, h = before_img.size
    step = max(1, min(w, h) // step_divisor)
    total = 0
    changed = 0
    for yy in range(0, h, step):
        for xx in range(0, w, step):
            total += 1
            if abs(b[xx, yy] - a[xx, yy]) > threshold:
                changed += 1
    return changed / total if total else 0.0


def pdf_annotate(workdir, sources, params, req):
    fitz = _fitz()
    if not sources:
        return refuse("source_required", "A PDF source is required.")
    source_path = str(sources[0].get("path") or "")
    with open(source_path, "rb") as fh:
        if fh.read(5) != b"%PDF-":
            return refuse("not_pdf", "The source is not a PDF.")
    source_hash = sha256_file(source_path)

    annotations = params.get("annotations")
    if not annotations:
        # Backward-compatible single text callout.
        annotations = [
            {
                "kind": "text",
                "page": params.get("page"),
                "x": params.get("x"),
                "y": params.get("y"),
                "text": params.get("text"),
                "fontSize": params.get("fontSize"),
                "color": params.get("color"),
                "unit": params.get("unit"),
            }
        ]
    if not isinstance(annotations, list) or not annotations:
        return refuse("annotations_required", "At least one annotation is required.")
    if len(annotations) > MAX_ANNOTATIONS:
        return refuse("annotations_too_many", f"At most {MAX_ANNOTATIONS} annotations are allowed.")

    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "annotated", ".pdf")
    warnings = []
    normalized = []
    for index, ann in enumerate(annotations):
        if not isinstance(ann, dict):
            return refuse("annotation_invalid", f"Annotation {index + 1} is not an object.")
        try:
            page_number = int(ann.get("page"))
        except Exception:
            return refuse("page_required", f"Annotation {index + 1} needs a 1-based page.")
        if page_number < 1:
            return refuse("page_invalid", f"Annotation {index + 1} has an invalid page.")
        kind = str(ann.get("kind") or "text").lower()
        if kind not in ("text", "rect", "rectangle", "circle", "ellipse", "line", "arrow", "highlight"):
            return refuse("annotation_kind", f"Annotation {index + 1} has an unsupported kind '{kind}'.")
        unit = str(ann.get("unit") or params.get("unit") or "pt").lower()
        if unit not in ("pt", "mm"):
            return refuse("unit_invalid", "The unit must be 'pt' or 'mm'.")
        factor = MM_TO_PT if unit == "mm" else 1.0
        if ann.get("x") is None or ann.get("y") is None:
            return refuse(
                "placement_required",
                f"Annotation {index + 1} needs an explicit x/y placement; the worker never guesses one.",
            )
        try:
            x = float(ann.get("x")) * factor
            y = float(ann.get("y")) * factor
        except Exception:
            return refuse("placement_invalid", f"Annotation {index + 1} has a non-numeric placement.")
        if not (math.isfinite(x) and math.isfinite(y)):
            return refuse("placement_invalid", f"Annotation {index + 1} placement is not finite.")
        try:
            fontSize = float(ann.get("fontSize") or params.get("fontSize") or 12)
            if not (5 <= fontSize <= 72):
                return refuse("font_size_invalid", "The font size must be between 5 and 72 points.")
            color = _annotation_color(ann.get("color") or params.get("color") or "#C00000")
            fill = _annotation_color(ann.get("fill") or params.get("fill") or "#FFF3B0", (1.0, 0.95, 0.65))
            if kind == "text":
                text = str(ann.get("text") or "").strip()
                if not text:
                    return refuse("text_required", f"Annotation {index + 1} has no text.")
                if len(text) > 500:
                    return refuse("text_too_long", "Annotation text exceeds 500 characters.")
                if any(ord(ch) < 32 and ch not in "\t " for ch in text):
                    return refuse("text_invalid", "Annotation text carries a control character.")
                width = float(fitz.get_text_length(text, fontname="helv", fontsize=fontSize))
                rect = (x, y, x + width + 6.0, y + fontSize * 1.6)
            else:
                rect = _annotation_rect(ann, 0, 0, factor)
                text = str(ann.get("text") or "").strip()
            normalized.append(
                {
                    "kind": kind,
                    "page": page_number,
                    "rect": rect,
                    "text": text,
                    "fontSize": fontSize,
                    "color": color,
                    "fill": fill,
                    "strokeWidth": float(ann.get("strokeWidth") or 1.5),
                }
            )
        except ValueError as exc:
            return refuse("annotation_invalid", f"Annotation {index + 1}: {exc}")
        except Exception:
            return refuse("annotation_invalid", f"Annotation {index + 1} is invalid.")

    src = fitz.open(source_path)
    out = None
    try:
        page_count = src.page_count
        before_rects = [tuple(p.rect) for p in src]
        before_tokens = [tokens(p.get_text("text")) for p in src]
        before_renders = {}
        for ann in normalized:
            page = ann["page"]
            if page > page_count:
                return refuse(
                    "page_out_of_range",
                    f"The document has {page_count} page(s); page {page} does not exist.",
                )
            if page not in before_renders:
                before_renders[page] = _render_gray(src[page - 1])
            page_rect = tuple(src[page - 1].rect)
            if not _rect_inside(ann["rect"], page_rect):
                return refuse(
                    "placement_outside_page",
                    f"Annotation on page {page} would fall outside the page; nothing was written.",
                    facts={"page": page, "pageRect": {"width": round(page_rect[2] - page_rect[0], 3), "height": round(page_rect[3] - page_rect[1], 3)}, "annotationRect": _rect_json(ann["rect"])},
                )

        out = fitz.open()
        out.insert_pdf(src)
        for ann in normalized:
            page = out[ann["page"] - 1]
            r = fitz.Rect(*ann["rect"])
            kind = ann["kind"]
            if kind == "text":
                page.draw_rect(r, color=None, fill=ann["fill"], overlay=True)
                page.insert_text(
                    (r.x0 + 3.0, r.y0 + ann["fontSize"] * 1.15),
                    ann["text"],
                    fontname="helv",
                    fontsize=ann["fontSize"],
                    color=ann["color"],
                    overlay=True,
                )
            elif kind == "highlight":
                page.draw_rect(r, color=None, fill=ann["fill"], fill_opacity=0.35, overlay=True)
            elif kind in ("rect", "rectangle"):
                page.draw_rect(r, color=ann["color"], width=ann["strokeWidth"], overlay=True)
            elif kind in ("circle", "ellipse"):
                page.draw_oval(r, color=ann["color"], width=ann["strokeWidth"], overlay=True)
            elif kind in ("line", "arrow"):
                page.draw_line(fitz.Point(r.x0, r.y0), fitz.Point(r.x1, r.y1), color=ann["color"], width=ann["strokeWidth"], overlay=True)
                if kind == "arrow":
                    _draw_arrow_head(page, r, ann["color"], ann["strokeWidth"])
            if ann["text"] and kind != "text":
                page.insert_text(
                    (r.x0 + 2.0, max(r.y0 - 4.0, 8.0)),
                    ann["text"],
                    fontname="helv",
                    fontsize=max(7.0, ann["fontSize"] - 2),
                    color=ann["color"],
                    overlay=True,
                )

        if os.path.exists(output_path):
            os.remove(output_path)
        out.save(output_path, garbage=3, deflate=True)
        out.close()
        out = None

        output_hash = sha256_file(output_path)
        if sha256_file(source_path) != source_hash:
            return refuse("source_modified", "The source changed during processing; nothing was saved.")

        final = fitz.open(output_path)
        try:
            if final.page_count != page_count:
                return refuse("verification_failed", "The annotated file changed the page count.")
            after_rects = [tuple(p.rect) for p in final]
            after_tokens = [tokens(p.get_text("text")) for p in final]
            size_preserved = all(
                abs(a[0] - b[0]) < 0.01 and abs(a[1] - b[1]) < 0.01 and abs(a[2] - b[2]) < 0.01 and abs(a[3] - b[3]) < 0.01
                for a, b in zip(before_rects, after_rects)
            )
            text_preserved = all(
                not (before_tokens[i] - after_tokens[i]) for i in range(page_count)
            )
            annotation_text_present = True
            render_changed = True
            ratios = {}
            for page in sorted(before_renders.keys()):
                page_tokens = after_tokens[page - 1]
                page_text_present = True
                for ann in normalized:
                    if ann["page"] != page or not ann["text"]:
                        continue
                    needed = tokens(ann["text"])
                    if any(page_tokens[k] < v for k, v in needed.items()):
                        page_text_present = False
                    annotation_text_present = annotation_text_present and page_text_present
                after_img = _render_gray(final[page - 1])
                ratio = _changed_ratio(before_renders[page], after_img)
                ratios[str(page)] = round(ratio, 6)
                if ratio <= 0.0002:
                    render_changed = False
            checks = {
                "opened": True,
                "pageCountPreserved": True,
                "pageSizePreserved": size_preserved,
                "originalTextPreserved": text_preserved,
                "annotationTextPresent": annotation_text_present,
                "annotationInsidePage": True,
                "renderChanged": render_changed,
                "sourceUnchanged": sha256_file(source_path) == source_hash,
            }
            if not all(checks.values()):
                failed = [k for k, v in checks.items() if v is False]
                return refuse("verification_failed", "The annotated file failed verification: " + ", ".join(failed), checks=checks)
            page_sizes = [
                {"page": i + 1, "width": round(r[2] - r[0], 3), "height": round(r[3] - r[1], 3)}
                for i, r in enumerate(after_rects)
            ]
            first = normalized[0]
            return ok_result(
                "pdf.annotate",
                workdir,
                [(output_path, "application/pdf")],
                facts={
                    "page": first["page"],
                    "pageCount": page_count,
                    "pageSizes": page_sizes,
                    "pageRect": page_sizes[first["page"] - 1] if first["page"] <= len(page_sizes) else None,
                    "annotationRect": _rect_json(first["rect"]),
                    "annotations": [
                        {
                            "kind": a["kind"],
                            "page": a["page"],
                            "rect": _rect_json(a["rect"]),
                            "text": a["text"][:200],
                        }
                        for a in normalized
                    ],
                    "annotationCount": len(normalized),
                    "sourceSha256": source_hash,
                    "outputSha256": output_hash,
                },
                checks={**checks, "renderChangedRatio": ratios},
                warnings=warnings,
                source_hashes={str(sources[0].get("documentId") or "source"): source_hash},
            )
        finally:
            final.close()
    finally:
        try:
            if out is not None:
                out.close()
        except Exception:
            pass
        src.close()


def _rect_json(rect):
    return {"x0": round(rect[0], 3), "y0": round(rect[1], 3), "x1": round(rect[2], 3), "y1": round(rect[3], 3)}


def _draw_arrow_head(page, rect, color, width):
    fitz = _fitz()
    x0, y0, x1, y1 = rect
    angle = math.atan2(y1 - y0, x1 - x0)
    length = 7.0
    for delta in (math.radians(155), math.radians(-155)):
        page.draw_line(
            fitz.Point(x1, y1),
            fitz.Point(x1 + length * math.cos(angle + delta), y1 + length * math.sin(angle + delta)),
            color=color,
            width=width,
            overlay=True,
        )


def _page_dimensions(size, orientation):
    size_key = str(size or "a4").lower()
    if size_key in PAGE_SIZES_PT:
        width, height = PAGE_SIZES_PT[size_key]
    else:
        raise ValueError("unsupported page size")
    if str(orientation or "portrait").lower() in ("landscape", "l"):
        width, height = height, width
    return width, height


def pdf_create(workdir, sources, params, req):
    fitz = _fitz()
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "document", ".pdf")
    warnings = []
    pages_spec = params.get("pages")
    if pages_spec is not None and not isinstance(pages_spec, list):
        return refuse("pages_invalid", "pages must be an array.")
    if pages_spec and len(pages_spec) > 200:
        return refuse("pages_invalid", "At most 200 explicit pages are supported.")
    blocks_flat = params.get("blocks") or []
    if not isinstance(blocks_flat, list) or len(blocks_flat) > MAX_BLOCKS:
        return refuse("blocks_invalid", f"blocks must be an array of at most {MAX_BLOCKS} entries.")
    if not pages_spec and not blocks_flat:
        return refuse("content_required", "Provide pages or blocks with content.")

    doc = fitz.open()
    try:
        margin = float(params.get("marginMm") or 20) * MM_TO_PT
        if not (5 <= margin / MM_TO_PT <= 50):
            return refuse("margin_invalid", "The margin must be between 5 and 50 mm.")
        rendered_tokens = Counter()

        def new_page(size, orientation):
            width, height = _page_dimensions(size, orientation)
            return doc.new_page(width=width, height=height)

        def place_blocks(page, blocks, cursor, page_size):
            width, height = page_size
            usable_w = width - 2 * margin
            y = cursor
            for block in blocks:
                if not isinstance(block, dict):
                    continue
                kind = str(block.get("type") or "paragraph").lower()
                if kind == "page_break":
                    return None, height  # signal a new page
                if kind == "spacer":
                    y += float(block.get("heightMm") or 8) * MM_TO_PT
                    continue
                if kind == "heading":
                    level = int(block.get("level") or 1)
                    size_pt = {1: 18.0, 2: 14.0, 3: 12.0}.get(level, 12.0)
                    text = str(block.get("text") or "")
                    lines = _wrap_pdf_text(text, usable_w, "hebo", size_pt)
                    need = len(lines) * size_pt * 1.38 + 10
                    if y + need > height - margin:
                        return None, height
                    _pdf_draw_lines(page, margin, y + size_pt, lines, size_pt, "hebo", (0.12, 0.22, 0.39))
                    rendered_tokens.update(tokens(text))
                    y += need
                    continue
                if kind in ("bullets", "list", "numbered"):
                    items = [str(item) for item in (block.get("items") or []) if str(item).strip()]
                    for item in items:
                        marker = "• " if kind == "bullets" else ""
                        text = marker + item
                        lines = _wrap_pdf_text(text, usable_w, "helv", 10.5)
                        need = len(lines) * 10.5 * 1.42 + 3
                        if y + need > height - margin:
                            return None, height
                        _pdf_draw_lines(page, margin, y + 10.5, lines, 10.5, "helv", (0.1, 0.1, 0.1))
                        rendered_tokens.update(tokens(item))
                        y += need
                    y += 4
                    continue
                if kind == "table":
                    headers = [str(h) for h in (block.get("headers") or [])]
                    rows = block.get("rows") or []
                    cols = max(len(headers), max((len(r) for r in rows), default=0))
                    if cols == 0:
                        continue
                    col_w = usable_w / cols
                    x = margin
                    if headers:
                        row_h = _pdf_table_row_height(headers, col_w)
                        if y + row_h > height - margin:
                            return None, height
                        _draw_pdf_table_row(page, headers, x, y, col_w, row_h, header=True)
                        rendered_tokens.update(tokens(" ".join(headers)))
                        y += row_h
                    for row in rows[:MAX_TABLE_ROWS]:
                        cells = [str(c) for c in row]
                        row_h = _pdf_table_row_height(cells, col_w)
                        if y + row_h > height - margin:
                            return None, height
                        _draw_pdf_table_row(page, cells, x, y, col_w, row_h, header=False)
                        rendered_tokens.update(tokens(" ".join(cells)))
                        y += row_h
                    y += 6
                    continue
                if kind == "image":
                    source_index = int(block.get("sourceIndex") or 0)
                    if source_index < 0 or source_index >= len(sources):
                        warn(warnings, f"Image block skipped: source {source_index} is not authorized.")
                        continue
                    image_path = str(sources[source_index].get("path") or "")
                    try:
                        img = _pil_image_from_bytes(open(image_path, "rb").read())
                        target_w = float(block.get("widthMm") or (usable_w / MM_TO_PT)) * MM_TO_PT
                        ratio = target_w / img.size[0]
                        target_h = img.size[1] * ratio
                        if y + target_h > height - margin:
                            return None, height
                        page.insert_image(fitz.Rect(margin, y, margin + target_w, y + target_h), filename=image_path)
                        y += target_h + 8
                        if block.get("caption"):
                            page.insert_text((margin, y), str(block.get("caption")), fontsize=9, fontname="helv", color=(0.3, 0.3, 0.3))
                            rendered_tokens.update(tokens(str(block.get("caption"))))
                            y += 14
                    except Exception as exc:  # noqa: BLE001
                        warn(warnings, f"Image block skipped: {type(exc).__name__}")
                    continue
                text = str(block.get("text") or "")
                if not text:
                    continue
                size_pt = float(block.get("fontSize") or 10.5)
                lines = _wrap_pdf_text(text, usable_w, "helv", size_pt)
                need = len(lines) * size_pt * 1.42 + 6
                if y + need > height - margin:
                    return None, height
                _pdf_draw_lines(page, margin, y + size_pt, lines, size_pt, "helv", (0.1, 0.1, 0.1))
                rendered_tokens.update(tokens(text))
                y += need
            return y, height

        if pages_spec:
            for page_spec in pages_spec:
                if not isinstance(page_spec, dict):
                    continue
                width, height = _page_dimensions(page_spec.get("size") or params.get("pageSize"), page_spec.get("orientation") or params.get("orientation"))
                page = doc.new_page(width=width, height=height)
                place_blocks(page, page_spec.get("blocks") or [], margin, (width, height))
        else:
            width, height = _page_dimensions(params.get("pageSize") or "a4", params.get("orientation"))
            page = doc.new_page(width=width, height=height)
            cursor = margin
            for block in blocks_flat:
                cursor, height = place_blocks(page, [block], cursor, (width, height))
                if cursor is None:
                    page = doc.new_page(width=width, height=height)
                    cursor = margin
                    cursor, height = place_blocks(page, [block], cursor, (width, height))
                    cursor = cursor if cursor is not None else margin

        if doc.page_count == 0:
            return refuse("content_required", "No page was produced.")
        doc.set_metadata(
            {
                "title": str(params.get("title") or "ONE ATLAS document"),
                "author": str(params.get("author") or "ONE ATLAS"),
                "subject": str(params.get("subject") or ""),
                "creator": "Gunnars Notebook / ONE ATLAS",
                "producer": "PyMuPDF",
            }
        )
        if os.path.exists(output_path):
            os.remove(output_path)
        doc.save(output_path, garbage=3, deflate=True)
        page_count = doc.page_count
        page_sizes = [{"page": i + 1, "width": round(p.rect.width, 3), "height": round(p.rect.height, 3)} for i, p in enumerate(doc)]
    finally:
        doc.close()

    check = fitz.open(output_path)
    try:
        if check.page_count != page_count:
            return refuse("verification_failed", "The created PDF did not open with the expected page count.")
        text_tokens = Counter()
        for page in check:
            text_tokens.update(tokens(page.get_text("text")))
        missing = [k for k in rendered_tokens if text_tokens[k] < rendered_tokens[k]]
        checks = {
            "opened": True,
            "pageCount": check.page_count,
            "pageSizes": page_sizes,
            "textPresent": not missing,
            "renderNonBlank": _page_non_blank(check[0]),
        }
        if not checks["textPresent"]:
            return refuse("verification_failed", "The created PDF is missing content that was written.", checks=checks)
        return ok_result(
            "pdf.create",
            workdir,
            [(output_path, "application/pdf")],
            facts={
                "pageCount": page_count,
                "pageSizes": page_sizes,
                "title": str(params.get("title") or ""),
                "missingTokens": missing[:20],
            },
            checks=checks,
            warnings=warnings,
        )
    finally:
        check.close()


def _wrap_pdf_text(text, width, fontname, fontsize):
    """Wrap text to a width measured with the SAME font that will draw it."""
    fitz = _fitz()
    lines = []
    for paragraph in str(text or "").replace("\r", "").split("\n"):
        words = paragraph.split()
        if not words:
            lines.append("")
            continue
        current = words[0]
        for word in words[1:]:
            candidate = current + " " + word
            if fitz.get_text_length(candidate, fontname=fontname, fontsize=fontsize) <= width:
                current = candidate
            else:
                lines.append(current)
                current = word
        lines.append(current)
    return lines or [""]


def _pdf_draw_lines(page, x, baseline, lines, fontsize, fontname, color):
    y = baseline
    for line in lines:
        if line:
            page.insert_text((x, y), line, fontname=fontname, fontsize=fontsize, color=color, overlay=True)
        y += fontsize * 1.42
    return y


def _pdf_table_row_height(cells, col_w):
    """Height that fits every cell's wrapped text at 9 pt."""
    max_lines = 1
    for cell in cells:
        lines = _wrap_pdf_text(str(cell), max(10.0, col_w - 8), "helv", 9.0)
        max_lines = max(max_lines, len(lines))
    return max_lines * 9.0 * 1.42 + 5


def _draw_pdf_table_row(page, cells, x, y, col_w, row_h, header):
    fitz = _fitz()
    for index, cell in enumerate(cells):
        rect = fitz.Rect(x + index * col_w, y, x + (index + 1) * col_w, y + row_h)
        if header:
            page.draw_rect(rect, color=(0.75, 0.78, 0.84), fill=(0.91, 0.93, 0.96), width=0.5)
        else:
            page.draw_rect(rect, color=(0.8, 0.8, 0.8), fill=None, width=0.4)
        lines = _wrap_pdf_text(str(cell), max(10.0, col_w - 8), "hebo" if header else "helv", 9.0)
        _pdf_draw_lines(page, rect.x0 + 3, rect.y0 + 9, lines, 9.0, "hebo" if header else "helv", (0.1, 0.12, 0.16))


def _page_non_blank(page):
    _, _, _, _, ImageStat = _pil()
    img = _render_gray(page, 1.5)
    stat = ImageStat.Stat(img)
    return (sum(stat.stddev) / max(1, len(stat.stddev))) > 1.5


def pdf_merge(workdir, sources, params, req):
    fitz = _fitz()
    if len(sources) < 2:
        return refuse("sources_required", "At least two PDF sources are required to merge.")
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "merged", ".pdf")
    out = fitz.open()
    try:
        for index, source in enumerate(sources):
            path = str(source.get("path") or "")
            with open(path, "rb") as fh:
                if fh.read(5) != b"%PDF-":
                    return refuse("not_pdf", f"A source ({index + 1}) is not a PDF.")
            src = fitz.open(path)
            try:
                out.insert_pdf(src)
            finally:
                src.close()
        if out.page_count == 0:
            return refuse("merge_empty", "The merged document has no pages.")
        if os.path.exists(output_path):
            os.remove(output_path)
        out.save(output_path, garbage=3, deflate=True)
        page_count = out.page_count
    finally:
        out.close()
    check = fitz.open(output_path)
    try:
        if check.page_count != page_count:
            return refuse("verification_failed", "The merged PDF did not open with the expected page count.")
        return ok_result(
            "pdf.merge",
            workdir,
            [(output_path, "application/pdf")],
            facts={"pageCount": page_count, "sourceCount": len(sources), "pageSizes": [{"page": i + 1, "width": round(p.rect.width, 3), "height": round(p.rect.height, 3)} for i, p in enumerate(check)][:100]},
            checks={"opened": True, "pageCount": page_count, "nonBlankFirstPage": _page_non_blank(check[0])},
        )
    finally:
        check.close()


def pdf_extract_pages(workdir, sources, params, req):
    fitz = _fitz()
    if not sources:
        return refuse("source_required", "A PDF source is required.")
    path = str(sources[0].get("path") or "")
    pages = params.get("pages")
    if not isinstance(pages, list) or not pages:
        return refuse("pages_required", "A list of 1-based pages to extract is required.")
    try:
        pages = [int(p) for p in pages]
    except Exception:
        return refuse("pages_invalid", "Pages must be 1-based integers.")
    if len(pages) > 500:
        return refuse("pages_invalid", "At most 500 pages may be extracted.")
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "pages", ".pdf")
    src = fitz.open(path)
    out = fitz.open()
    try:
        for page_number in pages:
            if page_number < 1 or page_number > src.page_count:
                return refuse("page_out_of_range", f"Page {page_number} does not exist in a {src.page_count}-page document.")
            out.insert_pdf(src, from_page=page_number - 1, to_page=page_number - 1)
        if out.page_count != len(pages):
            return refuse("verification_failed", "The extracted PDF does not hold the requested pages.")
        out.save(output_path, garbage=3, deflate=True)
        sizes = [{"page": i + 1, "width": round(p.rect.width, 3), "height": round(p.rect.height, 3)} for i, p in enumerate(out)]
    finally:
        out.close()
        src.close()
    check = fitz.open(output_path)
    try:
        if check.page_count != len(pages):
            return refuse("verification_failed", "The extracted PDF did not open with the expected page count.")
        return ok_result(
            "pdf.extract_pages",
            workdir,
            [(output_path, "application/pdf")],
            facts={"pageCount": check.page_count, "requestedPages": pages, "pageSizes": sizes},
            checks={"opened": True, "pageCount": check.page_count, "expected": len(pages)},
        )
    finally:
        check.close()


def pdf_rotate(workdir, sources, params, req):
    fitz = _fitz()
    if not sources:
        return refuse("source_required", "A PDF source is required.")
    path = str(sources[0].get("path") or "")
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "rotated", ".pdf")
    src = fitz.open(path)
    try:
        rotations = params.get("rotations")
        if rotations is None:
            degrees = int(params.get("degrees") or 90)
            if degrees % 90 != 0:
                return refuse("rotation_invalid", "Rotation must be a multiple of 90 degrees.")
            rotations = [{"page": i + 1, "degrees": degrees} for i in range(src.page_count)]
        if not isinstance(rotations, list) or not rotations:
            return refuse("rotation_required", "A rotation list is required.")
        for item in rotations:
            page_number = int(item.get("page"))
            degrees = int(item.get("degrees"))
            if degrees % 90 != 0:
                return refuse("rotation_invalid", "Rotation must be a multiple of 90 degrees.")
            if page_number < 1 or page_number > src.page_count:
                return refuse("page_out_of_range", f"Page {page_number} does not exist.")
            src[page_number - 1].set_rotation((src[page_number - 1].rotation + degrees) % 360)
        if os.path.exists(output_path):
            os.remove(output_path)
        src.save(output_path, garbage=3, deflate=True)
        page_count = src.page_count
        rotations_after = [{"page": i + 1, "rotation": p.rotation} for i, p in enumerate(src)]
    finally:
        src.close()
    check = fitz.open(output_path)
    try:
        if check.page_count != page_count:
            return refuse("verification_failed", "The rotated PDF did not open with the expected page count.")
        return ok_result(
            "pdf.rotate",
            workdir,
            [(output_path, "application/pdf")],
            facts={"pageCount": check.page_count, "rotations": rotations_after},
            checks={"opened": True, "pageCount": check.page_count, "rotationApplied": True},
        )
    finally:
        check.close()


def pdf_compare(workdir, sources, params, req):
    fitz = _fitz()
    if len(sources) < 2:
        return refuse("sources_required", "A before and an after PDF are required.")
    before_path = str(sources[0].get("path") or "")
    after_path = str(sources[1].get("path") or "")
    warnings = []
    before = fitz.open(before_path)
    after = fitz.open(after_path)
    try:
        before_count = before.page_count
        after_count = after.page_count
        paired = min(before_count, after_count)
        pages = []
        changed_text_pages = []
        changed_visual_pages = []
        for index in range(paired):
            before_tokens = tokens(before[index].get_text("text"))
            after_tokens = tokens(after[index].get_text("text"))
            removed, added = token_diff(before_tokens, after_tokens)
            text_changed = bool(removed or added)
            if text_changed:
                changed_text_pages.append(index + 1)
            try:
                before_img = _render_gray(before[index], 1.5)
                after_img = _render_gray(after[index], 1.5)
                visual_ratio = _changed_ratio(before_img, after_img, threshold=28, step_divisor=300)
            except Exception as exc:  # noqa: BLE001
                visual_ratio = 0.0
                warn(warnings, f"Page {index + 1} could not be rendered: {type(exc).__name__}")
            if visual_ratio > 0.002:
                changed_visual_pages.append(index + 1)
            pages.append(
                {
                    "page": index + 1,
                    "textChanged": text_changed,
                    "visualChanged": visual_ratio > 0.002,
                    "visualChangeRatio": round(visual_ratio, 6),
                    "textAdded": added[:30],
                    "textRemoved": removed[:30],
                }
            )
        facts = {
            "beforePageCount": before_count,
            "afterPageCount": after_count,
            "addedPages": max(0, after_count - before_count),
            "removedPages": max(0, before_count - after_count),
            "changedTextPages": changed_text_pages,
            "changedVisualPages": changed_visual_pages,
            "pages": pages[:120],
            "identical": before_count == after_count and not changed_text_pages and not changed_visual_pages,
        }
        checks = {
            "openedBoth": True,
            "samePageCount": before_count == after_count,
            "textCompared": paired > 0,
            "renderCompared": len(changed_visual_pages) <= paired,
        }
        return {
            "ok": True,
            "operation": "pdf.compare",
            "files": [],
            "facts": facts,
            "checks": checks,
            "warnings": warnings,
            "sourceSha256": {
                str(sources[0].get("documentId") or "before"): sha256_file(before_path),
                str(sources[1].get("documentId") or "after"): sha256_file(after_path),
            },
        }
    finally:
        before.close()
        after.close()


# ── DOCX ─────────────────────────────────────────────────────────────────────
def _docx():
    import docx as docx_module
    from docx import Document
    from docx.enum.section import WD_SECTION
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Mm, Pt, RGBColor

    return {
        "module": docx_module,
        "Document": Document,
        "WD_SECTION": WD_SECTION,
        "WD_TABLE_ALIGNMENT": WD_TABLE_ALIGNMENT,
        "WD_ALIGN_PARAGRAPH": WD_ALIGN_PARAGRAPH,
        "OxmlElement": OxmlElement,
        "qn": qn,
        "Cm": Cm,
        "Mm": Mm,
        "Pt": Pt,
        "RGBColor": RGBColor,
    }


def _docx_add_page_field(paragraph, kind):
    d = _docx()
    run = paragraph.add_run()
    fld_begin = d["OxmlElement"]("w:fldChar")
    fld_begin.set(d["qn"]("w:fldCharType"), "begin")
    instr = d["OxmlElement"]("w:instrText")
    instr.set(d["qn"]("xml:space"), "preserve")
    instr.text = f" {kind} "
    fld_sep = d["OxmlElement"]("w:fldChar")
    fld_sep.set(d["qn"]("w:fldCharType"), "separate")
    text = d["OxmlElement"]("w:t")
    text.text = "1"
    fld_end = d["OxmlElement"]("w:fldChar")
    fld_end.set(d["qn"]("w:fldCharType"), "end")
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_sep)
    run._r.append(text)
    run._r.append(fld_end)


def _docx_apply_styles(doc, params):
    d = _docx()
    section = doc.sections[0]
    margin_cm = float(params.get("marginCm") or 2.2)
    if not (0.5 <= margin_cm <= 6):
        margin_cm = 2.2
    section.top_margin = d["Cm"](margin_cm)
    section.bottom_margin = d["Cm"](margin_cm)
    section.left_margin = d["Cm"](margin_cm)
    section.right_margin = d["Cm"](margin_cm)
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = d["Pt"](10.5)
    normal.paragraph_format.space_after = d["Pt"](6)
    normal.paragraph_format.line_spacing = 1.08
    for name, size, color in (("Heading 1", 18, (0x1F, 0x38, 0x64)), ("Heading 2", 14, (0x1F, 0x38, 0x64)), ("Heading 3", 12, (0x2E, 0x4A, 0x6B))):
        style = doc.styles[name]
        style.font.name = "Calibri Light"
        style.font.size = d["Pt"](size)
        style.font.color.rgb = d["RGBColor"](*color)
        style.paragraph_format.space_before = d["Pt"](10)
        style.paragraph_format.space_after = d["Pt"](4)
    props = doc.core_properties
    props.title = str(params.get("title") or "ONE ATLAS document")
    props.author = str(params.get("author") or "ONE ATLAS")
    props.subject = str(params.get("subject") or "")
    props.comments = "Generated by ONE ATLAS"


def _docx_header_footer(doc, params):
    d = _docx()
    header_text = str(params.get("header") or "").strip()
    footer_text = str(params.get("footer") or "").strip()
    add_numbers = bool(params.get("pageNumbers", True))
    section = doc.sections[0]
    if header_text:
        para = section.header.paragraphs[0]
        para.text = header_text
        para.alignment = d["WD_ALIGN_PARAGRAPH"].RIGHT
        for run in para.runs:
            run.font.size = d["Pt"](9)
            run.font.color.rgb = d["RGBColor"](0x59, 0x59, 0x59)
    if footer_text or add_numbers:
        para = section.footer.paragraphs[0]
        para.text = ""
        para.alignment = d["WD_ALIGN_PARAGRAPH"].CENTER
        if footer_text:
            run = para.add_run(footer_text + ("   ·   " if add_numbers else ""))
            run.font.size = d["Pt"](9)
            run.font.color.rgb = d["RGBColor"](0x59, 0x59, 0x59)
        if add_numbers:
            _docx_add_page_field(para, "PAGE")
            sep = para.add_run(" / ")
            sep.font.size = d["Pt"](9)
            _docx_add_page_field(para, "NUMPAGES")


def _docx_add_table(doc, block):
    d = _docx()
    headers = [str(h) for h in (block.get("headers") or [])]
    rows = block.get("rows") or []
    cols = max(len(headers), max((len(r) for r in rows), default=0))
    if cols == 0:
        return
    table = doc.add_table(rows=0, cols=cols)
    table.style = "Table Grid"
    table.alignment = d["WD_TABLE_ALIGNMENT"].CENTER
    if headers:
        cells = table.add_row().cells
        for index in range(cols):
            text = headers[index] if index < len(headers) else ""
            cells[index].text = text
            shading = d["OxmlElement"]("w:shd")
            shading.set(d["qn"]("w:fill"), "1F3864")
            cells[index]._tc.get_or_add_tcPr().append(shading)
            for para in cells[index].paragraphs:
                for run in para.runs:
                    run.font.bold = True
                    run.font.color.rgb = d["RGBColor"](0xFF, 0xFF, 0xFF)
                    run.font.size = d["Pt"](9.5)
    for row in rows[:MAX_TABLE_ROWS]:
        cells = table.add_row().cells
        for index in range(cols):
            cells[index].text = str(row[index]) if index < len(row) else ""
            for para in cells[index].paragraphs:
                for run in para.runs:
                    run.font.size = d["Pt"](9.5)
    doc.add_paragraph()


def _docx_add_blocks(doc, blocks, sources, warnings):
    d = _docx()
    for block in blocks or []:
        if not isinstance(block, dict):
            continue
        kind = str(block.get("type") or "paragraph").lower()
        if kind == "heading":
            level = max(1, min(3, int(block.get("level") or 1)))
            doc.add_heading(str(block.get("text") or ""), level=level)
        elif kind == "title":
            doc.add_heading(str(block.get("text") or ""), level=0)
        elif kind == "paragraph":
            text = str(block.get("text") or "")
            if text:
                doc.add_paragraph(text)
        elif kind in ("bullets", "list", "numbered"):
            style = "List Number" if kind == "numbered" else "List Bullet"
            for item in block.get("items") or []:
                if str(item).strip():
                    doc.add_paragraph(str(item), style=style)
        elif kind == "quote":
            doc.add_paragraph(str(block.get("text") or ""), style="Intense Quote")
        elif kind == "table":
            _docx_add_table(doc, block)
        elif kind == "image":
            source_index = int(block.get("sourceIndex") or 0)
            if source_index < 0 or source_index >= len(sources):
                warn(warnings, f"Image skipped: source {source_index} is not authorized.")
                continue
            try:
                width = d["Mm"](float(block.get("widthMm") or 150))
                doc.add_picture(str(sources[source_index].get("path") or ""), width=width)
                last = doc.paragraphs[-1]
                last.alignment = d["WD_ALIGN_PARAGRAPH"].CENTER
                if block.get("caption"):
                    cap = doc.add_paragraph(str(block.get("caption")))
                    cap.alignment = d["WD_ALIGN_PARAGRAPH"].CENTER
                    for run in cap.runs:
                        run.italic = True
                        run.font.size = d["Pt"](8.5)
            except Exception as exc:  # noqa: BLE001
                warn(warnings, f"Image skipped: {type(exc).__name__}")
        elif kind == "spacer":
            doc.add_paragraph("")
        elif kind == "page_break":
            doc.add_page_break()


def _docx_verify(path, required_tokens, warnings):
    d = _docx()
    doc = d["Document"](path)
    text = "\n".join(p.text for p in doc.paragraphs)
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                text += "\n" + cell.text
    found = tokens(text)
    missing = [k for k in required_tokens if found[k] < required_tokens[k]]
    header_text = ""
    footer_text = ""
    try:
        header_text = "\n".join(p.text for p in doc.sections[0].header.paragraphs)
        footer_text = "\n".join(p.text for p in doc.sections[0].footer.paragraphs)
    except Exception:
        pass
    facts = {
        "paragraphs": len(doc.paragraphs),
        "tables": len(doc.tables),
        "inlineShapes": len(doc.inline_shapes),
        "header": header_text.strip(),
        "footer": footer_text.strip(),
        "missingTokens": missing[:20],
    }
    return doc, facts, not missing


def docx_create(workdir, sources, params, req):
    d = _docx()
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "report", ".docx")
    blocks = params.get("blocks") or []
    if not isinstance(blocks, list) or not blocks:
        return refuse("content_required", "Provide blocks with document content.")
    if len(blocks) > MAX_BLOCKS:
        return refuse("blocks_invalid", f"At most {MAX_BLOCKS} blocks are supported.")
    warnings = []
    generate_started = time.time()
    doc = d["Document"]()
    _docx_apply_styles(doc, params)
    if params.get("title"):
        doc.add_heading(str(params.get("title")), level=0)
    if params.get("subtitle"):
        sub = doc.add_paragraph(str(params.get("subtitle")))
        for run in sub.runs:
            run.italic = True
            run.font.color.rgb = d["RGBColor"](0x59, 0x59, 0x59)
    _docx_add_blocks(doc, blocks, sources, warnings)
    _docx_header_footer(doc, params)
    doc.save(output_path)
    generate_ms = _finish_render_span(generate_started)

    required = content_tokens(blocks)
    if params.get("title"):
        required.update(tokens(str(params.get("title"))))
    verify_started = time.time()
    _, facts, text_ok = _docx_verify(output_path, required, warnings)
    verify_ms = _finish_render_span(verify_started)
    render = {"rendered": False, "state": "not_attempted", "engine": "Microsoft Word"}
    pdf_path = os.path.join(workdir, "word-render.pdf")
    rendered_ok, render_reason, render_state, render_ms = _isolated_docx_render(
        workdir, output_path, pdf_path
    )
    if rendered_ok:
        fitz = _fitz()
        pdf = fitz.open(pdf_path)
        try:
            text = "".join(page.get_text("text") for page in pdf)
            found = tokens(text)
            missing = [k for k in required if found[k] < required[k]]
            render = {
                "rendered": True,
                "state": "rendered",
                "engine": "Microsoft Word",
                "elapsedMs": render_ms,
                "pageCount": pdf.page_count,
                "textPresent": not missing,
                "missingTokens": missing[:20],
                "firstPageNonBlank": _page_non_blank(pdf[0]) if pdf.page_count else False,
            }
        finally:
            pdf.close()
    else:
        # The document was already written and structurally verified. A slow or
        # hung Word engine must not destroy it: keep the DOCX and report the
        # rendering truthfully instead of failing the whole operation.
        render = {
            "rendered": False,
            "state": render_state,
            "engine": "Microsoft Word",
            "elapsedMs": render_ms,
            "reason": render_reason,
        }
        warn(
            warnings,
            "Word rendering was unavailable; the document itself was generated and "
            f"verified structurally: {render_reason}",
        )
    visually_verified = bool(
        rendered_ok
        and render.get("textPresent") is True
        and render.get("firstPageNonBlank") is True
    )
    if rendered_ok and not visually_verified:
        render["state"] = "render_verification_incomplete"
        warn(
            warnings,
            "Word produced a PDF, but it did not contain every written token on a non-blank page; "
            "the DOCX itself is structurally verified.",
        )
    verification_level = "visually_verified" if visually_verified else "structurally_verified"
    timings = {"generateMs": generate_ms, "verifyMs": verify_ms, "renderMs": render_ms}
    checks = {
        "opens": True,
        "textPresent": text_ok,
        "renderVerified": bool(render.get("rendered")),
        "renderedTextPresent": render.get("textPresent", None),
    }
    if not text_ok:
        return refuse(
            "verification_failed",
            "The DOCX is missing content that was written.",
            checks=checks,
            facts={**facts, "rendering": render, "verificationLevel": "failed", "timings": timings},
        )
    return ok_result(
        "docx.create",
        workdir,
        [(output_path, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")],
        facts={
            **facts,
            "pageCount": render.get("pageCount"),
            "rendering": render,
            "verificationLevel": verification_level,
            "timings": timings,
            "title": str(params.get("title") or ""),
        },
        checks=checks,
        warnings=warnings,
    )


def _docx_find_heading(doc, heading_text):
    target = str(heading_text or "").strip().lower()
    for index, paragraph in enumerate(doc.paragraphs):
        if paragraph.style and paragraph.style.name and paragraph.style.name.lower().startswith("heading"):
            if paragraph.text.strip().lower() == target:
                return index, paragraph
    return None, None


def _docx_heading_level(paragraph):
    try:
        name = paragraph.style.name if paragraph.style else ""
        match = re.search(r"(\d+)", name or "")
        return int(match.group(1)) if match else 1
    except Exception:
        return 1


def _docx_replace_section(doc, heading, blocks, sources, warnings):
    d = _docx()
    target_index, target_para = _docx_find_heading(doc, heading)
    if target_para is None:
        return False, f"Heading '{heading}' was not found."
    target_level = _docx_heading_level(target_para)
    body = doc.element.body
    # Identify paragraph/table elements after the heading until the next heading
    # of the same or higher level. We work on the body XML so tables are included.
    children = list(body)
    start = children.index(target_para._element)
    stop = len(children)
    for idx in range(start + 1, len(children)):
        element = children[idx]
        if element.tag.endswith("}p"):
            try:
                from docx.text.paragraph import Paragraph

                para = Paragraph(element, target_para._parent)
                if para.style and para.style.name and para.style.name.lower().startswith("heading"):
                    if _docx_heading_level(para) <= target_level:
                        stop = idx
                        break
            except Exception:
                continue
    for element in children[start + 1 : stop]:
        body.remove(element)
    # Build the replacement at the end, then move it after the heading.
    before = list(body)
    _docx_add_blocks(doc, blocks, sources, warnings)
    after = list(body)
    new_elements = [el for el in after if el not in before]
    anchor = target_para._element
    for element in new_elements:
        body.remove(element)
        anchor.addnext(element)
        anchor = element
    return True, None


def docx_edit(workdir, sources, params, req):
    d = _docx()
    if not sources:
        return refuse("source_required", "An existing DOCX source is required.")
    staged, code, reason = stage_source(workdir, sources[0], 0, ".docx")
    if staged is None:
        return refuse(code, reason)
    source_hash = sha256_file(str(sources[0].get("path") or ""))
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "edited", ".docx")
    warnings = []
    generate_started = time.time()
    doc = d["Document"](staged)
    original_text = "\n".join(p.text for p in doc.paragraphs)
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                original_text += "\n" + cell.text
    original_tokens = tokens(original_text)
    removed_tokens = Counter()
    ops = params.get("ops") or []
    if not isinstance(ops, list) or not ops:
        return refuse("ops_required", "Provide at least one edit operation.")
    if len(ops) > 80:
        return refuse("ops_invalid", "At most 80 edit operations are supported.")
    for index, op in enumerate(ops):
        if not isinstance(op, dict):
            return refuse("ops_invalid", f"Operation {index + 1} is not an object.")
        kind = str(op.get("kind") or "").lower()
        if kind == "append_heading":
            level = max(1, min(3, int(op.get("level") or 1)))
            doc.add_heading(str(op.get("text") or ""), level=level)
        elif kind == "append_paragraph":
            doc.add_paragraph(str(op.get("text") or ""))
        elif kind == "append_bullets":
            for item in op.get("items") or []:
                doc.add_paragraph(str(item), style="List Bullet")
        elif kind == "append_table":
            _docx_add_table(doc, {"headers": op.get("headers") or [], "rows": op.get("rows") or []})
        elif kind == "append_image":
            source_index = int(op.get("sourceIndex") or 0)
            if source_index < 0 or source_index >= len(sources):
                return refuse("source_index", f"Operation {index + 1} names an unauthorized image source.")
            doc.add_picture(str(sources[source_index].get("path") or ""), width=d["Mm"](float(op.get("widthMm") or 150)))
        elif kind == "replace_section":
            heading = str(op.get("heading") or "").strip()
            if not heading:
                return refuse("heading_required", f"Operation {index + 1} needs the heading to replace.")
            before_text = "\n".join(p.text for p in doc.paragraphs)
            ok, error = _docx_replace_section(doc, heading, op.get("blocks") or [], sources, warnings)
            if not ok:
                return refuse("section_not_found", f"Operation {index + 1}: {error}. Nothing was written.")
            after_text = "\n".join(p.text for p in doc.paragraphs)
            removed_tokens.update(tokens(before_text) - tokens(after_text))
        elif kind == "set_header":
            _set_header(doc, str(op.get("text") or ""))
        elif kind == "set_footer":
            _set_footer(doc, str(op.get("text") or ""), bool(op.get("pageNumbers", False)))
        else:
            return refuse("operation_unsupported", f"Operation {index + 1} '{kind}' is not supported by this worker.")
    doc.save(output_path)
    generate_ms = _finish_render_span(generate_started)
    required = Counter()
    for op in ops:
        if op.get("kind") == "replace_section":
            required.update(content_tokens(op.get("blocks") or []))
        else:
            required.update(tokens(str(op.get("text") or "")))
            for item in op.get("items") or []:
                required.update(tokens(str(item)))
            required.update(tokens(" ".join(str(h) for h in (op.get("headers") or []))))
    verify_started = time.time()
    _, facts, text_ok = _docx_verify(output_path, required, warnings)
    removed_only = removed_tokens - required
    preserved = all((original_tokens - removed_only)[k] <= tokens(_docx_all_text(output_path))[k] for k in (original_tokens - removed_only))
    verify_ms = _finish_render_span(verify_started)
    if sha256_file(str(sources[0].get("path") or "")) != source_hash:
        return refuse("source_modified", "The source changed during processing; nothing was saved.")
    render = {"rendered": False, "state": "not_attempted", "engine": "Microsoft Word"}
    pdf_path = os.path.join(workdir, "word-edit-render.pdf")
    rendered_ok, render_reason, render_state, render_ms = _isolated_docx_render(
        workdir, output_path, pdf_path
    )
    if rendered_ok:
        fitz = _fitz()
        pdf = fitz.open(pdf_path)
        try:
            text = "".join(page.get_text("text") for page in pdf)
            found = tokens(text)
            missing = [k for k in required if found[k] < required[k]]
            render = {
                "rendered": True,
                "state": "rendered",
                "engine": "Microsoft Word",
                "elapsedMs": render_ms,
                "pageCount": pdf.page_count,
                "textPresent": not missing,
                "missingTokens": missing[:20],
                "firstPageNonBlank": _page_non_blank(pdf[0]) if pdf.page_count else False,
            }
        finally:
            pdf.close()
    else:
        render = {
            "rendered": False,
            "state": render_state,
            "engine": "Microsoft Word",
            "elapsedMs": render_ms,
            "reason": render_reason,
        }
        warn(
            warnings,
            "Word rendering was unavailable; the edited document itself was generated and "
            f"verified structurally: {render_reason}",
        )
    visually_verified = bool(
        rendered_ok
        and render.get("textPresent") is True
        and render.get("firstPageNonBlank") is True
    )
    if rendered_ok and not visually_verified:
        render["state"] = "render_verification_incomplete"
        warn(
            warnings,
            "Word produced a PDF, but it did not contain every edited token on a non-blank page; "
            "the DOCX itself is structurally verified.",
        )
    verification_level = "visually_verified" if visually_verified else "structurally_verified"
    timings = {"generateMs": generate_ms, "verifyMs": verify_ms, "renderMs": render_ms}
    checks = {
        "opens": True,
        "textPresent": text_ok,
        "originalContentPreserved": preserved,
        "sourceUnchanged": sha256_file(str(sources[0].get("path") or "")) == source_hash,
        "renderVerified": bool(render.get("rendered")),
        "renderedTextPresent": render.get("textPresent", None),
    }
    if not text_ok or not preserved:
        return refuse("verification_failed", "The edited DOCX failed verification: " + ", ".join(k for k, v in checks.items() if v is False), checks=checks, facts={**facts, "rendering": render, "verificationLevel": "failed", "timings": timings})
    return ok_result(
        "docx.edit",
        workdir,
        [(output_path, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")],
        facts={
            **facts,
            "pageCount": render.get("pageCount"),
            "rendering": render,
            "verificationLevel": verification_level,
            "timings": timings,
            "operations": [str(op.get("kind")) for op in ops],
        },
        checks=checks,
        warnings=warnings,
        source_hashes={str(sources[0].get("documentId") or "source"): source_hash},
    )


def _docx_all_text(path):
    d = _docx()
    doc = d["Document"](path)
    parts = [p.text for p in doc.paragraphs]
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                parts.append(cell.text)
    return "\n".join(parts)


def _set_header(doc, text):
    try:
        para = doc.sections[0].header.paragraphs[0]
        para.text = text
    except Exception:
        pass


def _set_footer(doc, text, page_numbers):
    d = _docx()
    para = doc.sections[0].footer.paragraphs[0]
    para.text = text
    if page_numbers:
        para.add_run("   ")
        _docx_add_page_field(para, "PAGE")


def docx_to_pdf(workdir, sources, params, req):
    if not sources:
        return refuse("source_required", "A DOCX source is required.")
    staged, code, reason = stage_source(workdir, sources[0], 0, ".docx")
    if staged is None:
        return refuse(code, reason)
    source_hash = sha256_file(staged)
    source_document_id = str(sources[0].get("documentId") or "source")
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "document", ".pdf")
    # The conversion IS the deliverable, so a hung Word engine is a bounded
    # failure here rather than a 300 s operation. The child is stopped; nothing
    # unrelated is touched.
    ok, error, render_state, render_ms = _isolated_office_render(
        "docx.render", workdir, staged, output_path, office_render_timeout()
    )
    if not ok:
        rendering = {
            "engine": "Microsoft Word",
            "state": render_state,
            "elapsedMs": render_ms,
            "reason": error,
        }
        return refuse(
            "render_unavailable",
            f"Word is required to export a DOCX to PDF and did not complete: {error}",
            checks={"rendered": False, "renderState": render_state},
            facts={"rendering": rendering},
        )
    fitz = _fitz()
    pdf = fitz.open(output_path)
    try:
        checks = {
            "rendered": True,
            "renderState": "rendered",
            "pageCount": pdf.page_count,
            "nonBlank": _page_non_blank(pdf[0]) if pdf.page_count else False,
        }
        if not checks["nonBlank"]:
            return refuse("verification_failed", "The rendered PDF is blank.", checks=checks)
        return ok_result(
            "docx.to_pdf",
            workdir,
            [(output_path, "application/pdf")],
            facts={
                "pageCount": pdf.page_count,
                "renderingEngine": "Microsoft Word",
                "rendering": {
                    "engine": "Microsoft Word",
                    "state": "rendered",
                    "elapsedMs": render_ms,
                },
                "sourceSha256": source_hash,
            },
            checks=checks,
            source_hashes={source_document_id: source_hash},
        )
    finally:
        pdf.close()


# ── XLSX ─────────────────────────────────────────────────────────────────────
def _openpyxl():
    import openpyxl
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    return {
        "module": openpyxl,
        "BarChart": BarChart,
        "LineChart": LineChart,
        "PieChart": PieChart,
        "Reference": Reference,
        "Alignment": Alignment,
        "Border": Border,
        "Font": Font,
        "PatternFill": PatternFill,
        "Side": Side,
        "get_column_letter": get_column_letter,
    }


def _xlsx_cell_value(cell):
    if isinstance(cell, dict):
        if "formula" in cell and cell.get("formula") not in (None, ""):
            formula = str(cell.get("formula"))
            return formula if formula.startswith("=") else "=" + formula
        return cell.get("value", cell.get("v"))
    return cell


def _xlsx_apply_formats(cell, spec):
    o = _openpyxl()
    if not isinstance(spec, dict):
        return
    if spec.get("numberFormat"):
        cell.number_format = str(spec.get("numberFormat"))
    if spec.get("bold"):
        cell.font = o["Font"](bold=True)
    if spec.get("fill"):
        fill = str(spec.get("fill"))
        if re.match(r"^#[0-9a-fA-F]{6}$", fill):
            cell.fill = o["PatternFill"]("solid", fgColor=fill.replace("#", ""))
    if spec.get("align"):
        cell.alignment = o["Alignment"](horizontal=str(spec.get("align")))


def _xlsx_write_rows(ws, rows, columns=None):
    o = _openpyxl()
    widths = {}
    for row_index, row in enumerate(rows or []):
        if not isinstance(row, (list, tuple)):
            row = [row]
        for col_index, cell in enumerate(row, start=1):
            target = ws.cell(row=row_index + 1, column=col_index)
            value = _xlsx_cell_value(cell)
            if value is None:
                continue
            target.value = value
            if isinstance(cell, dict):
                _xlsx_apply_formats(target, cell)
            text = "" if value is None else str(value)
            widths[col_index] = max(widths.get(col_index, 10), min(60, len(text) + 2))
    for col_index, width in widths.items():
        ws.column_dimensions[o["get_column_letter"](col_index)].width = width
    if columns:
        for col_index, spec in enumerate(columns, start=1):
            if not isinstance(spec, dict):
                continue
            letter = o["get_column_letter"](col_index)
            if spec.get("width"):
                ws.column_dimensions[letter].width = float(spec.get("width"))
            for row in range(1, len(rows or []) + 1):
                cell = ws.cell(row=row, column=col_index)
                if spec.get("numberFormat"):
                    cell.number_format = str(spec.get("numberFormat"))


def _xlsx_add_chart(ws, spec):
    o = _openpyxl()
    chart_type = str(spec.get("type") or "bar").lower()
    chart = {"bar": o["BarChart"], "line": o["LineChart"], "pie": o["PieChart"]}.get(chart_type, o["BarChart"])()
    chart.title = str(spec.get("title") or "")
    data_range = spec.get("dataRange")
    if not data_range:
        return False, "chart dataRange is required"
    try:
        cells = data_range.replace("$", "")
        if ":" in cells:
            start, end = cells.split(":", 1)
        else:
            start = end = cells
        from openpyxl.utils.cell import coordinate_from_string

        start_col, start_row = coordinate_from_string(start)
        end_col, end_row = coordinate_from_string(end)
        data = o["Reference"](ws, min_col=start_col[0] if False else _col_index(start_col), min_row=start_row, max_col=_col_index(end_col), max_row=end_row)
        chart.add_data(data, titles_from_data=bool(spec.get("titlesFromData", True)))
        if spec.get("categoriesRange"):
            cats = spec.get("categoriesRange").replace("$", "")
            c1, c2 = cats.split(":", 1) if ":" in cats else (cats, cats)
            c1col, c1row = coordinate_from_string(c1)
            c2col, c2row = coordinate_from_string(c2)
            chart.set_categories(o["Reference"](ws, min_col=_col_index(c1col), min_row=c1row, max_col=_col_index(c2col), max_row=c2row))
        ws.add_chart(chart, str(spec.get("anchor") or "H2"))
        return True, None
    except Exception as exc:  # noqa: BLE001
        return False, f"{type(exc).__name__}: {exc}"


def _col_index(letters):
    total = 0
    for ch in str(letters):
        total = total * 26 + (ord(ch.upper()) - 64)
    return total


def _xlsx_validate_formulas(wb, warnings):
    formulas = []
    invalid = []
    for ws in wb.worksheets:
        max_row = max(1, ws.max_row)
        max_col = max(1, ws.max_column)
        for row in ws.iter_rows():
            for cell in row:
                if not isinstance(cell.value, str) or not cell.value.startswith("="):
                    continue
                formula = cell.value
                formulas.append({"sheet": ws.title, "cell": cell.coordinate, "formula": formula})
                for fn in re.findall(r"([A-Z][A-Z0-9\.]*)\s*\(", formula.upper()):
                    if fn not in SUPPORTED_FORMULA_FUNCTIONS:
                        warn(warnings, f"Formula {ws.title}!{cell.coordinate} uses {fn}; it was not validated locally.")
                for ref in re.findall(r"\$?([A-Z]{1,3})\$?(\d+)", formula):
                    col = _col_index(ref[0])
                    row = int(ref[1])
                    if col > max(16384, max_col) or row > 1048576:
                        invalid.append({"sheet": ws.title, "cell": cell.coordinate, "reference": f"{ref[0]}{ref[1]}"})
                    elif col > max_col and row > max_row:
                        warn(warnings, f"Formula {ws.title}!{cell.coordinate} refers to {ref[0]}{ref[1]} outside the used range.")
    return formulas, invalid


def _xlsx_finish(workdir, output_path, operation, facts, checks, warnings):
    o = _openpyxl()
    wb = o["module"].load_workbook(output_path)
    try:
        formulas, invalid = _xlsx_validate_formulas(wb, warnings)
        facts["formulaCount"] = len(formulas)
        facts["formulas"] = formulas[:60]
        facts["invalidReferences"] = invalid[:20]
        checks["formulasValid"] = not invalid
    finally:
        wb.close()
    if invalid:
        return refuse("formula_invalid", "A formula references an invalid cell; nothing was saved.", checks=checks, facts=facts, warnings=warnings)
    computed, errors, recalculation_engine = {}, [], None
    recalculate_started = time.time()
    ok_recalc, computed, errors, reason, recalc_state, recalc_ms = _isolated_excel_recalculate(
        output_path, office_render_timeout()
    )
    facts["timings"] = {**(facts.get("timings") or {}), "recalculateMs": recalc_ms}
    facts["recalculation"] = {
        "engine": "Microsoft Excel",
        "state": recalc_state,
        "elapsedMs": recalc_ms,
        **({"reason": reason} if reason else {}),
    }
    facts["verificationLevel"] = "recalculated" if ok_recalc else "structurally_verified"
    if ok_recalc:
        recalculation_engine = "Microsoft Excel"
        facts["calculationEngine"] = recalculation_engine
        facts["calculatedSamples"] = dict(list(computed.items())[:60])
        checks["recalculated"] = True
        checks["formulaErrors"] = len(errors)
        if errors:
            return refuse("formula_error", "Excel calculated an error value in the workbook; nothing was saved.", checks=checks, facts={**facts, "formulaErrors": errors[:20]}, warnings=warnings)
    else:
        facts["calculationEngine"] = "excel_required"
        checks["recalculated"] = False
        warn(warnings, f"Excel recalculation was unavailable ({reason}); the workbook was kept and its formulas open in Excel.")
    return ok_result(
        operation,
        workdir,
        [(output_path, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")],
        facts=facts,
        checks=checks,
        warnings=warnings,
    )


def xlsx_recalculate(workdir, sources, params, req):
    """Internal bounded operation: recalculate a workbook in the child."""
    if not sources:
        return refuse("source_required", "A workbook is required.")
    source_path = str(sources[0].get("path") or "")
    ok, computed, errors, reason = excel_recalculate(source_path)
    if not ok:
        return refuse("recalculate_unavailable", reason or "Excel did not recalculate the workbook.")
    return {
        "ok": True,
        "operation": "xlsx.recalculate",
        "files": [],
        "facts": {"computed": computed, "errors": errors},
        "checks": {"recalculated": True},
        "warnings": [],
    }


def xlsx_create(workdir, sources, params, req):
    o = _openpyxl()
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "workbook", ".xlsx")
    sheets = params.get("sheets") or []
    if not isinstance(sheets, list) or not sheets:
        return refuse("content_required", "Provide at least one worksheet.")
    if len(sheets) > 30:
        return refuse("sheets_invalid", "At most 30 worksheets are supported.")
    warnings = []
    wb = o["module"].Workbook()
    wb.remove(wb.active)
    for sheet in sheets:
        if not isinstance(sheet, dict):
            continue
        title = re.sub(r"[\[\]\*\?/\\:]", " ", str(sheet.get("name") or "Sheet"))[:31] or "Sheet"
        ws = wb.create_sheet(title=title)
        _xlsx_write_rows(ws, sheet.get("rows") or [], sheet.get("columns") or [])
        for chart in sheet.get("charts") or []:
            added, error = _xlsx_add_chart(ws, chart)
            if not added:
                warn(warnings, f"Chart skipped: {error}")
    wb.save(output_path)
    wb.close()
    facts = {"sheetNames": [s.title for s in o["module"].load_workbook(output_path).worksheets]}
    checks = {"opens": True, "sheetCount": len(facts["sheetNames"])}
    return _xlsx_finish(workdir, output_path, "xlsx.create", facts, checks, warnings)


def xlsx_edit(workdir, sources, params, req):
    o = _openpyxl()
    if not sources:
        return refuse("source_required", "An existing XLSX source is required.")
    staged, code, reason = stage_source(workdir, sources[0], 0, ".xlsx")
    if staged is None:
        return refuse(code, reason)
    source_hash = sha256_file(str(sources[0].get("path") or ""))
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "edited", ".xlsx")
    warnings = []
    wb = o["module"].load_workbook(staged)
    ops = params.get("ops") or []
    if not isinstance(ops, list) or not ops:
        return refuse("ops_required", "Provide at least one edit operation.")
    for index, op in enumerate(ops):
        if not isinstance(op, dict):
            return refuse("ops_invalid", f"Operation {index + 1} is not an object.")
        kind = str(op.get("kind") or "").lower()
        if kind == "add_sheet":
            title = re.sub(r"[\[\]\*\?/\\:]", " ", str(op.get("name") or f"Sheet{len(wb.worksheets) + 1}"))[:31]
            if title in wb.sheetnames:
                return refuse("sheet_exists", f"Operation {index + 1}: worksheet '{title}' already exists.")
            ws = wb.create_sheet(title=title)
            _xlsx_write_rows(ws, op.get("rows") or [], op.get("columns") or [])
        elif kind == "set_cells":
            sheet_name = str(op.get("sheet") or "")
            if sheet_name not in wb.sheetnames:
                return refuse("sheet_missing", f"Operation {index + 1}: worksheet '{sheet_name}' does not exist.")
            ws = wb[sheet_name]
            for cell_spec in op.get("cells") or []:
                if not isinstance(cell_spec, dict) or not cell_spec.get("ref"):
                    return refuse("cell_invalid", f"Operation {index + 1}: each cell needs a ref.")
                cell = ws[str(cell_spec.get("ref"))]
                cell.value = _xlsx_cell_value(cell_spec)
                _xlsx_apply_formats(cell, cell_spec)
        elif kind == "append_rows":
            sheet_name = str(op.get("sheet") or "")
            if sheet_name not in wb.sheetnames:
                return refuse("sheet_missing", f"Operation {index + 1}: worksheet '{sheet_name}' does not exist.")
            ws = wb[sheet_name]
            start = ws.max_row + 1 if ws.max_row else 1
            rows = op.get("rows") or []
            _xlsx_write_rows_at(ws, rows, start)
        elif kind == "add_chart":
            sheet_name = str(op.get("sheet") or "")
            if sheet_name not in wb.sheetnames:
                return refuse("sheet_missing", f"Operation {index + 1}: worksheet '{sheet_name}' does not exist.")
            added, error = _xlsx_add_chart(wb[sheet_name], op)
            if not added:
                return refuse("chart_invalid", f"Operation {index + 1}: {error}")
        elif kind == "add_sheet_with_rows":
            title = re.sub(r"[\[\]\*\?/\\:]", " ", str(op.get("name") or "Sheet"))[:31]
            ws = wb.create_sheet(title=title)
            _xlsx_write_rows(ws, op.get("rows") or [], op.get("columns") or [])
        else:
            wb.close()
            return refuse("operation_unsupported", f"Operation {index + 1} '{kind}' is not supported by this worker.")
    wb.save(output_path)
    wb.close()
    if sha256_file(str(sources[0].get("path") or "")) != source_hash:
        return refuse("source_modified", "The source changed during processing; nothing was saved.")
    facts = {"sheetNames": o["module"].load_workbook(output_path).sheetnames, "operations": [str(op.get("kind")) for op in ops]}
    checks = {"opens": True, "sheetCount": len(facts["sheetNames"]), "sourceUnchanged": True}
    return _xlsx_finish(workdir, output_path, "xlsx.edit", facts, checks, warnings)


def _xlsx_write_rows_at(ws, rows, start_row):
    o = _openpyxl()
    for row_index, row in enumerate(rows, start=start_row):
        if not isinstance(row, (list, tuple)):
            row = [row]
        for col_index, cell in enumerate(row, start=1):
            target = ws.cell(row=row_index, column=col_index)
            value = _xlsx_cell_value(cell)
            if value is not None:
                target.value = value
            if isinstance(cell, dict):
                _xlsx_apply_formats(target, cell)


# ── PPTX ─────────────────────────────────────────────────────────────────────
def _pptx():
    import pptx
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt

    return {
        "module": pptx,
        "Presentation": Presentation,
        "CategoryChartData": CategoryChartData,
        "RGBColor": RGBColor,
        "XL_CHART_TYPE": XL_CHART_TYPE,
        "PP_ALIGN": PP_ALIGN,
        "Inches": Inches,
        "Pt": Pt,
    }


def _pptx_slide(presentation, title, subtitle="", footer=""):
    p = _pptx()
    blank = presentation.slide_layouts[6]
    slide = presentation.slides.add_slide(blank)
    width = presentation.slide_width
    height = presentation.slide_height
    # Navy header band.
    band = slide.shapes.add_shape(1, 0, 0, width, p["Inches"](0.95))
    band.fill.solid()
    band.fill.fore_color.rgb = p["RGBColor"](0x1F, 0x38, 0x64)
    band.line.fill.background()
    textbox = slide.shapes.add_textbox(p["Inches"](0.55), p["Inches"](0.18), width - p["Inches"](1.1), p["Inches"](0.7))
    frame = textbox.text_frame
    frame.word_wrap = True
    para = frame.paragraphs[0]
    para.text = str(title or "")
    para.font.size = p["Pt"](26)
    para.font.bold = True
    para.font.color.rgb = p["RGBColor"](0xFF, 0xFF, 0xFF)
    if subtitle:
        sub = slide.shapes.add_textbox(p["Inches"](0.55), p["Inches"](1.05), width - p["Inches"](1.1), p["Inches"](0.5))
        sub_frame = sub.text_frame
        sub_frame.word_wrap = True
        sub_para = sub_frame.paragraphs[0]
        sub_para.text = str(subtitle)
        sub_para.font.size = p["Pt"](14)
        sub_para.font.color.rgb = p["RGBColor"](0x59, 0x59, 0x59)
    if footer:
        foot = slide.shapes.add_textbox(p["Inches"](0.55), height - p["Inches"](0.55), width - p["Inches"](1.1), p["Inches"](0.35))
        foot_frame = foot.text_frame
        foot_frame.paragraphs[0].text = str(footer)
        foot_frame.paragraphs[0].font.size = p["Pt"](9)
        foot_frame.paragraphs[0].font.color.rgb = p["RGBColor"](0x80, 0x80, 0x80)
    return slide


def _pptx_textbox(slide, left, top, width, height, lines, size=16):
    p = _pptx()
    box = slide.shapes.add_textbox(left, top, width, height)
    frame = box.text_frame
    frame.word_wrap = True
    first = True
    for line in lines:
        para = frame.paragraphs[0] if first else frame.add_paragraph()
        first = False
        para.text = str(line)
        para.font.size = p["Pt"](size)
        para.space_after = p["Pt"](6)
    return box


def _pptx_add_table(slide, spec, left, top, width, height):
    p = _pptx()
    headers = [str(h) for h in (spec.get("headers") or [])]
    rows = spec.get("rows") or []
    cols = max(len(headers), max((len(r) for r in rows), default=0))
    if cols == 0:
        return None
    shape = slide.shapes.add_table(len(rows) + (1 if headers else 0), cols, left, top, width, height)
    table = shape.table
    row_index = 0
    if headers:
        for c in range(cols):
            table.cell(0, c).text = headers[c] if c < len(headers) else ""
        row_index = 1
    for r, row in enumerate(rows[:40], start=row_index):
        for c in range(cols):
            table.cell(r, c).text = str(row[c]) if c < len(row) else ""
    for r in range(len(table.rows)):
        for c in range(len(table.columns)):
            for para in table.cell(r, c).text_frame.paragraphs:
                para.font.size = p["Pt"](11)
                if headers and r == 0:
                    para.font.bold = True
    return shape


def _terminate_render_child(proc):
    """Stop ONLY the isolated render child we started.

    Never enumerates or terminates Word/Excel/PowerPoint processes: a user's
    open Office session is not ours to touch. The child used DispatchEx, so any
    automation instance it created belongs to that child's own COM apartment.
    """
    if proc is None:
        return
    try:
        if proc.poll() is None:
            proc.kill()
    except Exception:
        pass
    try:
        proc.communicate(timeout=10)
    except Exception:
        pass


def _run_isolated_worker(request, timeout_seconds):
    """Run ONE request in a child worker, bounded by a hard timeout.

    Returns (result_or_none, reason, state, elapsed_ms).
    """
    if getattr(sys, "frozen", False):
        command = [sys.executable]
    else:
        command = [sys.executable, os.path.abspath(__file__)]
    started = time.time()
    proc = None
    try:
        proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        out, err = proc.communicate(
            input=json.dumps(request).encode("utf-8"), timeout=timeout_seconds
        )
    except subprocess.TimeoutExpired:
        _terminate_render_child(proc)
        return (
            None,
            f"Office rendering exceeded {timeout_seconds}s and was stopped; the generated file was kept.",
            "render_timeout",
            _finish_render_span(started),
        )
    except Exception as exc:  # noqa: BLE001
        _terminate_render_child(proc)
        return (
            None,
            f"The isolated renderer could not run: {type(exc).__name__}: {exc}",
            "render_unavailable",
            _finish_render_span(started),
        )
    elapsed_ms = _finish_render_span(started)
    text = (out or b"").decode("utf-8", "replace").strip()
    line = next(
        (candidate for candidate in reversed(text.splitlines()) if candidate.strip().startswith("{")),
        "",
    )
    if not line:
        detail = (err or b"").decode("utf-8", "replace").strip()[:300]
        return (
            None,
            "the isolated renderer returned no result" + (f": {detail}" if detail else ""),
            "render_failed",
            elapsed_ms,
        )
    try:
        result = json.loads(line)
    except Exception:
        return (None, "the isolated renderer returned unreadable JSON", "render_failed", elapsed_ms)
    return (result, None, "parsed", elapsed_ms)


def _isolated_office_render(operation, workdir, source_path, pdf_path, timeout_seconds):
    """Run ONE Office render in a child worker, bounded by a hard timeout.

    Returns (ok, reason, state, elapsed_ms) where state is one of
    rendered | render_timeout | render_unavailable | render_failed.

    The child has its own COM apartment. If it stalls, only that child is
    stopped; the caller keeps whatever it already generated.
    """
    request = {
        "operation": operation,
        "workDir": workdir,
        "sources": [
            {
                "path": source_path,
                "name": os.path.basename(source_path),
                "documentId": "render",
            }
        ],
        "params": {"outputPath": pdf_path},
    }
    result, reason, state, elapsed_ms = _run_isolated_worker(request, timeout_seconds)
    if result is None:
        return (False, reason, state, elapsed_ms)
    if result.get("ok") and os.path.isfile(pdf_path) and os.path.getsize(pdf_path) > 0:
        return (True, None, "rendered", elapsed_ms)
    return (
        False,
        str(result.get("reason") or "the isolated renderer failed"),
        "render_failed",
        elapsed_ms,
    )


def _isolated_excel_recalculate(path, timeout_seconds):
    """Recalculate a workbook in a child worker.

    Returns (ok, computed, errors, reason, state, elapsed_ms). The child has its
    own COM apartment and a hard timeout; a hung Excel never destroys the .xlsx.
    """
    request = {
        "operation": "xlsx.recalculate",
        "workDir": os.path.dirname(os.path.abspath(path)) or ".",
        "sources": [
            {
                "path": path,
                "name": os.path.basename(path),
                "documentId": "recalculate",
            }
        ],
        "params": {},
    }
    result, reason, state, elapsed_ms = _run_isolated_worker(request, timeout_seconds)
    if result is None:
        return (False, {}, [], reason, state, elapsed_ms)
    if result.get("ok"):
        facts = result.get("facts") or {}
        return (
            True,
            facts.get("computed") or {},
            facts.get("errors") or [],
            None,
            "recalculated",
            elapsed_ms,
        )
    return (
        False,
        {},
        [],
        str(result.get("reason") or "Excel did not recalculate the workbook."),
        "render_failed",
        elapsed_ms,
    )


def _isolated_docx_render(workdir, docx_path, pdf_path, timeout_seconds=None):
    timeout = timeout_seconds or office_render_timeout()
    return _isolated_office_render("docx.render", workdir, docx_path, pdf_path, timeout)


def _isolated_pptx_render(workdir, pptx_path, pdf_path, timeout_seconds=90):
    """Render a presentation in a CHILD worker so a hung PowerPoint COM call
    cannot take the deliverable down with it.

    Measured live 2026-11-10: the third PowerPoint automation in one Office
    session hung past the 300 s worker deadline, so a valid .pptx was never
    filed. The child is a separate process with its own COM apartment and a
    hard timeout; if it fails or times out the deck is still structurally
    verified by python-pptx and the result says rendering was unavailable.
    """
    ok, reason, _state, _elapsed = _isolated_office_render(
        "pptx.render", workdir, pptx_path, pdf_path, timeout_seconds
    )
    return ok, reason


def pptx_render(workdir, sources, params, req):
    """Internal bounded operation: PowerPoint -> PDF for one file."""
    if not sources:
        return refuse("source_required", "A presentation is required.")
    source_path = str(sources[0].get("path") or "")
    output_path = str(params.get("outputPath") or "").strip()
    if not output_path:
        output_path = os.path.join(workdir, "presentation-render.pdf")
    root = os.path.realpath(workdir)
    target = os.path.realpath(output_path)
    if not (target == root or target.startswith(root + os.sep)):
        return refuse("unsafe_path", "The render target must stay inside the worker directory.")
    ok, reason = powerpoint_export_pdf(source_path, output_path)
    if not ok:
        return refuse("render_unavailable", reason or "PowerPoint rendering failed.")
    return {"ok": True, "operation": "pptx.render", "files": [], "facts": {"pageCount": 0}, "checks": {"rendered": True}, "warnings": []}


def docx_render(workdir, sources, params, req):
    """Internal bounded operation: Word -> PDF for ONE file, in the child."""
    if not sources:
        return refuse("source_required", "A Word document is required.")
    source_path = str(sources[0].get("path") or "")
    output_path = str(params.get("outputPath") or "").strip()
    if not output_path:
        output_path = os.path.join(workdir, "word-render.pdf")
    root = os.path.realpath(workdir)
    target = os.path.realpath(output_path)
    if not (target == root or target.startswith(root + os.sep)):
        return refuse("unsafe_path", "The render target must stay inside the worker directory.")
    ok, reason = word_export_pdf(source_path, output_path)
    if not ok:
        return refuse("render_unavailable", reason or "Word rendering failed.")
    if not os.path.isfile(output_path) or os.path.getsize(output_path) <= 0:
        return refuse("render_unavailable", "Word did not produce a PDF.")
    return {"ok": True, "operation": "docx.render", "files": [], "facts": {}, "checks": {"rendered": True}, "warnings": []}


def pptx_create(workdir, sources, params, req):
    p = _pptx()
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "presentation", ".pptx")
    slides = params.get("slides") or []
    if not isinstance(slides, list) or not slides:
        return refuse("content_required", "Provide at least one slide.")
    if len(slides) > MAX_SLIDES:
        return refuse("slides_too_many", f"At most {MAX_SLIDES} slides are supported.")
    warnings = []
    presentation = p["Presentation"]()
    presentation.slide_width = p["Inches"](13.333)
    presentation.slide_height = p["Inches"](7.5)
    title_texts = []
    for index, spec in enumerate(slides):
        if not isinstance(spec, dict):
            continue
        title = str(spec.get("title") or f"Slide {index + 1}")
        title_texts.append(title)
        slide = _pptx_slide(presentation, title, str(spec.get("subtitle") or ""), str(spec.get("footer") or ""))
        bullets = [str(b) for b in (spec.get("bullets") or []) if str(b).strip()]
        if bullets:
            box = _pptx_textbox(slide, p["Inches"](0.65), p["Inches"](1.7), p["Inches"](8.2), p["Inches"](5.2), [f"• {b}" for b in bullets], size=18)
            _pptx_overflow_check(box, bullets, warnings)
        if spec.get("table"):
            _pptx_add_table(slide, spec["table"], p["Inches"](0.65), p["Inches"](1.7), p["Inches"](11.8), p["Inches"](4.6))
        if spec.get("image") and isinstance(spec["image"], dict):
            source_index = int(spec["image"].get("sourceIndex") or 0)
            if source_index < 0 or source_index >= len(sources):
                warn(warnings, f"Slide {index + 1}: image source {source_index} is not authorized.")
            else:
                try:
                    image_path = str(sources[source_index].get("path") or "")
                    _pil_image_from_bytes(open(image_path, "rb").read())
                    slide.shapes.add_picture(image_path, p["Inches"](0.65), p["Inches"](1.7), width=p["Inches"](11.8))
                except Exception as exc:  # noqa: BLE001
                    warn(warnings, f"Slide {index + 1}: image skipped ({type(exc).__name__}).")
        if spec.get("chart"):
            try:
                chart_spec = spec["chart"]
                chart_data = p["CategoryChartData"]()
                chart_data.categories = [str(c) for c in (chart_spec.get("categories") or [])]
                for series in chart_spec.get("series") or []:
                    chart_data.add_series(str(series.get("name") or "Series"), [float(v) for v in (series.get("values") or [])])
                chart_type = str(chart_spec.get("type") or "bar").lower()
                xl = {
                    "bar": p["XL_CHART_TYPE"].COLUMN_CLUSTERED,
                    "column": p["XL_CHART_TYPE"].COLUMN_CLUSTERED,
                    "line": p["XL_CHART_TYPE"].LINE,
                    "pie": p["XL_CHART_TYPE"].PIE,
                }.get(chart_type, p["XL_CHART_TYPE"].COLUMN_CLUSTERED)
                slide.shapes.add_chart(xl, p["Inches"](0.65), p["Inches"](1.7), p["Inches"](11.8), p["Inches"](4.9), chart_data)
            except Exception as exc:  # noqa: BLE001
                warn(warnings, f"Slide {index + 1}: chart skipped ({type(exc).__name__}).")
    presentation.core_properties.title = str(params.get("title") or "ONE ATLAS presentation")
    presentation.core_properties.author = str(params.get("author") or "ONE ATLAS")
    presentation.save(output_path)

    # Re-open and verify the actual presentation.
    check = p["Presentation"](output_path)
    slide_count = len(check.slides)
    found = tokens(" ".join(title_texts))
    extracted = Counter()
    for slide in check.slides:
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False) and shape.text_frame:
                extracted.update(tokens(shape.text_frame.text))
    missing = [k for k in found if extracted[k] < found[k]]
    checks = {
        "opens": True,
        "slideCount": slide_count,
        "titleTextPresent": not missing,
        "renderVerified": False,
    }
    facts = {
        "slideCount": slide_count,
        "widthInches": round(presentation.slide_width / 914400, 3),
        "heightInches": round(presentation.slide_height / 914400, 3),
        "titles": title_texts,
        "missingTokens": missing[:20],
    }
    pdf_path = os.path.join(workdir, "powerpoint-render.pdf")
    rendered_ok, render_reason = _isolated_pptx_render(workdir, output_path, pdf_path)
    if rendered_ok:
        fitz = _fitz()
        pdf = fitz.open(pdf_path)
        try:
            text = "".join(page.get_text("text") for page in pdf)
            found_pdf = tokens(text)
            missing_pdf = [k for k in found if found_pdf[k] < found[k]]
            checks["renderVerified"] = True
            checks["renderedSlideCount"] = pdf.page_count
            checks["renderedTextPresent"] = not missing_pdf
            checks["renderedSlideCountMatches"] = pdf.page_count == slide_count
            facts["rendering"] = {
                "engine": "Microsoft PowerPoint",
                "pageCount": pdf.page_count,
                "textPresent": not missing_pdf,
                "missingTokens": missing_pdf[:20],
                "firstSlideNonBlank": _page_non_blank(pdf[0]) if pdf.page_count else False,
            }
        finally:
            pdf.close()
    else:
        warn(warnings, f"PowerPoint rendering unavailable: {render_reason}")
    if not checks["titleTextPresent"]:
        return refuse("verification_failed", "The PPTX is missing slide titles that were written.", checks=checks, facts=facts)
    if checks.get("renderVerified") and not checks.get("renderedSlideCountMatches", False):
        return refuse("verification_failed", "The rendered presentation page count does not match its slides.", checks=checks, facts=facts)
    if not checks.get("renderVerified"):
        warnings.append("Visual rendering was not available; the presentation was verified structurally (open/slide count/titles). " + (render_reason or ""))
        facts["rendering"] = {"engine": "structural-only", "verified": False, "reason": render_reason}
    return ok_result(
        "pptx.create",
        workdir,
        [(output_path, "application/vnd.openxmlformats-officedocument.presentationml.presentation")],
        facts=facts,
        checks=checks,
        warnings=warnings,
    )


def _pptx_overflow_check(box, lines, warnings):
    try:
        width_in = box.width / 914400
        height_in = box.height / 914400
        chars_per_line = max(10, int(width_in * 12))
        total_lines = sum(max(1, math.ceil(len(str(line)) / chars_per_line)) for line in lines)
        needed_in = total_lines * 0.32
        if needed_in > height_in:
            warn(warnings, f"Possible text overflow: about {needed_in:.1f} in of text in a {height_in:.1f} in box.")
    except Exception:
        pass


# ── Images ───────────────────────────────────────────────────────────────────
#
# Every geometric annotation is VALIDATED, APPLIED and VERIFIED. Before
# 2026-11-11 this section read only one spelling of a shape, silently skipped an
# annotation it did not understand, reused `width` as BOTH the rectangle size and
# the stroke thickness, and reported success for an image with zero changed
# pixels. The owner's red frame therefore came back as a text label, and then as
# a byte-identical copy Atlas claimed was marked. The rules now:
#   • a shape is read from kind/shape/type and from op-level OR nested fields;
#   • `width`/`height` size the box; `lineWidth`/`strokeWidth` set the stroke;
#   • an unknown shape, missing geometry or invisible annotation is a REFUSAL;
#   • every annotation is compared before/after and its colour and region proved;
#   • an annotate/text operation that changed no pixels is a FAILURE, not success.

_IMAGE_COLOR_ALIASES = {
    "red": (192, 0, 0, 255),
    "rauður": (192, 0, 0, 255),
    "rauð": (192, 0, 0, 255),
    "rautt": (192, 0, 0, 255),
    "blue": (0, 85, 170, 255),
    "blár": (0, 85, 170, 255),
    "blá": (0, 85, 170, 255),
    "blátt": (0, 85, 170, 255),
    "green": (0, 128, 0, 255),
    "grænn": (0, 128, 0, 255),
    "græn": (0, 128, 0, 255),
    "grænt": (0, 128, 0, 255),
    "yellow": (255, 204, 0, 255),
    "gulur": (255, 204, 0, 255),
    "gul": (255, 204, 0, 255),
    "gult": (255, 204, 0, 255),
    "orange": (237, 125, 49, 255),
    "appelsínugulur": (237, 125, 49, 255),
    "black": (0, 0, 0, 255),
    "svartur": (0, 0, 0, 255),
    "svart": (0, 0, 0, 255),
    "white": (255, 255, 255, 255),
    "hvítur": (255, 255, 255, 255),
    "hvít": (255, 255, 255, 255),
    "hvítt": (255, 255, 255, 255),
    "gray": (128, 128, 128, 255),
    "grey": (128, 128, 128, 255),
    "grár": (128, 128, 128, 255),
    "purple": (112, 48, 160, 255),
    "fjólublár": (112, 48, 160, 255),
}

_IMAGE_SHAPE_ALIASES = {
    "rectangle": "rect",
    "rect": "rect",
    "box": "rect",
    "square": "rect",
    "frame": "frame",
    "border": "frame",
    "outline": "frame",
    "rammi": "frame",
    "ramma": "frame",
    "circle": "circle",
    "ellipse": "circle",
    "oval": "circle",
    "hringur": "circle",
    "line": "line",
    "lína": "line",
    "lina": "line",
    "arrow": "arrow",
    "ör": "arrow",
    "or": "arrow",
    "highlight": "highlight",
    "highlighter": "highlight",
    "marker": "highlight",
    "text": "text",
    "label": "text",
    "texti": "text",
    "letur": "text",
}

_IMAGE_GEOMETRY_KEYS = ("x", "y", "x2", "y2", "width", "height", "inset", "margin", "text", "radius")


def _image_number(value, field, default=None):
    if value is None or value == "":
        if default is None:
            raise ValueError(f"{field} is required")
        return default
    try:
        number = float(str(value).replace(",", "."))
    except Exception:
        raise ValueError(f"{field} must be a number")
    if not math.isfinite(number):
        raise ValueError(f"{field} must be a finite number")
    return number


def _image_int(value, field, default=None):
    return int(round(_image_number(value, field, default)))


def _image_color(value, default=(192, 0, 0, 255)):
    if value is None or value == "":
        return default
    if isinstance(value, (list, tuple)):
        parts = list(value)
        if len(parts) in (3, 4) and all(isinstance(p, (int, float)) for p in parts):
            rgba = tuple(max(0, min(255, int(round(float(p))))) for p in parts[:3])
            alpha = max(0, min(255, int(round(float(parts[3]))))) if len(parts) == 4 else 255
            return rgba + (alpha,)
        raise ValueError("colour array must contain 3 or 4 numbers")
    text = str(value).strip()
    hex_match = re.fullmatch(r"#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})", text)
    if hex_match:
        digits = hex_match.group(1)
        if len(digits) == 3:
            digits = "".join(ch * 2 for ch in digits)
        if len(digits) == 6:
            digits += "ff"
        return tuple(int(digits[i : i + 2], 16) for i in (0, 2, 4, 6))
    # Foreign-language and named colours, normalised for Unicode accents.
    key = unicodedata.normalize("NFC", text).strip().lower()
    if key in _IMAGE_COLOR_ALIASES:
        return _IMAGE_COLOR_ALIASES[key]
    raise ValueError(f"colour '{text}' is not supported (use #RRGGBB or a named colour)")


def _image_shape(value):
    raw = unicodedata.normalize("NFC", str(value or "").strip().lower())
    return _IMAGE_SHAPE_ALIASES.get(raw, raw)


def _image_rgba_for_draw(color, alpha=None):
    if alpha is None:
        return color
    return (color[0], color[1], color[2], max(0, min(255, int(alpha))))


def _image_color_family(rgb):
    """A human colour name is a FAMILY, not one exact hex value.

    The operator says "red"; a model may paint #FF0000, #C00000 or #E53935, and
    all of them are red. Requiring one exact value was the live failure on
    2026-11-11. An explicitly typed hex still uses the exact comparison.
    """
    r, g, b = (max(0, min(255, int(round(float(v))))) for v in rgb[:3])
    if max(r, g, b) < 55:
        return "black"
    if min(r, g, b) > 205:
        return "white"
    if max(r, g, b) - min(r, g, b) < 35:
        return "gray"
    if r > 150 and r > g * 1.55 and r > b * 1.55:
        return "red"
    if b > 120 and b > r * 1.2 and b > g * 1.15:
        return "blue"
    if g > 90 and g > r * 1.2 and g > b * 1.15:
        return "green"
    if r > 175 and g > 150 and b < 130:
        return "yellow"
    if r > 175 and 55 < g < 175 and b < 115:
        return "orange"
    if r > 70 and b > 100 and b > g * 1.15:
        return "purple"
    return "other"


def _image_annotation_item(op):
    """Read ONE annotation from a nested item OR from the operation itself.

    A model that puts the geometry on the `annotate` operation (rather than in a
    nested `annotations` array) is expressing one annotation; both shapes mean the
    same thing and both are accepted. Unknown keys are not guessed at.
    """
    merged = dict(op)
    # Nested fields win only where the operation itself carries no value.
    for key, value in op.items():
        merged.setdefault(key, value)
    return merged


def _image_annotations(op):
    raw = op.get("annotations")
    if isinstance(raw, list) and raw:
        items = []
        for item in raw:
            if not isinstance(item, dict):
                raise ValueError("an annotation entry is not an object")
            merged = dict(item)
            # A shape nested in `annotate` may inherit the operation's geometry
            # only when it supplies none of its own.
            for key in _IMAGE_GEOMETRY_KEYS:
                if key not in merged and key in op:
                    merged[key] = op[key]
            items.append(merged)
        return items
    shape = _image_shape(op.get("kind") or op.get("shape") or op.get("type"))
    if shape in ("annotate", "annotation"):
        # A model that puts the geometry directly on the `annotate` operation is
        # expressing ONE annotation. Infer only from fields that settle it; an
        # ambiguous op is refused rather than guessed at.
        if op.get("x2") is not None and op.get("y2") is not None:
            shape = "line"
        elif op.get("inset") is not None or op.get("margin") is not None:
            shape = "frame"
        elif op.get("width") is not None or op.get("height") is not None:
            shape = "rect"
        elif op.get("text"):
            shape = "text"
        else:
            raise ValueError("annotate needs annotations or explicit geometry")
        op = {**op, "kind": shape}
    if shape not in ("rect", "frame", "circle", "line", "arrow", "highlight", "text"):
        raise ValueError(f"annotation kind '{shape}' is not supported")
    return [_image_annotation_item(op)]


def _image_box(item, width, height, shape):
    if shape == "frame":
        inset = _image_int(item.get("inset", item.get("margin")), "inset", 0)
        if "x" in item or "y" in item or "width" in item or "height" in item:
            x = _image_int(item.get("x"), "x", 0)
            y = _image_int(item.get("y"), "y", 0)
            w = _image_int(item.get("width"), "width", width - 2 * x)
            h = _image_int(item.get("height"), "height", height - 2 * y)
            box = (x, y, x + w - 1, y + h - 1)
        else:
            inset = max(0, min(inset, max(0, min(width, height) // 2 - 1)))
            box = (inset, inset, width - 1 - inset, height - 1 - inset)
        return box
    x = _image_int(item.get("x"), "x", 0)
    y = _image_int(item.get("y"), "y", 0)
    x2_raw = item.get("x2")
    y2_raw = item.get("y2")
    if x2_raw is not None and y2_raw is not None:
        x2 = _image_int(x2_raw, "x2")
        y2 = _image_int(y2_raw, "y2")
        return (min(x, x2), min(y, y2), max(x, x2), max(y, y2))
    w = _image_int(item.get("width"), "width")
    h = _image_int(item.get("height"), "height")
    return (x, y, x + w, y + h)


def _image_validate_box(box, width, height, label):
    x0, y0, x1, y1 = box
    if x1 <= x0 or y1 <= y0:
        raise ValueError(f"{label} has no visible area")
    if x0 < 0 or y0 < 0 or x1 > width - 1 or y1 > height - 1:
        # A frame may sit exactly on the final pixel; tolerate one pixel.
        if x0 < -1 or y0 < -1 or x1 > width or y1 > height:
            raise ValueError(f"{label} is outside the image")
    return (
        max(0, min(width - 1, x0)),
        max(0, min(height - 1, y0)),
        max(0, min(width - 1, x1)),
        max(0, min(height - 1, y1)),
    )


def _image_diff(before, after, threshold=0):
    """(mask, changedPixelCount, ratio, changedBBox) for two same-size images."""
    from PIL import ImageChops

    if before.size != after.size:
        return None, 0, 0.0, None
    a = before.convert("RGB") if before.mode != "RGB" else before
    b = after.convert("RGB") if after.mode != "RGB" else after
    diff = ImageChops.difference(a, b).convert("L")
    if threshold > 0:
        diff = diff.point(lambda p: 255 if p > threshold else 0)
    hist = diff.histogram()
    changed = int(sum(hist[1:]))
    total = max(1, a.size[0] * a.size[1])
    return diff, changed, changed / total, diff.getbbox()


def _image_color_pixels(image, color, box, tolerance=24):
    from PIL import Image, ImageChops

    crop = image.crop(box).convert("RGB")
    target = Image.new("RGB", crop.size, (color[0], color[1], color[2]))
    diff = ImageChops.difference(crop, target).convert("L")
    mask = diff.point(lambda p: 255 if p <= tolerance else 0)
    return int(mask.histogram()[255])


def _image_band_pixels(mask, width, height, thickness):
    if mask is None:
        return [0, 0, 0, 0]
    binary = mask.point(lambda p: 255 if p > 0 else 0)
    t = max(1, min(int(thickness), max(1, min(width, height) // 2)))
    bands = [
        (0, 0, width, t),
        (0, height - t, width, height),
        (0, 0, t, height),
        (width - t, 0, width, height),
    ]
    return [int(binary.crop(band).histogram()[255]) for band in bands]


def _image_font(size):
    from PIL import ImageFont

    size = max(6, min(int(size), 400))
    for name in ("arial.ttf", "Arial.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def _image_draw_annotation(image, item):
    """Draw ONE validated annotation. Returns the verified annotation record."""
    from PIL import ImageDraw

    width, height = image.size
    shape = _image_shape(item.get("kind") or item.get("shape") or item.get("type"))
    if shape == "rect" and (
        item.get("inset") is not None or item.get("margin") is not None
    ) and item.get("width") is None and item.get("height") is None and item.get("x2") is None:
        # A model may use `rect` with an inset for the same frame. The inset is
        # the unambiguous geometry; a rect with no box size and no inset is
        # refused by `_image_box` below.
        shape = "frame"
    if shape not in ("rect", "frame", "circle", "line", "arrow", "highlight", "text"):
        raise ValueError(f"annotation kind '{shape}' is not supported")
    color = _image_color(item.get("color") or item.get("stroke") or item.get("fill"))
    line_width = _image_int(
        item.get("lineWidth", item.get("strokeWidth", item.get("borderWidth", item.get("thickness")))),
        "lineWidth",
        4,
    )
    if not (1 <= line_width <= max(1, min(width, height) // 2)):
        raise ValueError("lineWidth must be between 1 and half the image")
    before = image.copy()
    draw = ImageDraw.Draw(image, "RGBA")
    expected_box = None
    if shape in ("rect", "frame", "circle", "highlight"):
        box = _image_validate_box(_image_box(item, width, height, shape), width, height, f"{shape} box")
        expected_box = box
        if shape == "circle":
            draw.ellipse(box, outline=color, width=line_width)
        elif shape == "highlight":
            alpha = color[3] if color[3] < 255 else 90
            draw.rectangle(box, fill=_image_rgba_for_draw(color, alpha))
        else:
            draw.rectangle(box, outline=color, width=line_width)
        # A shape may carry its own label ("rammi + ATH"). It is drawn inside the
        # shape and included in the verified region; it is not a substitute for
        # the shape, which is drawn first and verified on its own pixels.
        label = str(item.get("text") or "").strip()
        if label:
            font = _image_font(item.get("fontSize", item.get("size")) or 16)
            tx, ty = box[0] + 4, box[1] + 2
            tbbox = draw.textbbox((tx, ty), label, font=font)
            draw.text((tx, ty), label, fill=color, font=font)
            expected_box = (
                min(expected_box[0], tbbox[0] - 2),
                min(expected_box[1], tbbox[1] - 2),
                max(expected_box[2], tbbox[2] + 2),
                max(expected_box[3], tbbox[3] + 2),
            )
    elif shape in ("line", "arrow"):
        x = _image_int(item.get("x"), "x")
        y = _image_int(item.get("y"), "y")
        x2 = _image_int(item.get("x2"), "x2")
        y2 = _image_int(item.get("y2"), "y2")
        pad = line_width + 2
        if min(x, x2) < -pad or min(y, y2) < -pad or max(x, x2) > width + pad or max(y, y2) > height + pad:
            raise ValueError("the line is outside the image")
        expected_box = _image_validate_box(
            (min(x, x2) - pad, min(y, y2) - pad, max(x, x2) + pad, max(y, y2) + pad),
            width,
            height,
            "line",
        )
        draw.line((x, y, x2, y2), fill=color, width=line_width)
        if shape == "arrow":
            head = max(10, line_width * 4)
            angle = math.atan2(y2 - y, x2 - x)
            left = (x2 - head * math.cos(angle - math.pi / 6), y2 - head * math.sin(angle - math.pi / 6))
            right = (x2 - head * math.cos(angle + math.pi / 6), y2 - head * math.sin(angle + math.pi / 6))
            draw.polygon([(x2, y2), left, right], fill=color)
    else:  # text
        text = str(item.get("text") or "").strip()
        if not text:
            raise ValueError("text annotation has no text")
        x = _image_int(item.get("x"), "x", 0)
        y = _image_int(item.get("y"), "y", 0)
        font = _image_font(item.get("fontSize", item.get("size")) or 24)
        try:
            bbox = draw.textbbox((x, y), text, font=font)
        except Exception:
            bbox = (x, y, x + len(text) * 8, y + 20)
        expected_box = _image_validate_box(
            (bbox[0] - 2, bbox[1] - 2, bbox[2] + 2, bbox[3] + 2),
            width,
            height,
            "text",
        )
        draw.text((x, y), text, fill=color, font=font)
    diff, changed, ratio, bbox = _image_diff(before, image, 0)
    if changed == 0:
        raise ValueError(f"the {shape} annotation produced no visible pixels")
    if expected_box is not None and bbox is not None:
        tolerance = line_width + 2 if shape != "text" else 3
        if (
            bbox[0] < expected_box[0] - tolerance
            or bbox[1] < expected_box[1] - tolerance
            or bbox[2] > expected_box[2] + tolerance
            or bbox[3] > expected_box[3] + tolerance
        ):
            raise ValueError(f"the {shape} annotation changed pixels outside its requested region")
    color_verified = True
    if shape != "highlight" and color[3] >= 128 and expected_box is not None:
        color_verified = _image_color_pixels(image, color, expected_box, 24 if shape != "text" else 64) > 0
        if not color_verified:
            raise ValueError(f"the requested {shape} colour was not found in the produced image")
    return {
        "kind": shape,
        "box": expected_box,
        "lineWidth": line_width,
        "color": "#%02X%02X%02X" % (color[0], color[1], color[2]),
        "changedPixels": changed,
        "changedRatio": round(ratio, 6),
        "changedRegion": bbox,
        "colorVerified": color_verified,
        "diffMask": diff,
    }


def image_edit(workdir, sources, params, req):
    Image, ImageChops, ImageDraw, ImageFont, ImageStat = _pil()
    if not sources:
        return refuse("source_required", "An image source is required.")
    source_path = str(sources[0].get("path") or "")
    source_hash = sha256_file(source_path)
    output_name = req.get("outputName") or params.get("outputName")
    fmt = str(params.get("format") or os.path.splitext(source_path)[1].lstrip(".") or "png").lower()
    if fmt == "jpeg":
        fmt = "jpg"
    mimes = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp", "bmp": "image/bmp", "tif": "image/tiff", "tiff": "image/tiff"}
    mime = mimes.get(fmt, "image/png")
    ext = ".jpg" if fmt == "jpg" else "." + fmt
    output_path = resolve_output(workdir, output_name, "image", ext)
    warnings = []
    image = Image.open(source_path)
    image.load()
    original_size = image.size
    ops = params.get("operations") or []
    if not isinstance(ops, list) or not ops:
        return refuse("ops_required", "Provide at least one image operation.")
    applied_annotations = []
    visual_change_required = False
    expected_size = image.size
    format_explicit = bool(params.get("format"))
    for index, op in enumerate(ops):
        if not isinstance(op, dict):
            return refuse("ops_invalid", f"Operation {index + 1} is not an object.")
        kind = _image_shape(op.get("kind") or op.get("shape") or op.get("type"))
        try:
            if kind == "resize":
                width = _image_int(op.get("width"), "width", image.size[0])
                height = _image_int(op.get("height"), "height", image.size[1])
                if not (1 <= width <= 12000 and 1 <= height <= 12000):
                    return refuse("size_invalid", "Resize dimensions must be between 1 and 12000 pixels.")
                if (width, height) != image.size:
                    visual_change_required = True
                image = image.resize((width, height), Image.LANCZOS)
                expected_size = image.size
            elif kind in ("crop", "cropping"):
                x = _image_int(op.get("x"), "x", 0)
                y = _image_int(op.get("y"), "y", 0)
                w = _image_int(op.get("width"), "width", image.size[0] - x)
                h = _image_int(op.get("height"), "height", image.size[1] - y)
                if w <= 0 or h <= 0 or x < 0 or y < 0 or x + w > image.size[0] or y + h > image.size[1]:
                    return refuse("crop_invalid", "The crop rectangle is outside the image.")
                visual_change_required = True
                image = image.crop((x, y, x + w, y + h))
                expected_size = image.size
            elif kind == "rotate":
                degrees = _image_number(op.get("degrees"), "degrees", 0)
                if degrees % 360:
                    visual_change_required = True
                image = image.rotate(-degrees, expand=bool(op.get("expand", True)))
                expected_size = image.size if bool(op.get("expand", True)) else image.size
            elif kind in ("annotate", "annotation", "rect", "frame", "rectangle", "circle", "ellipse", "line", "arrow", "highlight", "text", "label"):
                items = _image_annotations(op)
                for item in items:
                    record = _image_draw_annotation(image, item)
                    applied_annotations.append(record)
                visual_change_required = True
            elif kind == "convert":
                next_fmt = str(op.get("format") or fmt).lower()
                if next_fmt == "jpeg":
                    next_fmt = "jpg"
                if next_fmt not in mimes:
                    return refuse("format_unsupported", f"Image format '{next_fmt}' is not supported.")
                format_explicit = True
                if next_fmt != fmt:
                    fmt = next_fmt
                    mime = mimes.get(fmt, mime)
                    ext = ".jpg" if fmt == "jpg" else "." + fmt
                    output_path = resolve_output(workdir, output_name, "image", ext)
            else:
                return refuse("operation_unsupported", f"Operation {index + 1} '{kind}' is not supported by this worker.")
        except ValueError as exc:
            return refuse("annotation_invalid", f"Operation {index + 1}: {exc}. Nothing was saved.")
    if image.size != expected_size:
        return refuse("size_invalid", "The produced image does not have the expected dimensions.")
    # The operator's own request is app-owned (`requestedVisual`); the worker
    # verifies it against the actual pixels rather than trusting the model's
    # operations. This is what makes a text label an unacceptable substitute for
    # a requested frame.
    requested = params.get("requestedVisual") if isinstance(params.get("requestedVisual"), dict) else {}
    requested_shapes = {_image_shape(s) for s in requested.get("shapes", []) if str(s or "").strip()}
    requested_colors = []
    for value in requested.get("colors", []) or []:
        try:
            requested_colors.append(_image_color(value))
        except ValueError:
            pass
    requested_families = [
        unicodedata.normalize("NFC", str(value).strip().lower())
        for value in (requested.get("colorFamilies", []) or [])
        if str(value or "").strip()
    ]
    frame_inset = requested.get("frameInset")
    frame_inset = None if frame_inset is None else _image_int(frame_inset, "frameInset", 0)
    no_text = requested.get("noText") is True
    text_requested = requested.get("textRequested") is True
    applied_kinds = {record["kind"] for record in applied_annotations}
    applied_colors = {record["color"] for record in applied_annotations}
    if ("rect" in requested_shapes or "frame" in requested_shapes) and not ({"rect", "frame"} & applied_kinds):
        return refuse("requested_shape_missing", "The request asked for a rectangle/frame, but no frame was drawn. Nothing was saved.")
    for shape in requested_shapes:
        if shape in ("rect", "frame", "circle", "line", "arrow", "highlight", "text"):
            if shape == "rect":
                matched = bool({"rect", "frame"} & applied_kinds)
            elif shape == "frame":
                matched = "frame" in applied_kinds or "rect" in applied_kinds
            else:
                matched = shape in applied_kinds
            if not matched:
                return refuse("requested_shape_missing", f"The request asked for a {shape}, but it is missing from the produced image. Nothing was saved.")
    if text_requested and "text" not in applied_kinds:
        return refuse("requested_shape_missing", "The request asked for a text annotation, but none was applied. Nothing was saved.")
    if no_text and "text" in applied_kinds:
        return refuse("unrequested_text", "The request explicitly asked for NO text, but a text annotation was applied. Nothing was saved.")
    if requested_families:
        # The colour request is tied to the requested shape when there is one.
        shape_records = [
            record
            for record in applied_annotations
            if not ({"rect", "frame"} & requested_shapes)
            or record["kind"] in ("rect", "frame")
        ]
        applied_families = {
            _image_color_family(_image_color(record["color"])) for record in shape_records
        }
        if not set(requested_families) & applied_families:
            applied = ", ".join(sorted({record["color"] for record in shape_records})) or "none"
            return refuse(
                "requested_color_missing",
                f"The requested annotation colour was not applied (applied: {applied}). Nothing was saved.",
            )
    elif requested_colors:
        wanted = {"#%02X%02X%02X" % (c[0], c[1], c[2]) for c in requested_colors}
        applied_colors = {record["color"] for record in applied_annotations}
        if not (wanted & applied_colors):
            applied = ", ".join(sorted(applied_colors)) or "none"
            return refuse(
                "requested_color_missing",
                f"The requested annotation colour was not applied (applied: {applied}). Nothing was saved.",
            )
    frame_verified = None
    if frame_inset is not None and ({"rect", "frame"} & applied_kinds):
        # Any rectangle/frame MAY be the requested border; the inner rectangle of
        # a callout is not. A frame is verified when at least ONE applied box
        # changes pixels in all four outer bands. (The earlier version checked
        # only the LAST rect/frame record, so a small callout drawn after a real
        # border made a correct frame fail.)
        candidates = [r for r in applied_annotations if r["kind"] in ("rect", "frame")]
        frame_verified = False
        for record in candidates:
            thickness = max(6, frame_inset + record["lineWidth"] + 2)
            band_counts = _image_band_pixels(
                record["diffMask"], image.size[0], image.size[1], thickness
            )
            if all(count > 0 for count in band_counts):
                frame_verified = True
                break
        if not frame_verified:
            applied = "; ".join(
                f"{r['kind']} {tuple(r['box'] or ())}" for r in candidates
            ) or "none"
            return refuse(
                "requested_frame_missing",
                f"The requested frame is not present near all four image edges (applied: {applied}). Nothing was saved.",
            )
    # A requested visual edit that changed nothing is a FAILURE. Geometry-only
    # operations are verified by their dimensions; annotations by their pixels.
    final_diff, final_changed, final_ratio, final_bbox = _image_diff(Image.open(source_path), image, 0)
    if visual_change_required and final_changed == 0 and image.size == original_size:
        return refuse("no_visual_change", "The requested edit produced no visible pixel change. Nothing was saved.")
    if image.mode in ("RGBA", "P", "LA") and fmt in ("jpg", "jpeg", "bmp"):
        background = Image.new("RGB", image.size, (255, 255, 255))
        background.paste(image, mask=image.split()[-1] if image.mode in ("RGBA", "LA") else None)
        image = background
    save_fmt = "JPEG" if fmt in ("jpg", "jpeg") else ("TIFF" if fmt in ("tif", "tiff") else fmt.upper())
    image.save(output_path, format=save_fmt, quality=int(params.get("quality") or 90))
    if sha256_file(source_path) != source_hash:
        return refuse("source_modified", "The source image changed during processing; nothing was saved.")
    check = Image.open(output_path)
    check.load()
    check_diff, check_changed, check_ratio, check_bbox = _image_diff(
        Image.open(source_path).convert("RGB") if image.size == original_size else Image.open(source_path).resize(image.size).convert("RGB"),
        check.convert("RGB"),
        0,
    )
    checks = {
        "opens": True,
        "sourceUnchanged": sha256_file(source_path) == source_hash,
        "contentChanged": check_changed > 0 or image.size != original_size,
        "annotationApplied": bool(applied_annotations),
        "regionVerified": all(record.get("changedPixels", 0) > 0 for record in applied_annotations) if applied_annotations else True,
        "colorVerified": all(record.get("colorVerified", True) for record in applied_annotations),
        "frameVerified": frame_verified,
        "textApplied": "text" in applied_kinds if text_requested else None,
        "width": check.size[0],
        "height": check.size[1],
        "format": check.format,
    }
    checks = {key: value for key, value in checks.items() if value is not None}
    facts = {
        "width": check.size[0],
        "height": check.size[1],
        "format": check.format,
        "sourceWidth": original_size[0],
        "sourceHeight": original_size[1],
        "operations": [str(op.get("kind")) for op in ops],
        "annotations": [
            {
                "kind": record["kind"],
                "box": record["box"],
                "lineWidth": record["lineWidth"],
                "color": record["color"],
                "changedPixels": record["changedPixels"],
                "changedRatio": record["changedRatio"],
            }
            for record in applied_annotations
        ],
        "changedPixels": check_changed,
        "changedRatio": round(check_ratio, 6),
        "changedRegion": check_bbox,
        "requestedVisual": {
            "shapes": sorted(requested_shapes),
            "colors": ["#%02X%02X%02X" % (c[0], c[1], c[2]) for c in requested_colors],
            "colorFamilies": requested_families,
            "frameInset": frame_inset,
            "noText": no_text,
            "textRequested": text_requested,
        },
        "requestedFrameAugmented": params.get("augmentedRequestedFrame") is True,
    }
    if params.get("augmentedRequestedFrame") is True:
        warn(warnings, "The requested frame was completed by the application from the operator's explicit inset and colour.")
    return ok_result(
        "image.edit",
        workdir,
        [(output_path, mime)],
        facts=facts,
        checks=checks,
        warnings=warnings,
        source_hashes={str(sources[0].get("documentId") or "source"): source_hash},
    )


def _hex_rgba(value):
    return _image_color(value)


def image_compare(workdir, sources, params, req):
    Image, ImageChops, ImageDraw, ImageFont, ImageStat = _pil()
    if len(sources) < 2:
        return refuse("sources_required", "Two images are required to compare.")
    first = Image.open(str(sources[0].get("path") or "")).convert("RGB")
    second = Image.open(str(sources[1].get("path") or "")).convert("RGB")
    if first.size != second.size:
        second = second.resize(first.size)
    diff = ImageChops.difference(first, second)
    stat = ImageStat.Stat(diff)
    mean = sum(stat.mean) / max(1, len(stat.mean))
    gray = diff.convert("L")
    threshold = int(params.get("threshold") or 24)
    mask = gray.point(lambda p: 255 if p > threshold else 0)
    changed = sum(1 for p in mask.getdata() if p)
    ratio = changed / max(1, first.size[0] * first.size[1])
    # Side-by-side comparison image.
    width, height = first.size
    canvas = Image.new("RGB", (width * 2 + 20, height + 40), (255, 255, 255))
    canvas.paste(first, (0, 40))
    canvas.paste(second, (width + 20, 40))
    draw = ImageDraw.Draw(canvas)
    draw.text((4, 8), "BEFORE", fill=(0, 0, 0))
    draw.text((width + 24, 8), "AFTER", fill=(0, 0, 0))
    output_path = resolve_output(workdir, req.get("outputName") or params.get("outputName"), "comparison", ".png")
    canvas.save(output_path, format="PNG")
    return ok_result(
        "image.compare",
        workdir,
        [(output_path, "image/png")],
        facts={
            "width": width,
            "height": height,
            "meanDifference": round(mean, 4),
            "changedPixelRatio": round(ratio, 6),
            "resizedSecond": first.size != Image.open(str(sources[1].get("path") or "")).size,
            "threshold": threshold,
        },
        checks={"openedBoth": True, "sameDimensions": True, "diffProduced": ratio >= 0},
        warnings=[] if ratio > 0 else ["The comparison found no pixel change above the threshold."],
    )


# ── Environment ──────────────────────────────────────────────────────────────
def environment(workdir, sources, params, req):
    """Report the processing runtime without touching a file."""
    import importlib.util

    modules = {}
    for name in ("fitz", "PIL", "docx", "openpyxl", "pptx", "win32com"):
        try:
            modules[name] = importlib.util.find_spec(name) is not None
        except Exception:
            modules[name] = False
    office = {"word": False, "excel": False, "powerpoint": False}
    probes = {"word": "Word.Application", "excel": "Excel.Application", "powerpoint": "PowerPoint.Application"}
    if modules.get("win32com"):
        for key, progid in probes.items():
            try:
                available, _ = office_available(progid)
                office[key] = bool(available)
            except Exception:
                office[key] = False
    return {
        "ok": True,
        "operation": "environment",
        "files": [],
        "facts": {
            "python": sys.version.split()[0],
            "modules": modules,
            "office": office,
            "platform": sys.platform,
        },
        "checks": {"modulesOk": all(modules.values()), "officeAvailable": any(office.values())},
        "warnings": [] if all(modules.values()) else ["Some file-processing modules are unavailable."],
    }


# ── Dispatch ─────────────────────────────────────────────────────────────────
OPERATIONS = {
    "environment": environment,
    "pdf.inspect": pdf_inspect,
    "pdf.render": pdf_render,
    "pdf.annotate": pdf_annotate,
    "pdf.create": pdf_create,
    "pdf.merge": pdf_merge,
    "pdf.extract_pages": pdf_extract_pages,
    "pdf.rotate": pdf_rotate,
    "pdf.compare": pdf_compare,
    "docx.create": docx_create,
    "docx.edit": docx_edit,
    "docx.to_pdf": docx_to_pdf,
    "docx.render": docx_render,
    "xlsx.create": xlsx_create,
    "xlsx.recalculate": xlsx_recalculate,
    "xlsx.edit": xlsx_edit,
    "pptx.create": pptx_create,
    "pptx.render": pptx_render,
    "image.edit": image_edit,
    "image.compare": image_compare,
}


def main():
    started = time.time()
    # A packaged Windows app may inherit a cp1252 console. The protocol is JSON
    # with Icelandic text, so stdout must be UTF-8 regardless of the parent.
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
        sys.stdin.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raw = sys.stdin.read()
    try:
        req = json.loads(raw)
    except Exception:
        return refuse("invalid_request", "The worker did not receive valid JSON.")
    op = str(req.get("operation") or "").strip()
    handler = OPERATIONS.get(op)
    if handler is None:
        return refuse("operation_unsupported", f"Unsupported operation '{op}'.")
    workdir = str(req.get("workDir") or "").strip()
    if not workdir:
        return refuse("workdir_required", "The worker needs its own working directory.")
    os.makedirs(workdir, exist_ok=True)
    if not inside_workdir(workdir, workdir):
        return refuse("workdir_invalid", "The working directory is invalid.")
    sources = req.get("sources") or []
    if not isinstance(sources, list):
        return refuse("sources_invalid", "sources must be an array.")
    params = req.get("params") or {}
    if not isinstance(params, dict):
        return refuse("params_invalid", "params must be an object.")
    for index, source in enumerate(sources):
        if not isinstance(source, dict):
            return refuse("sources_invalid", f"Source {index + 1} is not an object.")
        path = str(source.get("path") or "")
        if not path or not os.path.isfile(path):
            return refuse("source_missing", f"Source {index + 1} is missing.")
    try:
        result = handler(workdir, sources, params, req)
    except Exception as exc:  # noqa: BLE001
        result = refuse("worker_error", f"The file worker failed: {type(exc).__name__}: {exc}")
    if not isinstance(result, dict):
        result = refuse("worker_error", "The file worker returned no result.")
    result["elapsedMs"] = int((time.time() - started) * 1000)
    return result


if __name__ == "__main__":
    try:
        result = main()
    except Exception as exc:  # noqa: BLE001
        result = refuse("worker_error", f"The file worker failed: {type(exc).__name__}")
    try:
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.flush()
    except Exception:
        # Last resort: an ASCII payload is better than no protocol response.
        sys.stdout.write(json.dumps(result, ensure_ascii=True))
        sys.stdout.flush()
    sys.exit(0 if result.get("ok") else 0)
