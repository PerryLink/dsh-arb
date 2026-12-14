#!/usr/bin/env python3
"""Deterministic fixture/solution writer for Office files used by DSH-ARB.

Reads a JSON payload on stdin:
  {"op": "xlsx", "path": "...", "spec": {"sheets": [{"name": "Sheet1", "rows": [[...]], "cells": {"A1": ...}, "formulas": {"B2": "=SUM(...)"}}]}}
  {"op": "docx", "path": "...", "spec": {"paragraphs": ["..."], "table": [[...]]}}
  {"op": "pptx", "path": "...", "spec": {"slides": [{"title": "...", "bullets": ["..."], "chart": {"title": "...", "categories": [...], "series": [{"name": "...", "values": [...]}]}}]}}
Only used at build time; scoring uses lib/office_probe.py (stdlib + optional openpyxl/pptx).
"""
import io
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

from openpyxl import Workbook
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches, Pt


FIXED_ZIP_TIME = (1980, 1, 1, 0, 0, 0)
FIXED_ISO = "2026-12-14T00:00:00Z"


def _normalize_zip_bytes(data):
    with zipfile.ZipFile(io.BytesIO(data)) as zin:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                payload = zin.read(info.filename)
                if info.filename == "docProps/core.xml":
                    text = payload.decode("utf-8")
                    text = re.sub(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z", FIXED_ISO, text)
                    payload = text.encode("utf-8")
                if info.filename.endswith((".xlsx", ".docx", ".pptx")):
                    payload = _normalize_zip_bytes(payload)
                zi = zipfile.ZipInfo(info.filename, date_time=FIXED_ZIP_TIME)
                zi.compress_type = zipfile.ZIP_DEFLATED
                zi.external_attr = 0o600 << 16
                zout.writestr(zi, payload)
        return out.getvalue()


def normalize_office_zip(path):
    """Rewrite a saved OOXML package (including embedded xlsx) with fixed timestamps for byte-reproducibility."""
    Path(path).write_bytes(_normalize_zip_bytes(Path(path).read_bytes()))


def write_xlsx(path, spec):
    wb = Workbook()
    default_removed = False
    for sheet in spec["sheets"]:
        if not default_removed:
            ws = wb.active
            ws.title = sheet["name"]
            default_removed = True
        else:
            ws = wb.create_sheet(title=sheet["name"])
        for r_idx, row in enumerate(sheet.get("rows", []), start=1):
            for c_idx, value in enumerate(row, start=1):
                if value is not None:
                    ws.cell(row=r_idx, column=c_idx, value=value)
        for coord, value in sheet.get("cells", {}).items():
            ws[coord] = value
        for coord, formula in sheet.get("formulas", {}).items():
            ws[coord] = formula
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)
    normalize_office_zip(path)


def write_docx(path, spec):
    import zipfile

    body = []
    for para in spec.get("paragraphs", []):
        style = ''
        if isinstance(para, dict):
            text = para.get("text", "")
            if para.get("bold"):
                style = '<w:rPr><w:b/></w:rPr>'
            text = escape(text)
            body.append(f'<w:p><w:r>{style}<w:t xml:space="preserve">{text}</w:t></w:r></w:p>')
        else:
            body.append(f'<w:p><w:r><w:t xml:space="preserve">{escape(str(para))}</w:t></w:r></w:p>')
    if "table" in spec:
        rows = []
        for row in spec["table"]:
            cells = []
            for cell in row:
                cells.append(
                    f'<w:tc><w:p><w:r><w:t xml:space="preserve">{escape(str(cell))}</w:t></w:r></w:p></w:tc>'
                )
            rows.append('<w:tr>' + ''.join(cells) + '</w:tr>')
        body.append(
            '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid/>'
            + ''.join(rows) + '</w:tbl>'
        )
    body.append('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>')
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:body>' + ''.join(body) + '</w:body></w:document>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '</Types>'
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '</Relationships>'
    )
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, payload in (
            ("[Content_Types].xml", content_types),
            ("_rels/.rels", rels),
            ("word/document.xml", document),
        ):
            zi = zipfile.ZipInfo(name, date_time=FIXED_ZIP_TIME)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o600 << 16
            zf.writestr(zi, payload)


def write_pptx(path, spec):
    prs = Presentation()
    for slide_spec in spec["slides"]:
        layout = prs.slide_layouts[5] if slide_spec.get("title") else prs.slide_layouts[6]
        slide = prs.slides.add_slide(layout)
        if slide_spec.get("title"):
            slide.shapes.title.text = slide_spec["title"]
        bullets = slide_spec.get("bullets", [])
        if bullets:
            top = Inches(1.8) if slide_spec.get("title") else Inches(0.8)
            box = slide.shapes.add_textbox(Inches(0.8), top, Inches(7.4), Inches(2.2))
            tf = box.text_frame
            tf.word_wrap = True
            for i, line in enumerate(bullets):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.text = line
                for run in p.runs:
                    run.font.size = Pt(16)
        chart = slide_spec.get("chart")
        if chart:
            data = CategoryChartData()
            data.categories = chart["categories"]
            for series in chart["series"]:
                data.add_series(series["name"], tuple(series["values"]))
            slide.shapes.add_chart(
                XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.8), Inches(3.9), Inches(7.4), Inches(3.0), data
            )
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    prs.save(path)
    normalize_office_zip(path)


def main():
    payload = json.load(sys.stdin)
    op = payload["op"]
    if op == "xlsx":
        write_xlsx(payload["path"], payload["spec"])
    elif op == "docx":
        write_docx(payload["path"], payload["spec"])
    elif op == "pptx":
        write_pptx(payload["path"], payload["spec"])
    else:
        raise SystemExit(f"unknown op: {op}")


if __name__ == "__main__":
    main()
