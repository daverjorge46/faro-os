# Default skills

Every Faro OS hands these skills to its agent from the first start, with or without a brain repository. A skill with the same name in the brain's `agent-skills/` replaces the default one.

| Skill | What it does | Needs |
|---|---|---|
| `delivery-standards` | The quality bar for every document, sheet, email or reply. | — |
| `pdf-generator` | Polished PDFs from a structured outline. | WeasyPrint (installed) |
| `doc-generator` | Word documents with native styles. | python-docx (installed) |
| `excel-generator` | Spreadsheets with headers, banding, frozen panes and formats. | openpyxl (installed) |
| `tax-analyzer` | Categorises bank statements into IRS-ready summaries (Schedule C). | pdftotext, Tesseract (installed) |
| `youtube-channel` | Reads YouTube Analytics and organises your own channel; writes only with your approval. | Your own Google OAuth client and refresh token in the engine's environment (`YOUTUBE_OAUTH_*`) |

Faro also builds in `faro-chat`, `faro-cloud`, `faro-phone` and the brain skill itself (see `core/src/brain.ts`).
