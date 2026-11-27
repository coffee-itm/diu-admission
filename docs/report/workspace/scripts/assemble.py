#!/usr/bin/env python3
"""Assemble the report: template + chapters + references -> build/paper.tex."""
import pathlib, sys

ws = pathlib.Path(__file__).resolve().parent.parent
tpl = (ws / "inputs/template.tex").read_text()
chapters = "\n\n".join((ws / f"chapters/ch{i}.tex").read_text() for i in range(1, 7))
refs = (ws / "chapters/references.tex").read_text()
out = tpl.replace("%%CHAPTERS%%", chapters).replace("%%REFERENCES%%", refs)
(ws / "build/paper.tex").write_text(out)
print(f"assemble: {len(out)} bytes -> {ws / 'build/paper.tex'}")
