# Search-Guard Bypass: Fix Recap

Date: 2026-11-03 (second fix pass). For next session if broad-search bypass recurs.

## What broke
Opencode sessions were bypassing the filesystem search-guard. Root causes found:

1. **Indirection bypass in command text.** The guard matched literal path tokens (`/`, `~`, `~/dev`, …). Commands like `find /Users/faris/../..`, `p=/; find $p`, `find $(echo /)` slipped through because the path was not a literal broad root. Also shell indirection (`$VAR`, `${}`, `$()`, backticks) was not detected.
2. **`/Users` not treated as broad.** `/Users` (parent of all home dirs) was not in the broad-root set, so `find /Users -name …` was allowed and covered every user home.
3. **`hucli` tool was an unguarded shell-out.** `hucli` runs `Bun.$\`sh -c ${"hucli " + args}\`` internally. The guard only inspected `shell`/`bash`/`sh`/`grep`/`glob`, so `hucli foo; find / …` executed arbitrary commands (including broad searches) with no check. Also a command-injection vector.
4. **Path traversal (`..`) not detected.** `find ..` / paths containing `..` were not flagged.

## Fixes applied

### core/search-guard.ts (shared by opencode + pi)
- `isBroadRoot`: treat `/Users` as broad.
- `detectBroad`: return `true` early when command contains `..`, shell variable expansion (`$IDENT`, `${}`, `$()`), or backticks.
- `buildBroadPatterns`: add `/Users` to root patterns and `cd` broad tokens.

### adapters/opencode/plugins/search-guard.ts
- Add a `hucli` branch to the `execute.before` hook: build `hucli ${args}`, run `isSearchCommand`/`detectBroad`/`heavyRisk`; also block args containing `..` or shell metacharacters (`$`, backtick). Throw on broad/heavy.

### .config/opencode/plugins/hucli.ts
- Validate `args` in `execute`: reject if it contains `;&|`$()` or newlines, or `..`. Prevents command injection through `hucli`.

## Verification
- `bun build` passes for both `search-guard.ts` and `hucli.ts`.
- Repro: `find / -name tsc` blocked (broad location).
- Repro: `find /Users/faris/../..` now blocked (traversal).
- Repro: `p=/; find $p` now blocked (indirection).
- Repro: `find /Users` now blocked (broad root).
- Native `grep`/`glob` broad paths still blocked (regression check passed).
- `grep "end$"` not falsely blocked (regex `$` anchor allowed).

## Known remaining limitations / follow-ups
- Other command-injection vectors not covered: any tool that internally shells out with unsanitized input. Audit plugins for `Bun.$`/`Bun.spawn(..., {shell})`. Currently only `sh` and `hucli` shell out; `sh` is the intended arbitrary-shell tool and is guarded for searches; `hucli` is now validated + guarded.
- Encoding bypasses (base64/printf decode-and-exec) are not detectable by text inspection. Mitigation relies on the model honoring the "do not retry with alternatives" instruction plus the guard on direct `sh`/`hucli`. Consider running shell commands in a restricted sandbox for stronger enforcement.
- `heavyRisk` only blocks recursive-by-default search tools; non-recursive broad listings (e.g. `ls ~/dev/*` glob expansion) are not guarded. Acceptable per current scope (searches only).
- The `hucli` metacharacter block is conservative and may reject legitimate args containing `$`; users can fall back to the `sh` tool (guarded).

## Files touched
- `core/search-guard.ts`
- `adapters/opencode/plugins/search-guard.ts`
- `~/.config/opencode/plugins/hucli.ts`
- `docs/search-guard-fix-recap.md` (this file)
