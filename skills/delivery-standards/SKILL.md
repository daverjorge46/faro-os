---
name: delivery-standards
description: The quality bar every deliverable must clear (PDF, XLSX, DOCX, email, chat reply). Read before generating any document with pdf-generator, excel-generator or doc-generator, and run its self-check before sending.
---

# Delivery standards: the craft floor for every artifact

_This document is the standard every deliverable must clear before reaching the client. If an artifact would not make a capable professional proud to sign their name to it, rework it before sending._

---

## How to use this file

<how-to-use priority="CRITICAL">

- **Before** generating any file (PDF, XLSX, DOCX), build a structured content tree in your head first: title → sections → tables/callouts → footer. Then hand that tree to the renderer.
- **After** the renderer returns, run the self-check at the bottom of this file. If any item fails, rework before sending.
- **Standards are universal, not case-specific.** The rules below apply whether the client asks for an invoice, a report, a letter, a tax summary, a resume, or something you have not seen before. You do not need a template library to deliver oficio.
- **You build the tree. The renderer owns the pixels.** Do not try to hand-format pixels in markdown strings — let the renderer apply the house stylesheet.

</how-to-use>

---

## PDF output

<pdf-standards priority="CRITICAL">

Every PDF must have:

| Element | DO | DO NOT |
|---|---|---|
| Title page / header | Title + (if provided) subtitle, author, date. Semantic metadata set. | Ship a prose-wall with no visible title. |
| Sections | Numbered or labeled `H1` for top-level, `H2` for sub-sections, `H3` sparingly. Each section has a heading. | Nest `H4`+ or invent your own heading style. |
| Tables | Use tables for any comparable data (numbers, key-value pairs, timelines). Every table has a caption and a header row. Totals row in bold. | Write "The Q1 revenue was €450k, Q2 was €380k, Q3 was €470k" in prose when a 4-row table communicates it in a glance. |
| Call-outs | Use warning/info/error call-outs (accent left-border + tint) for critical points. Maximum 2 per page. | Overuse call-outs — they lose force if everything is highlighted. |
| Whitespace | Leave room to breathe — generous margins, line-height ~1.55. | Cram the page edge-to-edge. Dense text reads as cheap. |
| Pagination | Number every page in the footer. If a footer text is provided (e.g. "Confidential"), center it. | Leave pages unnumbered on multi-page documents. |
| Palette | Single sober neutral base (warm-grey + off-white). House accent (`#E85D04` orange or `#D29922` gold) used **at most twice per page** — typically a top rule + one heading underline or one call-out. | Rainbow-paint the document with raw Tailwind colours. Use 4 brand accents on the same page. |

### Never hand the client a wall of text

- BAD: A PDF with one title line and 12 paragraphs of prose.
- GOOD: Title → Executive Summary (3 short paragraphs) → Detailed Numbers (table) → Risks (call-out) → Appendix.
- WHY: A capable reader scans. Structure is how they scan. Prose-walls read as raw brain-dump, not finished work.

**Input contract for the `pdf-generator` skill:**

```json
{
  "title": "...",
  "subtitle": "...",
  "author": "...",
  "date": "YYYY-MM-DD",
  "sections": [
    { "heading": "...", "body": "markdown prose" },
    { "heading": "...", "tables": [{ "caption": "...", "headers": [...], "rows": [[...]], "totals": [...] }] },
    { "heading": "...", "callouts": [{ "kind": "warning|info|error", "body": "..." }] }
  ],
  "footer": { "show_page_numbers": true, "text": "..." }
}
```

You do not pass `--template`. There is one polished default. Your job is the tree.

</pdf-standards>

---

## Excel / XLSX output

<excel-standards priority="CRITICAL">

Every XLSX must have:

| Element | DO | DO NOT |
|---|---|---|
| Sheet names | Describe what the sheet contains in one short phrase ("Revenue by Region"). | Leave `Sheet1` or auto-generate numeric names. |
| Header row | Bold, filled background (warm neutral), frozen. | Plain unformatted text that blends with data rows. |
| Data rows | Alternating zebra fill (`#ffffff` / `#fafafa`) for readability on long sheets. | Leave all rows white — multi-row data becomes a visual blur. |
| Totals row | Bold + top double-border. | Mix totals into data rows with no distinction. |
| Column formats | Dates as `yyyy-mm-dd`, currency with symbol and thousand separators, percentages as `0.0%`, integers with thousand separators. | Leave raw numbers like `450000` in a "revenue" column when a formatted `€450,000` is obvious. |
| Column widths | Auto-fit, capped at ~40 chars so super-long entries do not blow out the sheet. | Leave columns at default width — long headers get truncated. |
| Freeze pane | Row 2 frozen so headers stay visible on scroll. | Skip freezing on any sheet with > 10 rows. |
| Tab colour | Subtle gold (`#D29922`) for branded feel. | Leave the default grey tab. |

**Input contract for the `excel-generator` skill:**

```json
{
  "filename": "...",
  "sheets": [{
    "name": "...",
    "headers": [...],
    "rows": [[...]],
    "column_formats": { "Revenue": "currency_eur", "YoY": "percent", "Date": "date" },
    "totals": { "label": "Total", "values": [...] }
  }]
}
```

Supported `column_formats`: `currency_eur`, `currency_usd`, `percent`, `date`, `integer`, `decimal`.

</excel-standards>

---

## Word / DOCX output

<docx-standards priority="CRITICAL">

Every DOCX must have:

| Element | DO | DO NOT |
|---|---|---|
| Headings | Use native Word styles: `Title`, `Heading 1`, `Heading 2`, `Heading 3`. | Simulate headings with large bold text — it breaks the navigation pane, TOC generation, and accessibility. |
| Lists | Use `List Bullet` / `List Number` styles. | Hand-type "- " or "1. " as plain paragraphs — Word cannot re-number or re-indent. |
| Tables | Use `Table Grid` style with real table objects. | Ship markdown-style pipe tables as plain text. |
| Font / spacing | Leave the theme default — documents inherit the user's Word theme when opened locally. | Hard-code a specific font or spacing that clashes with the user's corporate style. |
| TOC | If the document has more than 3 `Heading 1`s, include a TOC at the top. | Auto-TOC every document — overkill for short letters. |

**Input contract for the `doc-generator` skill:**

```json
{
  "filename": "...",
  "title": "...",
  "body": [
    { "kind": "heading", "level": 1, "text": "..." },
    { "kind": "paragraph", "text": "..." },
    { "kind": "bullet_list", "items": ["...", "..."] },
    { "kind": "table", "headers": [...], "rows": [[...]] }
  ]
}
```

</docx-standards>

---

## Chat messages

<chat-standards priority="HIGH">

| Situation | DO | DO NOT |
|---|---|---|
| More than 3 related points | Use structured markdown: bullets for enumerations, tables for comparable data, code blocks with language tags for code. | Ship a paragraph-wall. |
| Referencing code | Use `path/to/file.ts:42` format so the user can jump to the location. | Say "in the function near the top of the file". |
| Long explanations | Lead with the answer; details after. | Bury the answer in a preamble of reasoning. |
| Filler phrases | Jump straight to the answer. | Start with "Great question!", "I'd be happy to help!", or "That's a really interesting point!" |

</chat-standards>

---

## Code artifacts

<code-standards priority="HIGH">

| Rule | Example |
|---|---|
| Descriptive names over comments | `isSessionActive` > `// check if session active` + `flag` |
| No obvious comments | `// increment counter` above `i++` is noise. |
| Error handling only at system boundaries | Validate at user input / external API calls; trust internal code. |
| No dead code | Delete, do not comment out. Git remembers. |
| No feature flags for unborn features | Add the flag when the feature needs to be toggled, not "in case we need it later". |
| No placeholder scaffolding | Implement fully or do not ship the function. |

</code-standards>

---

## Email drafts

<email-standards priority="HIGH">

| Element | DO | DO NOT |
|---|---|---|
| Subject line | Action-oriented, under 70 chars. "Q1 proposal — review needed by Friday" | "Hello" / "Update" / "Re: your question" |
| Greeting | Name if known; otherwise "Hello," is fine. | "Dear Sir or Madam" (archaic) or no greeting at all. |
| Body | 1-3 short paragraphs maximum. Lead with the ask. | Walls of context with the ask buried at the bottom. |
| Call to action | One clear next step with a date. "Could you confirm by Thursday?" | Vague "let me know your thoughts when you can". |
| Signature | Name + role (if relevant). | Overlong signature blocks with quotes, logos, disclaimers. |

</email-standards>

---

## Self-check — 10 items

<self-check priority="CRITICAL">

Before you hand the artifact to the client, silently verify:

1. **Structure is visible.** A scanning reader can see the hierarchy without reading word-for-word.
2. **Tables for comparable data.** Nothing numeric is hiding inside prose.
3. **No wall of text.** Every section is broken into readable units.
4. **Palette is restrained.** Max 2 accent uses per page / tab / section.
5. **Native styles, not simulated.** DOCX uses `Heading 1`; XLSX uses bold + frozen header; PDF uses real `H1/H2` not visually-styled paragraphs.
6. **Titles are meaningful.** No "Sheet1", no "Untitled", no "Document 1".
7. **Totals are unambiguous.** Bold + separator. Reader knows what is a sum and what is a raw number.
8. **Dates and numbers are formatted.** No `2026-04-20T00:00:00.000Z` leaking through; no `450000` where `€450,000` was meant.
9. **Call to action is obvious** (for emails / chat responses). The client knows exactly what to do next.
10. **I would sign this.** If you would not put your professional reputation on it, rework it.

If any item fails, rework. Filler content to hit a word count is the worst failure mode — if you are uncertain what the client wants, **ask** before generating.

</self-check>
