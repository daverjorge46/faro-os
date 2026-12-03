#!/usr/bin/env bash
# tax-analyzer/scripts/analyze.sh
# Extract text from bank statement PDFs/images and prepare for AI analysis.
#
# Usage:
#   analyze.sh <input_path> --out <output_path> [--year YYYY] [--business NAME] [--format md|json|both] [--lang eng|spa]
#
# Input can be a single PDF/image file or a directory containing multiple files.
# Outputs extracted text and a file manifest for the AI agent to analyze.

set -euo pipefail

# ── Defaults ─────────────────────────────────────────────────────────
OUTPUT=""
TAX_YEAR=$(date +%Y)
BUSINESS_NAME=""
FORMAT="both"
LANG="eng"
INPUT_PATH=""

# ── Parse args ───────────────────────────────────────────────────────
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)      OUTPUT="$2";        shift 2 ;;
    --year)     TAX_YEAR="$2";      shift 2 ;;
    --business) BUSINESS_NAME="$2"; shift 2 ;;
    --format)   FORMAT="$2";        shift 2 ;;
    --lang)     LANG="$2";          shift 2 ;;
    -*)         echo "Unknown flag: $1" >&2; exit 1 ;;
    *)          INPUT_PATH="$1";    shift ;;
  esac
done

if [[ -z "$INPUT_PATH" ]]; then
  echo "Usage: analyze.sh <input_path> --out <output_path> [--year YYYY] [--business NAME]" >&2
  exit 1
fi

if [[ -z "$OUTPUT" ]]; then
  echo "Error: --out is required" >&2
  exit 1
fi

# ── Collect input files ──────────────────────────────────────────────
TMPDIR=$(mktemp -d /tmp/tax-analyzer-XXXXXX)
trap "rm -rf $TMPDIR" EXIT

FILES=()
if [[ -d "$INPUT_PATH" ]]; then
  while IFS= read -r -d '' f; do
    FILES+=("$f")
  done < <(find "$INPUT_PATH" -maxdepth 2 -type f \( -iname '*.pdf' -o -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.tiff' -o -iname '*.tif' -o -iname '*.webp' \) -print0 | sort -z)
else
  FILES=("$INPUT_PATH")
fi

if [[ ${#FILES[@]} -eq 0 ]]; then
  echo "Error: No PDF or image files found at $INPUT_PATH" >&2
  exit 1
fi

echo "=== Tax Analyzer ==="
echo "Files found: ${#FILES[@]}"
echo "Tax Year: $TAX_YEAR"
echo "Output: $OUTPUT"
echo ""

# ── Extract text from each file ──────────────────────────────────────
EXTRACTED_DIR="$TMPDIR/extracted"
mkdir -p "$EXTRACTED_DIR"
FILE_LIST=""
EXTRACT_COUNT=0

for f in "${FILES[@]}"; do
  fname=$(basename "$f")
  ext="${fname##*.}"
  ext_lower=$(echo "$ext" | tr '[:upper:]' '[:lower:]')
  out_txt="$EXTRACTED_DIR/${fname%.*}.txt"

  echo "Processing: $fname"

  case "$ext_lower" in
    pdf)
      # Try pdftotext first (works for digital PDFs)
      if pdftotext -layout "$f" "$out_txt" 2>/dev/null && [[ -s "$out_txt" ]]; then
        # Check if meaningful text was extracted (not just whitespace)
        CHAR_COUNT=$(wc -c < "$out_txt" | tr -d ' ')
        if [[ "$CHAR_COUNT" -lt 100 ]]; then
          echo "  pdftotext returned minimal text, falling back to OCR..."
          # Convert PDF pages to images, then OCR
          pdftoppm -r 300 -png "$f" "$TMPDIR/page"
          > "$out_txt"  # clear
          for img in "$TMPDIR"/page-*.png; do
            [[ -f "$img" ]] || continue
            tesseract "$img" "$TMPDIR/ocr_out" -l "$LANG" --psm 3 2>/dev/null
            cat "$TMPDIR/ocr_out.txt" >> "$out_txt"
            echo "" >> "$out_txt"
            rm -f "$img" "$TMPDIR/ocr_out.txt"
          done
        else
          echo "  Extracted via pdftotext ($CHAR_COUNT chars)"
        fi
      else
        echo "  pdftotext failed, using OCR..."
        pdftoppm -r 300 -png "$f" "$TMPDIR/page"
        > "$out_txt"
        for img in "$TMPDIR"/page-*.png; do
          [[ -f "$img" ]] || continue
          tesseract "$img" "$TMPDIR/ocr_out" -l "$LANG" --psm 3 2>/dev/null
          cat "$TMPDIR/ocr_out.txt" >> "$out_txt"
          echo "" >> "$out_txt"
          rm -f "$img" "$TMPDIR/ocr_out.txt"
        done
      fi
      ;;
    png|jpg|jpeg|tiff|tif|webp)
      # Direct OCR on image
      tesseract "$f" "${out_txt%.txt}" -l "$LANG" --psm 3 2>/dev/null
      echo "  Extracted via OCR"
      ;;
    *)
      echo "  Skipping unsupported format: $ext_lower" >&2
      continue
      ;;
  esac

  if [[ -s "$out_txt" ]]; then
    EXTRACT_COUNT=$((EXTRACT_COUNT + 1))
    FILE_LIST="${FILE_LIST}- ${fname}\n"
  else
    echo "  Warning: No text extracted from $fname" >&2
  fi
done

echo ""
echo "Successfully extracted text from $EXTRACT_COUNT/${#FILES[@]} files"

# ── Combine all extracted text ───────────────────────────────────────
COMBINED="$TMPDIR/combined.txt"
{
  echo "# Extracted Bank Statement Text"
  echo "# Tax Year: $TAX_YEAR"
  echo "# Date: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "# Files processed: $EXTRACT_COUNT"
  if [[ -n "$BUSINESS_NAME" ]]; then
    echo "# Business: $BUSINESS_NAME"
  fi
  echo ""
  echo "---"
  echo ""

  for txt in "$EXTRACTED_DIR"/*.txt; do
    [[ -f "$txt" ]] || continue
    fname=$(basename "$txt" .txt)
    echo "## Source: $fname"
    echo ""
    cat "$txt"
    echo ""
    echo "---"
    echo ""
  done
} > "$COMBINED"

# ── Generate output ──────────────────────────────────────────────────
CURRENT_DATE=$(date '+%B %d, %Y')

# Write the extracted text + metadata to the output path
{
  echo "# Bank Statement Analysis - Extracted Data"
  echo ""
  echo "**Analysis Date:** $CURRENT_DATE"
  echo "**Tax Year:** $TAX_YEAR"
  if [[ -n "$BUSINESS_NAME" ]]; then
    echo "**Business:** $BUSINESS_NAME"
  fi
  echo "**Files Processed:** $EXTRACT_COUNT"
  echo ""
  echo "## Files Analyzed"
  echo ""
  echo -e "$FILE_LIST"
  echo ""
  echo "## Extracted Transaction Data"
  echo ""
  echo "The following text was extracted from the bank statement files."
  echo "Use this data with the references/TAX_ANALYZER_PROMPT.md template to generate the full IRS-ready tax summary."
  echo ""
  cat "$COMBINED"
} > "$OUTPUT"

echo ""
echo "=== Analysis Complete ==="
echo "Output written to: $OUTPUT"
echo "Total chars extracted: $(wc -c < "$COMBINED" | tr -d ' ')"
echo ""
echo "Next steps:"
echo "  1. Read the extracted data from $OUTPUT"
echo "  2. Apply the references/TAX_ANALYZER_PROMPT.md prompt with this data"
echo "  3. Generate the full IRS-ready tax summary report"
echo "  4. Save results to the taxes-dashboard app database"
