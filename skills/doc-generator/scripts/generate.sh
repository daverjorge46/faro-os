#!/usr/bin/env bash
# doc-generator — render a structured tree to a polished DOCX using
# native Word styles only.
#
# Design: no manual font or spacing overrides. The document inherits
# the user's Word theme when opened locally. Structure is conveyed
# through Title / Heading 1-3 / List Bullet / Table Grid — which makes
# the document TOC-able, navigable, and accessible.
#
# Zero new runtime deps: python-docx is already installed.
#
# Usage:
#   generate.sh --out <path.docx> --data <json|@file>
#
# CHAT RENDERING — write under $OPENCLAW_STATE_DIR/media/doc-generator/
# and emit a `MEDIA:` token in the assistant reply so the chat UI renders
# an inline attachment chip. The legacy /tmp/<file>.docx form is supported
# by the bridge as a fallback but is NOT canonical and should be avoided
# in new agent prompts.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  generate.sh --out <path.docx> --data <json|@file>

Input schema:
  {
    "filename": "...",                         # optional (cosmetic)
    "title": "Partnership Proposal",           # required
    "body": [
      { "kind": "heading", "level": 1, "text": "Overview" },
      { "kind": "paragraph", "text": "Prose paragraph." },
      { "kind": "heading", "level": 2, "text": "Scope" },
      { "kind": "bullet_list", "items": ["Item A", "Item B"] },
      { "kind": "table", "headers": ["Phase","Timeline"], "rows": [["Design","2 weeks"]] }
    ]
  }

Supported body block kinds:
  heading (with level 1-3), paragraph, bullet_list, numbered_list, table

Examples:
  generate.sh --out $OPENCLAW_STATE_DIR/media/doc-generator/proposal.docx --data @proposal.json
  generate.sh --out $OPENCLAW_STATE_DIR/media/doc-generator/proposal.docx --data '{"title":"...","body":[...]}'
EOF
  exit 2
}

out=""
data=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)      out="${2:-}"; shift 2 ;;
    --data)     data="${2:-}"; shift 2 ;;
    # Accept and ignore --template (legacy compat). Native styles only.
    --template) shift 2 ;;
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
    from docx import Document
except ImportError as e:
    print(f"Missing python dep: {e}. python-docx is required.", file=sys.stderr)
    sys.exit(3)

data_path = Path(os.environ["_YOYO_DATA"])
out_path = Path(os.environ["_YOYO_OUT"])

try:
    data = json.loads(data_path.read_text())
except json.JSONDecodeError as e:
    print(f"Invalid JSON in data: {e}", file=sys.stderr)
    sys.exit(4)

title = data.get("title") or "Untitled Document"
body = data.get("body") or []

doc = Document()

# ── Title — uses the native Title style
doc.add_heading(str(title), level=0)

for block in body:
    if not isinstance(block, dict):
        continue
    kind = block.get("kind")

    if kind == "heading":
        level = int(block.get("level", 1))
        level = max(1, min(level, 3))
        doc.add_heading(str(block.get("text", "")), level=level)

    elif kind == "paragraph":
        doc.add_paragraph(str(block.get("text", "")))

    elif kind == "bullet_list":
        for item in block.get("items", []) or []:
            doc.add_paragraph(str(item), style="List Bullet")

    elif kind == "numbered_list":
        for item in block.get("items", []) or []:
            doc.add_paragraph(str(item), style="List Number")

    elif kind == "table":
        headers = block.get("headers") or []
        rows = block.get("rows") or []
        if not headers and not rows:
            continue
        col_count = max(len(headers), max((len(r) for r in rows), default=0))
        if col_count == 0:
            continue
        table = doc.add_table(rows=1 + len(rows), cols=col_count)
        table.style = "Table Grid"
        # Header row
        for ci, h in enumerate(headers):
            cell = table.rows[0].cells[ci]
            cell.text = str(h)
            # Bold header via the native run property — no manual font override
            for p in cell.paragraphs:
                for run in p.runs:
                    run.bold = True
        # Data rows
        for ri, row in enumerate(rows, start=1):
            for ci, value in enumerate(row):
                if ci < col_count:
                    table.rows[ri].cells[ci].text = str(value)

    else:
        # Unknown kind: skip silently — the agent may have invented a block
        # type; better to produce a partial document than fail the whole run.
        continue

out_path.parent.mkdir(parents=True, exist_ok=True)
doc.save(str(out_path))
print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")
# Emit a MEDIA: token so the chat UI renders an inline attachment chip even
# if the assistant LLM forgets to wrap the path in markdown.
print(f"MEDIA:{out_path}")
PYTHON
