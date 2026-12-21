# Search-Guard Review Decisions

Changelog of reviewed search-guard log entries. True positives intentionally kept are stored outside the log in `~/.optmem/search-guard/decisions.jsonl` (one JSON object per line), each annotated with the guard gate(s) that blocked it. The event log (`events.jsonl`) is emptied after triage.

## Triage 2026-11-12

- Source events triaged: 262
- False positives removed: 17 (path components named like tools, e.g. `TREE`)
- True positives recorded: 245 (in decisions.jsonl)
- Event log now empty.

### Gate breakdown (grounded in core/search-guard.ts functions)

- `detectBroad`: 88
- `heavyRisk`: 189
- `hasIndirectionOrTraversal`: 3
- `isBroadRoot(tool-path)` (grep/glob tool broad path): 10

### True positives intentionally kept (do not revert)

- Unbounded recursive searches from broad roots (`~`, `~/dev`, `/`, `/home`, `/Users`) without `--exclude`/`-maxdepth`: blocked by `detectBroad`/`heavyRisk`.
- `grep`/`glob` tool calls targeting broad roots: blocked by `isBroadRoot`.
- Path traversal (`..`) and shell indirection (`$`, backticks) in search commands: blocked by `hasIndirectionOrTraversal`.

### False positives fixed

- Path components named like tools (e.g. `TREE`) no longer treated as recursive search tools (`segmentCommandNames` in core/search-guard.ts).
- 17 log entries removed as false positives after this fix.
## Review 2026-11-22T13:11:49.598167+00:00

- Blocked events in log: 322
  - broad: 156
  - heavy: 165
  - indirection: 1

## Triage 2026-12-16

- Source events triaged: 451
- False positives removed: 5 (4 rg gitignore-aware over-match via `targetsHeavyDir`; 1 escaped-dollar indirection)
- True positives recorded: 446 (in decisions.jsonl)
- Event log now empty.

### Gate breakdown (grounded in core/search-guard.ts functions)

- `detectBroad`: 76
- `heavyRisk`: 384
- `hasIndirectionOrTraversal`: 3
- `isBroadRoot(tool-path)` (grep/glob/find tool broad path): 30

### False positives fixed

- `targetsHeavyDir` no longer counts heavy-dir mentions inside quoted exclusion globs or downstream `grep -v` filters.
- `hasIndirectionOrTraversal` no longer treats an escaped dollar (`\$`) as shell indirection.


## Triage 2026-12-21

- Source events triaged: 265
- False positives removed: 0
- True positives recorded: 265 (in decisions.jsonl)
- Event log now empty.

### Gate breakdown (grounded in core/search-guard.ts functions)

- `detectBroad`: 52
- `heavyRisk`: 243
- `hasIndirectionOrTraversal`: 6
- `isBroadRoot(tool-path)` (grep/glob/find tool broad path): 0
