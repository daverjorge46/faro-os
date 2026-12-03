#!/usr/bin/env bash
# excel-generator — render a structured tree to a polished XLSX.
#
# Design: one default style applied to every generation. Bold headers,
# zebra rows, totals bold, freeze pane at row 2, per-column formats,
# gold tab colour. Quality is baked in — the agent's skill is
# assembling the sheets/headers/rows tree not
# picking a template from a catalog.
#
# Zero new runtime deps: openpyxl is already installed.
#
# Usage:
#   generate.sh --out <path.xlsx> --data <json|@file>
#
# CHAT RENDERING — write under $OPENCLAW_STATE_DIR/media/excel-generator/
# and emit a `MEDIA:` token in the assistant reply so the chat UI renders
# an inline attachment chip. The legacy /tmp/<file>.xlsx form is supported
# by the bridge as a fallback but is NOT canonical and should be avoided
# in new agent prompts.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  generate.sh --out <path.xlsx> --data <json|@file>

Input schema:
  {
    "filename": "sales-q1.xlsx",              # optional (cosmetic)
    "sheets": [
      {
        "name": "Revenue by Region",
        "headers": ["Region", "Q1 2026", "YoY"],
        "rows": [["EU", 450000, 0.12], ["US", 380000, 0.08]],
        "column_formats": {
          "Q1 2026": "currency_eur",
          "YoY": "percent"
        },
        "totals": { "label": "Total", "values": [830000, 0.10] }
      }
    ]
  }

Supported column_formats:
  currency_eur, currency_usd, percent, date, integer, decimal

Examples:
  generate.sh --out $OPENCLAW_STATE_DIR/media/excel-generator/sales.xlsx --data @sales.json
  generate.sh --out $OPENCLAW_STATE_DIR/media/excel-generator/sales.xlsx --data '{"sheets":[...]}'
EOF
  exit 2
}

out=""
data=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)      out="${2:-}"; shift 2 ;;
    --data)     data="${2:-}"; shift 2 ;;
    # Accept and ignore --template (legacy compat). Single default style.
    --template) shift 2 ;;
    --title)    shift 2 ;;
    --author)   shift 2 ;;
    -h|--help)  usage ;;
    *)          echo "Unknown arg: $1" >&2; usage ;;
  esac
done

if [[ -z "$out" ]]; then echo "Missing --out" >&2; usage; fi
if [[ -z "$data" ]]; then echo "Missing --data" >&2; usage; fi

datafile=""
if [[ "$data" == @* ]]; then
  datafile="${data:1}"
  if [[ ! -f "$datafile" ]]; then
    echo "Data file not found: $datafile" >&2
    exit 1
  fi
else
  datafile="$(mktemp --suffix=.json)"
  printf '%s' "$data" > "$datafile"
  trap 'rm -f "$datafile"' EXIT
fi

export _YOYO_DATA="$datafile"
export _YOYO_OUT="$out"

python3 - <<'PYTHON'
import json
import os
import sys
from pathlib import Path

try:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Border, Side, Alignment
    from openpyxl.utils import get_column_letter
except ImportError as e:
    print(f"Missing python dep: {e}. openpyxl is required.", file=sys.stderr)
    sys.exit(3)

data_path = Path(os.environ["_YOYO_DATA"])
out_path = Path(os.environ["_YOYO_OUT"])

try:
    data = json.loads(data_path.read_text())
except json.JSONDecodeError as e:
    print(f"Invalid JSON in data: {e}", file=sys.stderr)
    sys.exit(4)

sheets = data.get("sheets") or []
if not sheets:
    print("No sheets to render (data.sheets is empty).", file=sys.stderr)
    sys.exit(4)

# House style — applied unconditionally.
HEADER_FILL = PatternFill("solid", fgColor="F8F6F0")     # warm neutral
ZEBRA_FILL  = PatternFill("solid", fgColor="FAFAFA")
TOTALS_FILL = PatternFill("solid", fgColor="F0EFE8")

HEADER_FONT = Font(name="Inter", size=11, bold=True, color="171717")
BODY_FONT   = Font(name="Inter", size=10, color="1A1A1A")
TOTALS_FONT = Font(name="Inter", size=10, bold=True, color="171717")

THIN_BORDER = Side(style="thin", color="E5E5E5")
DOUBLE_TOP  = Side(style="double", color="171717")
HEADER_BORDER_BOTTOM = Border(bottom=Side(style="thin", color="D4D4D4"))
TOTALS_BORDER_TOP    = Border(top=DOUBLE_TOP)

TAB_COLOR = "D29922"  # gold

FORMAT_MAP = {
    "currency_eur": "€#,##0.00",
    "currency_usd": "$#,##0.00",
    "percent":      "0.0%",
    "date":         "yyyy-mm-dd",
    "integer":      "#,##0",
    "decimal":      "#,##0.00",
}

def sanitize_sheet_name(name):
    """Excel sheet names must be ≤31 chars and cannot contain []:*?/\\"""
    if not name:
        return "Sheet1"
    out = "".join(c for c in str(name) if c not in "[]:*?/\\")
    return out[:31] or "Sheet1"

def column_width(headers, rows):
    """Simple auto-fit: longest cell content, capped at 40."""
    widths = []
    for col_idx, header in enumerate(headers):
        max_len = len(str(header))
        for row in rows:
            if col_idx < len(row):
                max_len = max(max_len, len(str(row[col_idx])))
        widths.append(min(max(max_len + 2, 8), 40))
    return widths

wb = Workbook()
# Remove default sheet; we will add our own.
default_ws = wb.active
wb.remove(default_ws)

for sheet_def in sheets:
    name = sanitize_sheet_name(sheet_def.get("name") or "Sheet")
    ws = wb.create_sheet(title=name)
    ws.sheet_properties.tabColor = TAB_COLOR

    headers = sheet_def.get("headers") or []
    rows = sheet_def.get("rows") or []
    column_formats = sheet_def.get("column_formats") or {}
    totals = sheet_def.get("totals") or None

    # ── Header row
    for col_idx, header in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col_idx, value=header)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.border = HEADER_BORDER_BOTTOM
        cell.alignment = Alignment(vertical="center")

    # ── Data rows
    for row_idx, row in enumerate(rows, start=2):
        zebra = (row_idx % 2 == 1)  # row 3, 5, 7, ... get zebra fill
        for col_idx, value in enumerate(row, start=1):
            cell = ws.cell(row=row_idx, column=col_idx, value=value)
            cell.font = BODY_FONT
            if zebra:
                cell.fill = ZEBRA_FILL
            # Column format by header name
            if col_idx <= len(headers):
                fmt_key = column_formats.get(headers[col_idx - 1])
                if fmt_key and fmt_key in FORMAT_MAP:
                    cell.number_format = FORMAT_MAP[fmt_key]

    last_data_row = len(rows) + 1

    # ── Totals row
    if totals and totals.get("values") is not None:
        totals_row_idx = last_data_row + 1
        label = totals.get("label", "Total")
        ws.cell(row=totals_row_idx, column=1, value=label).font = TOTALS_FONT
        ws.cell(row=totals_row_idx, column=1).fill = TOTALS_FILL
        ws.cell(row=totals_row_idx, column=1).border = TOTALS_BORDER_TOP
        for col_idx, value in enumerate(totals["values"], start=2):
            cell = ws.cell(row=totals_row_idx, column=col_idx, value=value)
            cell.font = TOTALS_FONT
            cell.fill = TOTALS_FILL
            cell.border = TOTALS_BORDER_TOP
            if col_idx - 1 < len(headers):
                fmt_key = column_formats.get(headers[col_idx - 1])
                if fmt_key and fmt_key in FORMAT_MAP:
                    cell.number_format = FORMAT_MAP[fmt_key]

    # ── Freeze pane at row 2 (header stays visible)
    ws.freeze_panes = "A2"

    # ── Column widths
    widths = column_width(headers, rows)
    for col_idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = w

out_path.parent.mkdir(parents=True, exist_ok=True)
wb.save(str(out_path))
print(f"Wrote {out_path} ({out_path.stat().st_size} bytes, {len(sheets)} sheet(s))")
# Emit a MEDIA: token so the chat UI renders an inline attachment chip even
# if the assistant LLM forgets to wrap the path in markdown.
print(f"MEDIA:{out_path}")
PYTHON
