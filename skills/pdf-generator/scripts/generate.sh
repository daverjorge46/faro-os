#!/usr/bin/env bash
# pdf-generator — render a structured content tree to a polished PDF.
#
# Design: the agent builds a well-structured content tree (title, sections,
# tables, callouts, footer). This script hands the tree to a single
# HTML template + stylesheet rendered through weasyprint. No per-case
# template selection — quality is the agent's criterion, not a catalog.
#
# Zero new runtime deps: weasyprint is already installed; HTML is
# assembled in pure Python, no Jinja2 or python-markdown required.
#
# Usage:
#   generate.sh --out <path.pdf> --data <json|@file>
#
# CHAT RENDERING — write under $OPENCLAW_STATE_DIR/media/pdf-generator/
# and emit a `MEDIA:` token in the assistant reply so the chat UI renders
# an inline attachment chip. The legacy /tmp/<file>.pdf form is supported
# by the bridge as a fallback but is NOT canonical and should be avoided
# in new agent prompts.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  generate.sh --out <path.pdf> --data <json|@file>

Input schema:
  {
    "title": "...",                              # required
    "subtitle": "...",                           # optional
    "author": "...",                             # optional
    "date": "YYYY-MM-DD",                        # optional
    "sections": [
      { "heading": "...", "body": "markdown prose" },
      { "heading": "...", "tables": [
          { "caption": "...", "headers": [...], "rows": [[...]], "totals": [...] }
        ] },
      { "heading": "...", "callouts": [
          { "kind": "warning|info|error", "body": "markdown prose" }
        ] }
    ],
    "footer": { "text": "...", "show_page_numbers": true }
  }

Examples:
  generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/report.pdf --data @report.json
  generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/report.pdf --data '{"title":"Q1","sections":[...]}'
EOF
  exit 2
}

out=""
data=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)      out="${2:-}"; shift 2 ;;
    --data)     data="${2:-}"; shift 2 ;;
    # Accept and ignore --template (legacy compat). The single default
    # template is always used; there is no catalog to pick from.
    --template) shift 2 ;;
    -h|--help)  usage ;;
    *)          echo "Unknown arg: $1" >&2; usage ;;
  esac
done

if [[ -z "$out" ]]; then echo "Missing --out" >&2; usage; fi
if [[ -z "$data" ]]; then echo "Missing --data" >&2; usage; fi

# Resolve @file references to an absolute path
datafile=""
if [[ "$data" == @* ]]; then
  datafile="${data:1}"
  if [[ ! -f "$datafile" ]]; then
    echo "Data file not found: $datafile" >&2
    exit 1
  fi
else
  # Inline JSON: write to a scratch file so Python can read it uniformly
  datafile="$(mktemp --suffix=.json)"
  printf '%s' "$data" > "$datafile"
  trap 'rm -f "$datafile"' EXIT
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
templates_dir="$script_dir/../templates"

export _YOYO_DATA="$datafile"
export _YOYO_OUT="$out"
export _YOYO_TEMPLATES="$templates_dir"

python3 - <<'PYTHON'
import json
import os
import re
import sys
from html import escape
from pathlib import Path

try:
    from weasyprint import HTML
except ImportError as e:
    print(f"Missing python dep: {e}. weasyprint is required.", file=sys.stderr)
    sys.exit(3)

data_path = Path(os.environ["_YOYO_DATA"])
out_path = Path(os.environ["_YOYO_OUT"])
templates_dir = Path(os.environ["_YOYO_TEMPLATES"])

try:
    data = json.loads(data_path.read_text())
except json.JSONDecodeError as e:
    print(f"Invalid JSON in data: {e}", file=sys.stderr)
    sys.exit(4)

if not isinstance(data, dict):
    print("Top-level JSON must be an object.", file=sys.stderr)
    sys.exit(4)

data.setdefault("title", "Untitled Document")
data.setdefault("sections", [])

def md_to_html(text):
    """Minimal markdown: paragraphs, bold, italic, inline code, bullet lists.
    Enough for the body/callout prose the agent typically writes.
    """
    if text is None:
        return ""
    s = str(text)
    # Normalise line endings
    s = s.replace("\r\n", "\n").replace("\r", "\n")

    # Split into blocks on blank lines
    blocks = re.split(r"\n\s*\n", s.strip())
    out_blocks = []
    for block in blocks:
        lines = block.split("\n")
        # Bullet list?
        if all(re.match(r"^\s*[-*]\s+", l) for l in lines if l.strip()):
            items = []
            for l in lines:
                if not l.strip():
                    continue
                item = re.sub(r"^\s*[-*]\s+", "", l)
                items.append(f"<li>{inline(item)}</li>")
            out_blocks.append("<ul>" + "".join(items) + "</ul>")
        else:
            paragraph = "<br/>".join(inline(l) for l in lines)
            out_blocks.append(f"<p>{paragraph}</p>")
    return "\n".join(out_blocks)

def inline(text):
    """Escape HTML, then apply inline markdown: **bold**, *italic*, `code`."""
    s = escape(str(text))
    # Bold (**...**)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    # Italic (*...*) — avoid matching across words
    s = re.sub(r"(?<!\w)\*([^*\n]+?)\*(?!\w)", r"<em>\1</em>", s)
    # Inline code (`...`)
    s = re.sub(r"`([^`\n]+?)`", r"<code>\1</code>", s)
    return s

def render_table(t):
    parts = ['<table class="doc-table">']
    if t.get("caption"):
        parts.append(f"<caption>{escape(str(t['caption']))}</caption>")
    headers = t.get("headers") or []
    if headers:
        parts.append("<thead><tr>" +
                     "".join(f"<th>{escape(str(h))}</th>" for h in headers) +
                     "</tr></thead>")
    parts.append("<tbody>")
    for idx, row in enumerate(t.get("rows") or []):
        cls = " class=\"zebra\"" if idx % 2 == 1 else ""
        parts.append(f"<tr{cls}>" +
                     "".join(f"<td>{escape(str(c))}</td>" for c in row) +
                     "</tr>")
    totals = t.get("totals")
    if totals:
        parts.append("<tr class=\"totals-row\">" +
                     "".join(f"<td>{escape(str(c))}</td>" for c in totals) +
                     "</tr>")
    parts.append("</tbody></table>")
    return "".join(parts)

def render_callout(c):
    kind = c.get("kind", "info")
    if kind not in ("info", "warning", "error"):
        kind = "info"
    body = md_to_html(c.get("body", ""))
    return f'<aside class="callout {kind}">{body}</aside>'

def render_section(section, is_first):
    cls = "doc-section" + (" accent" if is_first else "")
    parts = [f'<section class="{cls}">']
    if section.get("heading"):
        parts.append(f"<h2>{escape(str(section['heading']))}</h2>")
    if section.get("body"):
        parts.append(md_to_html(section["body"]))
    for t in section.get("tables", []) or []:
        parts.append(render_table(t))
    for c in section.get("callouts", []) or []:
        parts.append(render_callout(c))
    parts.append("</section>")
    return "".join(parts)

# Assemble document
title = escape(str(data["title"]))
subtitle = data.get("subtitle")
author = data.get("author")
date = data.get("date")
footer = data.get("footer") or {}
footer_text = footer.get("text", "")

css_path = templates_dir / "default.css"
stylesheet = css_path.read_text() if css_path.exists() else ""

meta_spans = []
if author:
    meta_spans.append(f"<span>{escape(str(author))}</span>")
if date:
    meta_spans.append(f"<span>{escape(str(date))}</span>")

header_html = f'''
  <hr class="title-rule"/>
  <header class="doc-header">
    <h1>{title}</h1>
    {f'<p class="subtitle">{escape(str(subtitle))}</p>' if subtitle else ''}
    <p class="meta">{''.join(meta_spans)}</p>
  </header>
'''

sections_html = "".join(
    render_section(s, is_first=(i == 0))
    for i, s in enumerate(data["sections"])
)

# footer text string-set so @page can pick it up
footer_string = (
    f'<span class="footer-string">{escape(footer_text)}</span>'
    if footer_text else ""
)

html_str = f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>{title}</title>
  <style>{stylesheet}</style>
</head>
<body>
  {footer_string}
  {header_html}
  {sections_html}
</body>
</html>
'''

out_path.parent.mkdir(parents=True, exist_ok=True)
HTML(string=html_str, base_url=str(templates_dir)).write_pdf(str(out_path))

print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")
# Emit a MEDIA: token so the chat UI renders an inline attachment chip even
# if the assistant LLM forgets to wrap the path in markdown. The engine
# forwards skill stdout into the assistant reply; resolveMediaTokensInText
# converts bare tokens to a workspace-relative download link.
print(f"MEDIA:{out_path}")
PYTHON
