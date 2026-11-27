#!/usr/bin/env python3
"""Render the data figures for the DIU Admission report.

Every number plotted here comes from docs/report/workspace/inputs/experimental_log.md.
Run:  python3 docs/report/workspace/scripts/make_figures.py
Out:  docs/report/workspace/figures/*.pdf  (+ .png for preview)
"""
from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "figures"
OUT.mkdir(parents=True, exist_ok=True)

# Validated categorical slots (dataviz reference palette, light mode). The first
# three clear the all-pairs CVD floors; never cycle, never invent a hue.
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"
GREY, INK, MUTED = "#9c9c9c", "#191919", "#666666"
SURFACE = "#ffffff"

plt.rcParams.update(
    {
        "font.family": "serif",
        "font.serif": ["DejaVu Serif"],
        "font.size": 9,
        "axes.edgecolor": "#cccccc",
        "axes.labelcolor": INK,
        "text.color": INK,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "figure.facecolor": SURFACE,
        "savefig.facecolor": SURFACE,
        "savefig.bbox": "tight",
    }
)


def save(fig, name: str) -> None:
    fig.savefig(OUT / f"{name}.pdf")
    fig.savefig(OUT / f"{name}.png", dpi=200)
    plt.close(fig)
    print("wrote", name)


# ---------------------------------------------------------------------------
# Figure 3.5 — project Gantt chart (18 weeks, one semester)
# ---------------------------------------------------------------------------
def gantt() -> None:
    # (task, start week, duration, milestone?)
    tasks = [
        ("Requirement study and process modelling", 1, 3),
        ("System and database design", 2, 3),
        ("Question bank and approval workflow", 4, 3),
        ("Exam engine (paper build, autosave, scoring)", 5, 4),
        ("Integrity engine and proctoring detectors", 7, 4),
        ("Live console and analytics", 9, 3),
        ("Scheduled result release and notifications", 11, 2),
        ("Automated tests, E2E and load testing", 6, 7),
        ("Deployment, hardening and monitoring", 13, 3),
        ("Documentation and defence preparation", 15, 3),
    ]
    fig, ax = plt.subplots(figsize=(6.5, 3.4))
    for i, (name, start, dur) in enumerate(tasks):
        y = len(tasks) - i
        ax.barh(y, dur, left=start - 0.5, height=0.55, color=BLUE, alpha=0.92, zorder=3)
    ax.set_yticks([len(tasks) - i for i in range(len(tasks))])
    ax.set_yticklabels([t[0] for t in tasks], fontsize=7.5)
    ax.set_xlim(0.5, 18.5)
    ax.set_xticks(range(1, 19, 2))
    ax.set_xlabel("Project week (September – December 2026)")
    ax.grid(axis="x", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax.set_axisbelow(True)
    for spine in ("left", "bottom"):
        ax.spines[spine].set_visible(False)
    ax.tick_params(axis="y", length=0)
    save(fig, "gantt")


# ---------------------------------------------------------------------------
# Figure 5.5 — test results by package
# ---------------------------------------------------------------------------
def test_results() -> None:
    pkgs = [
        ("domain", 277),
        ("candidate", 80),
        ("api (unit)", 37),
        ("ui", 23),
        ("console", 22),
        ("api-client", 15),
        ("schemas", 7),
        ("email", 7),
        ("api (integration)", 120),
    ]
    names = [p[0] for p in pkgs]
    vals = [p[1] for p in pkgs]
    colors = [BLUE] * 8 + [ORANGE]

    fig, ax = plt.subplots(figsize=(6.2, 3.2))
    bars = ax.barh(range(len(names)), vals, height=0.62, color=colors, zorder=3)
    for b, v in zip(bars, vals):
        ax.text(v + 4, b.get_y() + b.get_height() / 2, str(v), va="center", fontsize=7.5, color=INK)
    ax.set_yticks(range(len(names)))
    ax.set_yticklabels(names, fontsize=8)
    ax.invert_yaxis()
    ax.set_xlim(0, 310)
    ax.set_xlabel("Automated tests (all passing, 0 failures)")
    ax.grid(axis="x", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax.set_axisbelow(True)
    for spine in ("left", "bottom"):
        ax.spines[spine].set_visible(False)
    ax.tick_params(axis="y", length=0)

    # Direct labels carry identity, so the legend is a plain annotation pair.
    ax.text(0.99, 0.04, "blue: unit suites   orange: integration suite",
            transform=ax.transAxes, ha="right", fontsize=7, color=MUTED)
    save(fig, "test-results")


# ---------------------------------------------------------------------------
# Figure 5.6 — k6 load-test latency across the four runs
# ---------------------------------------------------------------------------
def load_test() -> None:
    runs = ["Run 1\nbaseline", "Run 2\nrow locks", "Run 3\nValkey", "Run 4\npool 20"]
    question = [451, 812, 486, 166]
    autosave = [29, 227, 26, 25]
    submit = [None, 894, 74, 96]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(6.6, 2.9), gridspec_kw={"width_ratios": [1.15, 1]})

    x = range(len(runs))
    ax1.plot(x, question, marker="o", markersize=6, linewidth=2, color=BLUE, label="Question fetch p95")
    ax1.plot(x, autosave, marker="s", markersize=5, linewidth=2, color=ORANGE, label="Autosave p95")
    ax1.set_xticks(list(x))
    ax1.set_xticklabels(runs, fontsize=6.8)
    ax1.set_ylabel("milliseconds")
    ax1.set_title("Per-request p95 latency", fontsize=8.5, color=INK)
    ax1.grid(axis="y", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax1.set_axisbelow(True)
    ax1.set_ylim(0, 950)
    # Direct labels on the last point of each series (selective, never every point).
    ax1.annotate("166 ms", (3, 166), textcoords="offset points", xytext=(6, -10), fontsize=7, color=BLUE)
    ax1.annotate("25 ms", (3, 25), textcoords="offset points", xytext=(6, 4), fontsize=7, color=ORANGE)
    ax1.legend(fontsize=7, frameon=False, loc="upper right")

    start = [6.2, 39.5, 7.7, 4.2]
    bars = ax2.bar(x, start, width=0.55, color=AQUA, zorder=3)
    for b, v in zip(bars, start):
        ax2.text(b.get_x() + b.get_width() / 2, v + 1.2, f"{v} s", ha="center", fontsize=7, color=INK)
    ax2.set_xticks(list(x))
    ax2.set_xticklabels(runs, fontsize=7)
    ax2.set_ylabel("seconds")
    ax2.set_title("Exam-start p95, 500 candidates at once", fontsize=8.5, color=INK)
    ax2.grid(axis="y", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax2.set_axisbelow(True)
    ax2.set_ylim(0, 46)

    fig.tight_layout()
    save(fig, "load-test")


# ---------------------------------------------------------------------------
# Figure 5.7 — analytics and recompute at 30,000 results
# ---------------------------------------------------------------------------
def scale_figures() -> None:
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(6.6, 2.8))

    labels = ["refresh_analytics\n(5 views)", "worst endpoint\np95", "target"]
    vals = [488, 7.1, 1000]
    colors = [ORANGE, BLUE, GREY]
    bars = ax1.bar(labels, vals, width=0.55, color=colors, zorder=3)
    for b, v in zip(bars, vals):
        ax1.text(b.get_x() + b.get_width() / 2, v + 25, f"{v:g} ms", ha="center", fontsize=7.5, color=INK)
    ax1.set_ylabel("milliseconds (log scale)")
    ax1.set_yscale("log")
    ax1.set_ylim(1, 3000)
    ax1.set_title("Analytics at 30,000 results", fontsize=8.5, color=INK)
    ax1.grid(axis="y", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax1.set_axisbelow(True)
    ax1.tick_params(axis="x", labelsize=7)

    runs = ["paged\n(prod limits)", "paged\ndefault heap", "paged\nheap 256 MB"]
    heap = [147, 371, 158]
    bars = ax2.bar(runs, heap, width=0.55, color=BLUE, zorder=3)
    for b, v in zip(bars, heap):
        ax2.text(b.get_x() + b.get_width() / 2, v + 12, f"{v} MB", ha="center", fontsize=7.5, color=INK)
    ax2.axhline(432, color=ORANGE, linewidth=1.6, linestyle="--", zorder=4)
    ax2.text(2.42, 442, "V8 heap limit 432 MB", ha="right", fontsize=7, color=ORANGE)
    ax2.set_ylabel("peak heap (MB)")
    ax2.set_ylim(0, 500)
    ax2.set_title("Recompute at 30,000 results", fontsize=8.5, color=INK)
    ax2.grid(axis="y", color="#e6e6e6", linewidth=0.8, zorder=0)
    ax2.set_axisbelow(True)
    ax2.tick_params(axis="x", labelsize=7)

    fig.tight_layout()
    save(fig, "scale-benchmarks")


# ---------------------------------------------------------------------------
# Figure 2.1 — the examination pipeline as a flow (identity: stages, not series)
# ---------------------------------------------------------------------------
def pipeline() -> None:
    stages = [
        "Question\nauthoring",
        "Department\nHead review",
        "Dean\napproval",
        "Question\nbank",
        "Paper\nassembly",
        "Exam\nsession",
        "Server\nscoring",
        "Scheduled\nrelease",
    ]
    fig, ax = plt.subplots(figsize=(6.8, 1.55))
    ax.set_xlim(0, len(stages) * 1.0)
    ax.set_ylim(0, 1)
    ax.axis("off")
    for i, s in enumerate(stages):
        x = i * 1.0 + 0.04
        face = AQUA if i < 4 else BLUE
        ax.add_patch(Rectangle((x, 0.36), 0.92, 0.34, facecolor=face, edgecolor="none",
                               alpha=0.14 if i < 4 else 0.16, zorder=2))
        ax.add_patch(Rectangle((x, 0.36), 0.92, 0.34, facecolor="none", edgecolor=face, linewidth=1.1, zorder=3))
        ax.text(x + 0.46, 0.53, s, ha="center", va="center", fontsize=7.2, color=INK, zorder=4)
        if i < len(stages) - 1:
            ax.annotate("", xy=(x + 1.0, 0.53), xytext=(x + 0.94, 0.53),
                        arrowprops=dict(arrowstyle="-|>", color=MUTED, linewidth=1.0), zorder=4)
    ax.text(0.02, 0.14, "Governance: only an approved question can be served", fontsize=7, color=AQUA)
    ax.text(4.05, 0.14, "Authority: the server owns paper, clock, score, risk and penalty", fontsize=7, color=BLUE)
    save(fig, "pipeline")


if __name__ == "__main__":
    gantt()
    test_results()
    load_test()
    scale_figures()
    pipeline()
    meta = {
        "figure_ids": ["gantt", "test-results", "load-test", "scale-benchmarks", "pipeline"],
        "captions": {
            "gantt": "Project schedule across the eighteen weeks of the semester.",
            "test-results": "Automated test results by package: 468 unit tests and 120 integration tests, none failing.",
            "load-test": "k6 load test with 500 candidates starting in the same second, before and after the two hot-path fixes.",
            "scale-benchmarks": "Analytics latency and recompute heap at 30,000 results.",
            "pipeline": "The governance and authority split of the examination pipeline.",
        },
    }
    (OUT / "captions.json").write_text(json.dumps(meta, indent=2) + "\n")
    print("wrote captions.json")