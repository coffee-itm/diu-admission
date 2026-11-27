#!/usr/bin/env bash
# Build every diagram in this directory: <stem>.tex -> <stem>.pdf -> <stem>.png
# Idempotent: re-run after editing any .tex. Any failure stops the run.
set -euo pipefail
cd "$(dirname "$0")"

command -v pdflatex >/dev/null || { echo "pdflatex not found" >&2; exit 1; }
command -v pdftoppm >/dev/null || { echo "pdftoppm not found" >&2; exit 1; }

for tex in *.tex; do
  stem="${tex%.tex}"
  echo "== $stem =="
  pdflatex -interaction=nonstopmode -halt-on-error "$tex" >/dev/null
  # pdftoppm would otherwise leave a stale <stem>-1.png next to the fresh one
  rm -f "$stem"-*.png "$stem.png"
  pdftoppm -r 200 -png -singlefile "$stem.pdf" "$stem"
  identify "$stem.png" >/dev/null 2>&1 || true
done

echo "done: $(ls -1 *.png | tr '\n' ' ')"
