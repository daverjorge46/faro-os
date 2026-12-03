---
name: doc-generator
description: Render a structured body tree to a polished DOCX using native Word styles only — Title, Heading 1-3, List Bullet, Table Grid.
homepage: https://python-docx.readthedocs.io
metadata:
  {
    "openclaw":
      {
        "emoji": "📝",
        "requires": { "bins": ["python3"] },
      },
  }
---

# Doc Generator

Render a structured body tree to a professional DOCX. The skill uses **native Word styles only** — no manual font or spacing overrides. This means:

- Documents inherit the user's Word theme when opened locally (corporate styling flows through).
- TOC generation, navigation pane, and accessibility all work correctly.
- Changing the document theme in Word re-styles every heading consistently.

**Read the `delivery-standards` skill before generating.**

## Usage

```bash
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/doc-generator/proposal.docx --data @proposal.json
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/doc-generator/proposal.docx --data '{"title":"...","body":[...]}'
```

Only `--out` and `--data` are required. Any `--template` flag is ignored.

**CRITICAL — chat rendering:** always write under `$OPENCLAW_STATE_DIR/media/doc-generator/<file>.docx` (NOT `/tmp/`), then on the same reply emit a `MEDIA:` token so the chat UI renders an inline attachment chip:

```
[Proposal](MEDIA:$OPENCLAW_STATE_DIR/media/doc-generator/<file>.docx)
```

Without the `MEDIA:` token (or if you write to `/tmp/`), the user will see only the file name as text — the inline open-file button will not appear.

## Input contract

```json
{
  "filename": "proposal.docx",
  "title": "Partnership Proposal",
  "body": [
    { "kind": "heading",     "level": 1, "text": "Overview" },
    { "kind": "paragraph",   "text": "We propose a 6-month engagement starting Q2." },
    { "kind": "heading",     "level": 2, "text": "Scope" },
    { "kind": "bullet_list", "items": ["Design", "Implementation", "Training"] },
    { "kind": "table",
      "headers": ["Phase", "Timeline"],
      "rows":    [["Design", "2 weeks"], ["Build", "4 weeks"], ["Handoff", "1 week"]]
    }
  ]
}
```

### Body block kinds

| Kind | Fields | Renders as |
|---|---|---|
| `heading` | `level` (1-3), `text` | Native `Heading 1/2/3` style |
| `paragraph` | `text` | Default body paragraph |
| `bullet_list` | `items[]` | `List Bullet` style |
| `numbered_list` | `items[]` | `List Number` style |
| `table` | `headers[]`, `rows[][]` | `Table Grid` style, header row bold |

The top-level `title` is always rendered as the `Title` style (level 0).

Unknown `kind` values are skipped silently — better a partial document than a failed generation.

## Why native styles

Ship this way and Word's "Update TOC", "Navigation Pane", and "Styles Pane" all work out of the box. The same document opened with a corporate theme automatically adopts that theme's fonts, colours, and spacing. Manual font overrides break all of that.

## Examples

### Short letter

```bash
cat > /tmp/letter.json <<'EOF'
{
  "title": "Thank you",
  "body": [
    { "kind": "paragraph", "text": "Hello Maria," },
    { "kind": "paragraph", "text": "Thank you for meeting with us on Tuesday. We'd like to move forward with the proposal discussed." },
    { "kind": "heading", "level": 2, "text": "Next steps" },
    { "kind": "bullet_list", "items": ["Sign the SoW by Friday", "Kick-off call Monday 10am"] }
  ]
}
EOF
{baseDir}/scripts/generate.sh --out $OPENCLAW_STATE_DIR/media/doc-generator/letter.docx --data @/tmp/letter.json
```
