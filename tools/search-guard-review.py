#!/usr/bin/env python3
"""Summarize search-guard blocked-event log and record a review snapshot.

Usage:
  python3 tools/search-guard-review.py            # print metrics
  python3 tools/search-guard-review.py --record   # append snapshot to docs/search-guard-decisions.md
"""
import json, os, sys, datetime

HOME = os.path.expanduser("~")
LOG = os.path.join(HOME, ".optmem", "search-guard", "events.jsonl")
DOC = os.path.join(os.path.dirname(__file__), "..", "docs", "search-guard-decisions.md")

def load_events():
    if not os.path.exists(LOG):
        return []
    out = []
    for line in open(LOG):
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out

def metrics(events):
    total = len(events)
    by_kind = {}
    for e in events:
        by_kind[e.get("kind", "?")] = by_kind.get(e.get("kind", "?"), 0) + 1
    # "real error rate" proxy: false positives are entries removed in review;
    # we can't know from current log, so report blocked counts + kind split.
    return total, by_kind

def main():
    events = load_events()
    total, by_kind = metrics(events)
    print(f"total blocked events: {total}")
    for k, v in sorted(by_kind.items()):
        print(f"  {k}: {v}")
    if "--record" in sys.argv:
        ts = datetime.datetime.now(datetime.timezone.utc).isoformat()
        os.makedirs(os.path.dirname(DOC), exist_ok=True)
        if not os.path.exists(DOC):
            with open(DOC, "w") as f:
                f.write("# Search-Guard Review Decisions\n\n")
                f.write("Changelog of reviewed search-guard log entries. True positives intentionally kept are listed so they are not accidentally reverted.\n\n")
        with open(DOC, "a") as f:
            f.write(f"## Review {ts}\n\n")
            f.write(f"- Blocked events in log: {total}\n")
            for k, v in sorted(by_kind.items()):
                f.write(f"  - {k}: {v}\n")
            f.write("\n")
        print(f"recorded snapshot to {DOC}")

if __name__ == "__main__":
    main()