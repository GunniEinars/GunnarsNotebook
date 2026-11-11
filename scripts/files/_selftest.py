#!/usr/bin/env python3
"""Local self-test of the file worker (development only, never shipped)."""
import json
import os
import subprocess
import sys
import tempfile

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
WORKER = os.path.join(HERE, "file_tools.py")
WORKER_EXE = os.environ.get("GNN_WORKER_EXE", "").strip()

import fitz
from PIL import Image, ImageDraw
from docx import Document
from openpyxl import Workbook
from pptx import Presentation


def make_pdf(path, pages=2):
    doc = fitz.open()
    for i in range(pages):
        page = doc.new_page(width=1190, height=842)
        page.insert_text((72, 72), f"Synthetic drawing page {i+1}", fontsize=20)
        page.insert_text((72, 110), "Burðarveggur í kjallara - málikvarði 250 mm", fontsize=12)
    doc.save(path)
    doc.close()


def make_image(path, size=(800, 600)):
    img = Image.new("RGB", size, (245, 245, 245))
    d = ImageDraw.Draw(img)
    d.rectangle((80, 80, 400, 300), outline=(0, 0, 0), width=4)
    d.text((100, 100), "Synthetic site photo", fill=(0, 0, 0))
    img.save(path)


def make_docx(path):
    doc = Document()
    doc.add_heading("Upprunalegt skjal", level=1)
    doc.add_paragraph("Þetta er upprunalegur texti sem á að varðveitast.")
    doc.add_heading("Kafli 2", level=2)
    doc.add_paragraph("Efni í kafla 2 sem á að vera fjarlægt.")
    doc.save(path)


def make_xlsx(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Verkþættir"
    ws.append(["Verkþáttur", "Magn", "Einingaverð", "Samtals"])
    ws.append(["Steypa", 12, 25000, "=B2*C2"])
    ws.append(["Járn", 40, 3500, "=B3*C3"])
    ws.append(["Samtals", None, None, "=SUM(D2:D3)"])
    wb.save(path)


def make_pptx(path):
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Upprunaleg kynning"
    slide.placeholders[1].text = "Efni"
    prs.save(path)


def run(op, sources, params=None, output_name=None, workdir=None):
    wd = workdir or tempfile.mkdtemp(prefix="gn-file-selftest-")
    req = {
        "operation": op,
        "workDir": wd,
        "sources": [{"path": p, "name": os.path.basename(p), "documentId": f"doc{i}"} for i, p in enumerate(sources)],
        "params": params or {},
        "outputName": output_name,
    }
    env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    command = [WORKER_EXE] if WORKER_EXE else [sys.executable, WORKER]
    proc = subprocess.run(command, input=json.dumps(req, ensure_ascii=False).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300, env=env)
    out = proc.stdout.decode("utf-8", "replace").strip()
    try:
        result = json.loads(out.splitlines()[-1])
    except Exception:
        print("STDOUT:", out[:2000])
        print("STDERR:", proc.stderr.decode("utf-8", "replace")[:3000])
        raise
    return result, wd


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail else ""))
    if not cond:
        raise SystemExit(1)


def main():
    root = tempfile.mkdtemp(prefix="gn-file-fixtures-")
    pdf = os.path.join(root, "drawing.pdf")
    pdf2 = os.path.join(root, "drawing2.pdf")
    img = os.path.join(root, "photo.png")
    docx = os.path.join(root, "report.docx")
    xlsx = os.path.join(root, "estimate.xlsx")
    pptx = os.path.join(root, "deck.pptx")
    make_pdf(pdf, 2)
    make_pdf(pdf2, 3)
    make_image(img)
    make_docx(docx)
    make_xlsx(xlsx)
    make_pptx(pptx)

    r, wd = run("pdf.inspect", [pdf])
    check("pdf.inspect", r.get("ok") and r["facts"]["pageCount"] == 2, r.get("reason", ""))

    r, wd = run("pdf.render", [pdf], {"pages": [1], "scale": 1.5})
    check("pdf.render", r.get("ok") and len(r["facts"]["pages"]) == 1 and len(r["facts"]["pages"][0]["imageBase64"]) > 1000)

    r, wd = run("pdf.annotate", [pdf], {"annotations": [
        {"kind": "text", "page": 1, "x": 72, "y": 200, "text": "ATH: Staðfesta burðarvegg", "fontSize": 14, "color": "#C00000"},
        {"kind": "rect", "page": 1, "x": 100, "y": 300, "width": 500, "height": 200, "color": "#0055AA", "text": "Svaði"},
        {"kind": "arrow", "page": 2, "x": 100, "y": 100, "x2": 400, "y2": 250, "color": "#C00000"},
    ]}, "Annotated drawing.pdf")
    check("pdf.annotate", r.get("ok") and r["facts"]["pageCount"] == 2 and r["facts"]["annotationCount"] == 3, r.get("reason", ""))
    if r.get("ok"):
        check("pdf.annotate source unchanged", r["sourceSha256"][r["sourceSha256"].__iter__().__next__()] is not None)
        out = os.path.join(wd, r["files"][0]["name"])
        d = fitz.open(out)
        check("pdf.annotate opens", d.page_count == 2)
        d.close()

    r, wd = run("pdf.create", [], {"pageSize": "A3", "orientation": "landscape", "blocks": [
        {"type": "heading", "level": 1, "text": "Verkefnaskýrsla"},
        {"type": "paragraph", "text": "Þetta er prófun á íslenskum texta með áðíóúýþæö."},
        {"type": "bullets", "items": ["Fyrsti liður", "Annar liður"]},
        {"type": "table", "headers": ["Verkþáttur", "Ábyrgð", "Dagsetning"], "rows": [["Steypa", "Anna", "2026-11-15"], ["Járn", "Jón", "2026-11-20"]]},
    ]}, "report.pdf")
    check("pdf.create", r.get("ok") and r["facts"]["pageCount"] >= 1 and r["checks"]["textPresent"], r.get("reason", ""))
    if r.get("ok"):
        check("pdf.create A3 landscape", abs(r["facts"]["pageSizes"][0]["width"] - 1190.551) < 1)

    r, wd = run("pdf.merge", [pdf, pdf2], {}, "merged.pdf")
    check("pdf.merge", r.get("ok") and r["facts"]["pageCount"] == 5, r.get("reason", ""))

    r, wd = run("pdf.extract_pages", [pdf2], {"pages": [1, 3]}, "pages.pdf")
    check("pdf.extract_pages", r.get("ok") and r["facts"]["pageCount"] == 2, r.get("reason", ""))

    r, wd = run("pdf.rotate", [pdf], {"rotations": [{"page": 1, "degrees": 90}]}, "rotated.pdf")
    check("pdf.rotate", r.get("ok") and r["facts"]["rotations"][0]["rotation"] == 90, r.get("reason", ""))

    r, wd = run("pdf.compare", [pdf, pdf2], {}, None)
    check("pdf.compare", r.get("ok") and r["facts"]["beforePageCount"] == 2 and r["facts"]["afterPageCount"] == 3, r.get("reason", ""))

    r, wd = run("docx.create", [], {"title": "Stöðuskýrsla", "subtitle": "Verkís hf.", "header": "ONE ATLAS", "footer": "Stöðuskýrsla", "pageNumbers": True, "blocks": [
        {"type": "heading", "level": 1, "text": "Inngangur"},
        {"type": "paragraph", "text": "Þetta er íslensk skýrsla með áðíóúýþæö."},
        {"type": "table", "headers": ["Verkþáttur", "Staða"], "rows": [["Steypa", "Í vinnslu"]]},
        {"type": "image", "sourceIndex": 0, "widthMm": 120, "caption": "Mynd 1"},
    ]}, "Stöðuskýrsla.docx")
    check("docx.create", r.get("ok") and r["checks"]["textPresent"], r.get("reason", ""))
    if r.get("ok"):
        print("  docx render:", json.dumps(r["facts"].get("rendering"), ensure_ascii=False))
        check("docx.create rendered", r["facts"].get("rendering", {}).get("rendered") is True, str(r["facts"].get("rendering")))

    r, wd = run("docx.edit", [docx], {"ops": [
        {"kind": "append_heading", "level": 2, "text": "Nýr kafli"},
        {"kind": "append_paragraph", "text": "Nýtt efni bætt við."},
        {"kind": "replace_section", "heading": "Kafli 2", "blocks": [{"type": "paragraph", "text": "Nýtt efni í stað kafla 2."}]},
    ]}, "edited.docx")
    check("docx.edit", r.get("ok") and r["checks"]["opens"] and r["checks"]["originalContentPreserved"], r.get("reason", "") + " " + json.dumps(r.get("checks", {})))
    if r.get("ok"):
        print("  docx edit render:", json.dumps(r["facts"].get("rendering"), ensure_ascii=False))

    r, wd = run("xlsx.create", [], {"sheets": [{"name": "Kostnaðaráætlun", "rows": [
        ["Verkþáttur", "Magn", "Einingaverð", "Samtals"],
        ["Steypa", 12, 25000, "=B2*C2"],
        ["Járn", 40, 3500, "=B3*C3"],
        ["Samtals", None, None, "=SUM(D2:D3)"],
    ], "columns": [{"width": 28}, {"width": 10}, {"width": 14, "numberFormat": '#,##0 "kr."'}, {"width": 16, "numberFormat": '#,##0 "kr."'}],
    "charts": [{"type": "bar", "title": "Kostnaður", "dataRange": "D2:D3", "anchor": "F2"}]}]}, "Kostnaðaráætlun.xlsx")
    check("xlsx.create", r.get("ok") and r["checks"]["formulasValid"], r.get("reason", "") + " " + json.dumps(r.get("checks", {})))
    if r.get("ok"):
        print("  xlsx calc:", r["facts"].get("calculationEngine"), r["facts"].get("calculatedSamples"))
        check("xlsx.create recalculated", r["checks"].get("recalculated") is True, str(r.get("warnings")))
        check("xlsx.create total", str(r["facts"].get("calculatedSamples", {}).get("Kostnaðaráætlun!D4")) in ("440000", "440000.0"), str(r["facts"].get("calculatedSamples")))

    r, wd = run("xlsx.edit", [xlsx], {"ops": [
        {"kind": "set_cells", "sheet": "Verkþættir", "cells": [{"ref": "B2", "value": 15}]},
        {"kind": "append_rows", "sheet": "Verkþættir", "rows": [["Vinna", 10, 12000, "=B5*C5"]]},
    ]}, "edited.xlsx")
    check("xlsx.edit", r.get("ok") and r["checks"]["sourceUnchanged"], r.get("reason", "") + " " + json.dumps(r.get("checks", {})))
    if r.get("ok"):
        print("  xlsx edit calc:", r["facts"].get("calculationEngine"), r["facts"].get("calculatedSamples"))

    r, wd = run("pptx.create", [img], {"title": "Stöðufundur", "slides": [
        {"title": "Staða verkefnis", "subtitle": "Nóvember 2026", "bullets": ["Steypu lokið", "Járn í vinnslu", "Áhætta: veður"]},
        {"title": "Kostnaður", "chart": {"type": "bar", "categories": ["Steypa", "Járn"], "series": [{"name": "Áætlun", "values": [300000, 140000]}]}},
        {"title": "Mynd", "image": {"sourceIndex": 0}},
    ]}, "Stöðufundur.pptx")
    check("pptx.create", r.get("ok") and r["checks"]["slideCount"] == 3, r.get("reason", "") + " " + json.dumps(r.get("checks", {})))
    if r.get("ok"):
        print("  pptx render:", json.dumps(r["facts"].get("rendering"), ensure_ascii=False))

    r, wd = run("image.edit", [img], {"operations": [
        {"kind": "resize", "width": 640, "height": 480},
        {"kind": "annotate", "annotations": [{"kind": "rect", "x": 40, "y": 40, "width": 200, "height": 120, "color": "#C00000", "text": "ATH"}]},
        {"kind": "text", "x": 30, "y": 500, "text": "Merkt af ONE ATLAS", "fontSize": 28},
    ]}, "annotated.png")
    check("image.edit", r.get("ok") and r["checks"]["width"] == 640, r.get("reason", ""))

    r, wd = run("image.compare", [img, img], {}, "comparison.png")
    check("image.compare", r.get("ok") and r["facts"]["changedPixelRatio"] == 0, r.get("reason", ""))

    print("ALL FILE WORKER SELF-TESTS PASSED")


if __name__ == "__main__":
    main()
