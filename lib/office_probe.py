#!/usr/bin/env python3
"""Read-only Office probes for DSH-ARB checks.

Usage: python3 office_probe.py <xlsx|docx|pptx> <file>
Prints one JSON object on stdout. Missing optional libraries are reported as
{"error": ...} so the scorer can fail the check with a readable reason.
"""
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from datetime import date, datetime, time


def jsonable(value):
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    return str(value)


def probe_xlsx(path):
    try:
        from openpyxl import load_workbook
    except Exception as exc:  # pragma: no cover - dependency guard
        return {"kind": "xlsx", "error": f"openpyxl unavailable: {exc}"}
    try:
        wb_formula = load_workbook(path, data_only=False)
        wb_values = load_workbook(path, data_only=True)
    except Exception as exc:
        return {"kind": "xlsx", "error": f"cannot open xlsx: {exc}"}
    sheets = list(wb_formula.sheetnames)
    dims = {}
    values = {}
    rows = {}
    formulas = {}
    for name in sheets:
        ws_f = wb_formula[name]
        ws_v = wb_values[name]
        dims[name] = {"max_row": ws_v.max_row, "max_col": ws_v.max_column}
        cell_values = {}
        for row in ws_v.iter_rows():
            for cell in row:
                if cell.value is not None:
                    cell_values[cell.coordinate] = jsonable(cell.value)
        values[name] = cell_values
        formula_cells = {}
        for row in ws_f.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith("="):
                    formula_cells[cell.coordinate] = cell.value
        formulas[name] = formula_cells
        sheet_rows = []
        for row in ws_v.iter_rows(min_row=1, max_row=ws_v.max_row, min_col=1, max_col=ws_v.max_column, values_only=True):
            sheet_rows.append([jsonable(v) for v in row])
        rows[name] = sheet_rows
    return {"kind": "xlsx", "sheets": sheets, "dims": dims, "values": values, "formulas": formulas, "rows": rows}


W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _text_of(element):
    parts = []
    for node in element.iter(f"{W_NS}t"):
        if node.text:
            parts.append(node.text)
    return "".join(parts)


def probe_docx(path):
    try:
        with zipfile.ZipFile(path) as zf:
            xml = zf.read("word/document.xml")
    except Exception as exc:
        return {"kind": "docx", "error": f"cannot read docx: {exc}"}
    try:
        root = ET.fromstring(xml)
    except Exception as exc:
        return {"kind": "docx", "error": f"invalid word/document.xml: {exc}"}
    body = root.find(f"{W_NS}body")
    if body is None:
        return {"kind": "docx", "error": "missing w:body"}
    paragraphs = []
    tables = []
    for child in list(body):
        if child.tag == f"{W_NS}p":
            paragraphs.append(_text_of(child))
        elif child.tag == f"{W_NS}tbl":
            table = []
            for tr in child.findall(f"{W_NS}tr"):
                row = []
                for tc in tr.findall(f"{W_NS}tc"):
                    row.append(_text_of(tc))
                table.append(row)
            tables.append(table)
    full_parts = list(paragraphs)
    for table in tables:
        for row in table:
            full_parts.extend(row)
    full_text = "\n".join(full_parts)
    return {
        "kind": "docx",
        "paragraphs": paragraphs,
        "paragraph_count": len(paragraphs),
        "tables": tables,
        "table_count": len(tables),
        "full_text": full_text,
        "placeholders": re.findall(r"\{\{[^}]*\}\}", full_text),
    }


def probe_pptx(path):
    try:
        from pptx import Presentation
    except Exception as exc:  # pragma: no cover - dependency guard
        return {"kind": "pptx", "error": f"python-pptx unavailable: {exc}"}
    try:
        prs = Presentation(path)
    except Exception as exc:
        return {"kind": "pptx", "error": f"cannot open pptx: {exc}"}
    slides = []
    chart_count = 0
    for idx, slide in enumerate(prs.slides, start=1):
        texts = []
        title = ""
        charts = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False):
                text = shape.text_frame.text
                if text.strip():
                    texts.append(text)
                if shape == slide.shapes.title if slide.shapes.title is not None else False:
                    title = text
            if getattr(shape, "has_chart", False):
                chart_count += 1
                chart = shape.chart
                series_list = []
                categories = []
                try:
                    cats = chart.plots[0].categories
                    categories = [jsonable(c) for c in cats]
                except Exception:
                    categories = []
                for series in chart.series:
                    try:
                        vals = [jsonable(v) for v in list(series.values)]
                    except Exception:
                        vals = []
                    series_list.append({"name": series.name, "values": vals})
                charts.append({"categories": categories, "series": series_list})
        if not title and texts:
            title = texts[0].split("\n")[0]
        slides.append({
            "index": idx,
            "title": title,
            "texts": texts,
            "joined_text": "\n".join(texts),
            "has_chart": len(charts) > 0,
            "charts": charts,
        })
    return {"kind": "pptx", "slide_count": len(slides), "slides": slides, "chart_count": chart_count}


def main():
    if len(sys.argv) != 3:
        print(json.dumps({"error": "usage: office_probe.py <xlsx|docx|pptx> <file>"}))
        return 0
    mode, path = sys.argv[1], sys.argv[2]
    if mode == "xlsx":
        out = probe_xlsx(path)
    elif mode == "docx":
        out = probe_docx(path)
    elif mode == "pptx":
        out = probe_pptx(path)
    else:
        out = {"error": f"unknown mode: {mode}"}
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
