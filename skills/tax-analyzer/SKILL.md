---
name: tax-analyzer
description: Analyze bank statements and generate IRS-ready tax summaries with transaction categorization, flag analysis, and Schedule C data.
metadata:
  {
    "openclaw":
      {
        "emoji": "📊",
        "requires": { "bins": ["python3", "pdftotext", "tesseract"] },
      },
  }
---

# Tax Analyzer

Analyze bank statement PDFs/images and generate comprehensive IRS-ready tax summaries. Uses AI-powered transaction categorization with the full CPA prompt and IRS tax categories.

## Quick Start

```bash
# Analyze a single bank statement PDF
{baseDir}/scripts/analyze.sh /path/to/statement.pdf --out /tmp/tax-report.md

# Analyze multiple statements
{baseDir}/scripts/analyze.sh /path/to/statements/ --out /tmp/tax-report.md

# Analyze with specific tax year
{baseDir}/scripts/analyze.sh /path/to/statements/ --year 2025 --out /tmp/tax-report.md
```

## Workflow

The tax analyzer follows a systematic 5-step CPA process:

1. **Document Ingestion** - Reads bank statement PDFs/images from workspace or uploaded files
2. **Data Extraction** - Extracts all transactions using OCR (Tesseract) and PDF text extraction (pdftotext)
3. **Transaction Categorization** - Classifies each transaction into IRS-compliant categories
4. **Flag Analysis** - Three-tier review system (Red/Yellow/Green flags)
5. **Report Generation** - Produces a complete Markdown report with JSON data export

## Usage

### Analyze Bank Statement PDFs
```bash
# Single PDF
{baseDir}/scripts/analyze.sh statement-jan.pdf --out /tmp/report.md

# Directory of PDFs
{baseDir}/scripts/analyze.sh ~/workspace/statements/ --out /tmp/report.md

# With options
{baseDir}/scripts/analyze.sh ~/workspace/statements/ --year 2025 --business "Acme LLC" --out /tmp/report.md
```

### Analyze Bank Statement Images
```bash
# Single image (will OCR first)
{baseDir}/scripts/analyze.sh scan.png --out /tmp/report.md

# Multiple images
{baseDir}/scripts/analyze.sh ~/workspace/scans/ --out /tmp/report.md
```

## Options

| Flag | Description | Default |
|------|-------------|---------|
| `--out` | Output file path for the report | Required |
| `--year` | Tax year for the analysis | Current year |
| `--business` | Business name override | Auto-detected |
| `--format` | Output format: md, json, both | `both` |
| `--lang` | OCR language: eng, spa, eng+spa | `eng` |

## IRS Tax Categories

The analyzer uses comprehensive IRS-approved categories:

### Income Categories
- Sales
- W-2 Wages and Salary
- 1099-NEC Self-Employment Income
- 1099-MISC Miscellaneous Income
- 1099-K Payment Processor Income
- Rental Income, Investment Income, Retirement Income

### Business Expense Categories (Schedule C)
- Advertising (Line 8)
- Car and Truck Expenses (Line 9)
- Contract Labor (Line 11)
- Insurance (Line 15)
- Legal and Professional Services (Line 17)
- Office Expense (Line 18)
- Rent or Lease (Lines 20a/20b)
- Supplies (Line 22)
- Travel (Line 24a)
- Business Meals (Line 24b, 50% deductible)
- Utilities (Line 25)
- Home Office Expenses
- Bank and Credit Card Fees
- Software and Technology
- Professional Development and Training
- And 20+ more categories

### Cost of Sales (COGS)
- Items purchased for resale
- Materials & supplies for production
- Small tools for production
- Equipment purchases > $500
- Payroll for production

### Flag Analysis System

| Flag | Meaning | Examples |
|------|---------|---------|
| Red | Audit risk items | Commingling funds, large unclassified debits, transcription errors |
| Yellow | Needs client review | Ambiguous insurance, missing W-9s, Amazon purchases |
| Green | Tax saving opportunities | Missing home office deduction, no retirement contributions |

## Output Format

The analyzer produces:
1. **Markdown Report** - Full IRS-ready tax summary with tables
2. **JSON Data Block** - Structured data for exports and integrations

### Report Sections
- Executive Summary (income, debits, deductible expenses, net profit)
- Income Analysis (by source, monthly breakdown, ending balances)
- Expense Breakdown (COGS, deductible, non-deductible, unclassified)
- Flag Analysis (red/yellow/green with recommendations)
- Tax Preparation Data (Schedule C line items, quarterly estimates)
- Professional Recommendations

## Reference files

- `{baseDir}/references/TAX_ANALYZER_PROMPT.md`: the full CPA analysis prompt. Read it before analysing.
- `{baseDir}/references/TAX_CATEGORIES.md`: the complete IRS category reference.

### Typical workflow
1. The owner uploads bank statement PDFs or images to the workspace or sends them in chat.
2. Read `TAX_ANALYZER_PROMPT.md` for the analysis framework.
3. Extract the text with `{baseDir}/scripts/analyze.sh`.
4. Categorise every transaction using `TAX_CATEGORIES.md`.
5. Write the full report and save it in the workspace.

## Notes

- Works best with clear, high-resolution bank statement PDFs
- For scanned/image statements, 300 DPI minimum recommended
- The prompt template supports both English and Spanish content
- All categorization follows TY24 IRS guidelines
- Results can be exported to Excel using the excel-generator skill (schedule-c template)
