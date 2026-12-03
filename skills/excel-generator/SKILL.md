---
name: excel-generator
description: Render a structured sheets tree to a polished XLSX with unconditional house styling (bold headers, zebra rows, freeze pane, per-column formats).
homepage: https://openpyxl.readthedocs.io
metadata:
  {
    "openclaw":
      {
        "emoji": "📊",
        "requires": { "bins": ["python3"] },
      },
  }
---

# Excel Generator

Render a structured sheets tree to a professional XLSX. Styling is applied unconditionally — the agent picks **what** to show; this skill handles the formatting. **Read the `delivery-standards` skill before generating.**

## Usage

```bash
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/excel-generator/q1.xlsx --data @sales.json
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/excel-generator/q1.xlsx --data '{"sheets":[...]}'
```

Only `--out` and `--data` are required. Any `--template` flag is ignored (single house style).

**CRITICAL — chat rendering:** always write under `$OPENCLAW_STATE_DIR/media/excel-generator/<file>.xlsx` (NOT `/tmp/`), then on the same reply emit a `MEDIA:` token so the chat UI renders an inline attachment chip:

```
[Workbook](MEDIA:$OPENCLAW_STATE_DIR/media/excel-generator/<file>.xlsx)
```

Without the `MEDIA:` token (or if you write to `/tmp/`), the user will see only the file name as text — the inline open-file button will not appear.

## Input contract

```json
{
  "filename": "sales-q1.xlsx",
  "sheets": [
    {
      "name": "Revenue by Region",
      "headers": ["Region", "Q1 2026", "YoY"],
      "rows": [
        ["EU", 450000, 0.12],
        ["US", 380000, 0.08]
      ],
      "column_formats": {
        "Q1 2026": "currency_eur",
        "YoY":     "percent"
      },
      "totals": { "label": "Total", "values": [830000, 0.10] }
    }
  ]
}
```

### Field reference

| Field | Notes |
|---|---|
| `sheets[]` | At least one required. Each sheet becomes a worksheet. |
| `sheets[].name` | Sheet tab name (≤31 chars; `[]:*?/\` stripped). Never `Sheet1`. |
| `sheets[].headers` | Column header row (bold, frozen, warm-neutral fill). |
| `sheets[].rows` | Data rows (zebra fill on odd rows). |
| `sheets[].column_formats` | Maps header name → format key. See below. |
| `sheets[].totals` | Optional. `label` goes in column A; `values` fill remaining columns. Rendered bold + double top-border. |

### Supported `column_formats`

| Key | Output |
|---|---|
| `currency_eur` | `€#,##0.00` |
| `currency_usd` | `$#,##0.00` |
| `percent` | `0.0%` (pass raw fraction: `0.12` → `12.0%`) |
| `date` | `yyyy-mm-dd` |
| `integer` | `#,##0` |
| `decimal` | `#,##0.00` |

## House style (applied unconditionally)

- Header row: Inter 11pt bold, fill `#f8f6f0`, bottom border `#d4d4d4`.
- Data rows: Inter 10pt, alternating fill `#ffffff` / `#fafafa`.
- Totals row: bold + fill `#f0efe8` + double black top-border.
- Freeze pane: row 2 (headers always visible on scroll).
- Column widths: auto-fit, capped at 40 chars.
- Tab colour: Gold `#D29922`.

If you need a different visual treatment, change `scripts/generate.sh` — do not add a per-case branch.

## Examples

### Single-sheet revenue summary

```bash
cat > /tmp/rev.json <<'EOF'
{ "sheets": [{
  "name": "Revenue",
  "headers": ["Region", "Amount", "Share"],
  "rows": [["EU", 450000, 0.54], ["US", 380000, 0.46]],
  "column_formats": { "Amount": "currency_eur", "Share": "percent" },
  "totals": { "label": "Total", "values": [830000, 1.0] }
}]}
EOF
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/excel-generator/rev.xlsx --data @/tmp/rev.json
```

### Multi-sheet workbook

Pass multiple objects in `sheets` — each becomes a separate worksheet with the same house styling.
