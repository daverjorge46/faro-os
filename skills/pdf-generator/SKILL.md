---
name: pdf-generator
description: Render a structured content tree to a polished PDF. One default stylesheet — quality comes from the agent's content craft, not a template catalog.
homepage: https://weasyprint.org
metadata:
  {
    "openclaw":
      {
        "emoji": "📑",
        "requires": { "bins": ["python3"] },
      },
  }
---

# PDF Generator

Render a structured content tree to a professional PDF. The agent's job is assembling a well-structured tree (title, sections, tables, callouts); this skill handles the pixels via a single polished default stylesheet.

**Read the `delivery-standards` skill before generating.** It defines the craft floor every PDF must clear.

## Usage

```bash
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/report.pdf --data @report.json
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/report.pdf --data '{"title":"...","sections":[...]}'
```

Only `--out` and `--data` are required. There is **no `--template`** — the single default stylesheet is applied unconditionally. Any `--template` flag is silently ignored for backward compatibility.

**CRITICAL — chat rendering:** always write under `$OPENCLAW_STATE_DIR/media/pdf-generator/<file>.pdf` (NOT `/tmp/`), then on the same reply emit a `MEDIA:` token so the chat UI renders an inline attachment chip:

```
[Report](MEDIA:$OPENCLAW_STATE_DIR/media/pdf-generator/<file>.pdf)
```

Without the `MEDIA:` token (or if you write to `/tmp/`), the user will see only the file name as text — the inline open-file button will not appear.

## Input contract

```json
{
  "title": "Q1 2026 Sales Report",
  "subtitle": "Prepared for Acme Corp",
  "author": "Lumen",
  "date": "2026-04-20",
  "sections": [
    {
      "heading": "Executive Summary",
      "body": "Markdown-formatted prose. **Bold** and *italic* supported. `inline code` too.\n\n- bullet lists work\n- across multiple lines"
    },
    {
      "heading": "Detailed Numbers",
      "tables": [
        {
          "caption": "Revenue by region",
          "headers": ["Region", "Q1 2026", "YoY"],
          "rows": [["EU", "€450k", "+12%"], ["US", "€380k", "+8%"]],
          "totals": ["Total", "€830k", "+10%"]
        }
      ]
    },
    {
      "heading": "Risks",
      "callouts": [
        { "kind": "warning", "body": "Supplier X has a 6-week backlog." },
        { "kind": "info",    "body": "New partner negotiation closing next month." }
      ]
    }
  ],
  "footer": { "text": "Confidential", "show_page_numbers": true }
}
```

### Field reference

| Field | Required | Notes |
|---|---|---|
| `title` | yes | Rendered as H1 at top of document. |
| `subtitle` | no | Rendered below title in muted grey. |
| `author`, `date` | no | Rendered in the meta line (dot-separated). |
| `sections[]` | yes (can be `[]`) | Rendered in order. |
| `sections[].heading` | no | Rendered as H2. |
| `sections[].body` | no | Markdown-lite: paragraphs, `**bold**`, `*italic*`, `` `code` ``, bullet lists with `- `. |
| `sections[].tables[]` | no | Each table has optional `caption`, required `headers` + `rows`, optional `totals` row (bold + double top-border). |
| `sections[].callouts[]` | no | `kind` ∈ {`info`, `warning`, `error`}. Max 2 per page per the `delivery-standards` skill. |
| `footer.text` | no | Centered footer text on every page. |
| `footer.show_page_numbers` | no (default true) | Page X/Y in bottom-right. |

## Stylesheet

`templates/default.css` defines the house style:

- Typography: Inter (fallback: system-ui/Helvetica). H1 22pt, H2 16pt, H3 13pt, line-height 1.55.
- Margins: 2.5 cm top/bottom, 2 cm left/right (US Letter).
- Palette: warm-grey neutrals (`#f8f6f0`, `#fafafa`, `#e5e5e5`). House accents (`#E85D04` orange, `#D29922` gold, `#dc2626` error) used sparingly — top rule + one H2 underline or one callout per page.
- Tables: 1px neutral borders, header row warm-filled, zebra rows, totals row bold + double top-border.
- Page: numbered footer, optional footer text centered, 9pt muted grey.

Edit `templates/default.css` if you need to tune the house style globally. Do not branch it per-case — branch the input tree instead.

## Examples

### Minimal

```bash
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/quick.pdf --data '{"title":"Hello","sections":[{"heading":"Intro","body":"First paragraph."}]}'
```

### Report with table + callout

```bash
cat > /tmp/r.json <<'EOF'
{
  "title": "Weekly Ops Summary",
  "date": "2026-04-20",
  "sections": [
    { "heading": "Overview", "body": "All systems green this week." },
    { "heading": "Incidents", "tables": [
      { "headers": ["Time", "Severity", "Status"],
        "rows": [["Mon 14:00","Low","Resolved"], ["Wed 09:00","Medium","Resolved"]] }
    ]},
    { "heading": "Watch-list", "callouts": [
      { "kind": "warning", "body": "Disk usage trending up — action next week." }
    ]}
  ],
  "footer": { "show_page_numbers": true, "text": "Internal" }
}
EOF
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/pdf-generator/summary.pdf --data @/tmp/r.json
```
