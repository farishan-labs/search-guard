#!/usr/bin/env python3
"""Triage helper for search-guard event logs.

Classifies each entry in events.jsonl as likely false-positive or genuine,
and can prune false positives in place.

Usage:
  triage-search-guard.py [--log PATH] [--apply] [--report]
"""
import argparse
import json
import re
import hashlib
from collections import Counter
from pathlib import Path

DEFAULT_LOG = Path.home() / ".optmem" / "search-guard" / "events.jsonl"

HEAVY_DIRS = ["node_modules", ".git", ".cache", "dist", "build", ".next", "target", "vendor", ".bun"]


def targets_heavy_dir(cmd):
    unquoted = re.sub(r"'[^']*'", " ", cmd)
    unquoted = re.sub(r'"(?:[^"\\]|\\.)*"', " ", unquoted)
    main = unquoted.split("|")[0]
    return any(re.search(r'(?:^|[\s/])' + re.escape(d) + r'(?:[\s/]|$)', main) for d in HEAVY_DIRS)


def classify(e):
    cmd = e.get("command", "")
    kind = e.get("kind")
    reasons = []
    fp = False
    # heavy: maxdepth-bounded -> false positive
    if kind == "heavy" and re.search(r"-maxdepth\s+\d+", cmd):
        fp = True
        reasons.append("maxdepth-bounded")
    # heavy: gitignore-aware without -u and not targeting heavy dir -> false positive
    if kind == "heavy" and re.search(r"\b(rg|fd|fdfind|ag)\b", cmd) and not re.search(r"-u\b|--unrestricted|--no-ignore", cmd):
        if not targets_heavy_dir(cmd):
            fp = True
            reasons.append("gitignore-aware")
    # indirection: only $HOME used
    if kind == "indirection":
        test = cmd.replace("${HOME}", "").replace("$HOME", "")
        if ".." not in test and "`" not in test and not re.search(r"\$\{", test) and not re.search(r"\$\(", test) and not re.search(r"\$[A-Z_][A-Za-z0-9_]*", test):
            fp = True
            reasons.append("home-only-indirection")
    # indirection: escaped dollar in a quoted pattern (e.g. grep '\$XXX') is not shell indirection
    if kind in ("indirection", "broad") and re.search(r"\\\$[A-Za-z_]", cmd):
        # only if no genuine broad root / unescaped indirection remains
        test = cmd.replace("\\$", "")
        if not re.search(r"(?:^|[\s/])(~|\$HOME|/Users|/home|/)(?:[\s'\"`]|$)", test):
            fp = True
            reasons.append("escaped-dollar")
    return fp, reasons


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=str(DEFAULT_LOG))
    ap.add_argument("--apply", action="store_true", help="remove false positives in place")
    ap.add_argument("--report", action="store_true", help="print summary report")
    args = ap.parse_args()
    log = Path(args.log)
    if not log.exists():
        print("no log file")
        return
    lines = [json.loads(l) for l in log.read_text().splitlines() if l.strip()]
    fp_lines = []
    genuine = []
    for e in lines:
        is_fp, reasons = classify(e)
        if is_fp:
            fp_lines.append((e, reasons))
        else:
            genuine.append(e)
    print(f"total={len(lines)} false_positives={len(fp_lines)} genuine={len(genuine)}")
    # counts by reason
    c = Counter()
    for e, rs in fp_lines:
        for r in rs:
            c[r] += 1
    for r, n in c.most_common():
        print(f"  {n:4} {r}")
    # kind distribution of genuine
    print("genuine by kind:", Counter(e.get("kind") for e in genuine))
    if args.apply:
        backup = log.with_suffix(".jsonl.bak")
        backup.write_text(log.read_text())
        with log.open("w") as f:
            for e in genuine:
                f.write(json.dumps(e) + "\n")
        print(f"applied: removed {len(fp_lines)}, backup -> {backup}")


if __name__ == "__main__":
    main()
