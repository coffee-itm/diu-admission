# DIU Admission — final-year project report

Deliverables for *DIU Admission: A Centralized Aptitude Examination and Proctoring Platform for Daffodil
International University*.

| File | What it is |
|---|---|
| `paper.pdf` | Compiled report, A4, 96 pages, 0 LaTeX errors. |
| `paper.tex` | Complete LaTeX source (self-contained apart from `figures/`). |
| `paper.docx` | Word version (pandoc), 58 figures, 31 tables. |
| `provenance.json` | Build hashes, counts and the docx pipeline note. |

## Rebuilding

```sh
cd ..                      # workspace/
python3 scripts/assemble.py           # template.tex + chapters/*.tex -> build/paper.tex
cd build
pdflatex -interaction=nonstopmode paper.tex   # x3, for TOC/LoF/LoT
```

Word version — figure references must be rewritten first, because pandoc cannot embed PDFs:

```sh
sed 's#\(figures/[a-z0-9-]*\)\.pdf#\1.png#g; s#figures/shots/#figures/docx/#g' \
    paper.tex > docx-src.tex
pandoc docx-src.tex -o paper.docx --resource-path=.:figures
```

`figures/docx/` is a docx-only copy of the screenshots downscaled to 1400 px; `figures/*.png` are the
diagram rasterisations. Nothing in `paper.tex`/`paper.pdf` uses them.

## Structure

Frontmatter i–xii (title, approval, acknowledgement, dedication, abstract, contents, lists,
abbreviations) · Chapters 1–6 · References (APA-7, 35 entries) · Appendix A. Every page carries
`©Daffodil International University`.

## Not measured

Stated as unmeasured in the report itself, not estimated: the two-thousand-candidate deadline
submission test, Safe Exam Browser lab rollout, and SMS notification.
