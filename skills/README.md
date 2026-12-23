# Default skills

Every Faro OS hands these skills to its agent from the first start, with or without a brain repository. A skill with the same name in the brain's `agent-skills/` replaces the default one.

| Skill | What it does | Needs |
|---|---|---|
| `delivery-standards` | The quality bar for every document, sheet, email or reply. | — |
| `pdf-generator` | Polished PDFs from a structured outline. | WeasyPrint (installed) |
| `doc-generator` | Word documents with native styles. | python-docx (installed) |
| `excel-generator` | Spreadsheets with headers, banding, frozen panes and formats. | openpyxl (installed) |
| `tax-analyzer` | Categorises bank statements into IRS-ready summaries (Schedule C). | pdftotext, Tesseract (installed) |
| `web-research` | Searches like a professional researcher: several searches, reads the pages, checks dates, gives sources. | Web search |
| `youtube-search` | Finds the right video, song or playlist (official uploads, quality, embeddable) and plays it. | Google connected, or the web |
| `children` | Talking, playing, teaching and telling stories with a child, safely. | — |
| `older-people` | Patience and clear speech, doing things for them, reminders, scam protection, family. | — |
| `youtube-channel` | Reads YouTube Analytics and organises your own channel; writes only with your approval. | Your own Google OAuth client and refresh token in the engine's environment (`YOUTUBE_OAUTH_*`) |

Faro also builds in `faro-chat`, `faro-screen` (the animated screen), `faro-cloud`, `faro-phone`, `faro-about` and the brain skill itself (see `core/src/brain.ts`).
