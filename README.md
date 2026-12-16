# search-guard

Filesystem search guard for Pi and OpenCode agents. It blocks broad, heavy, and
indirected filesystem searches before they run, and logs blocked commands for
later triage.

## What it blocks

- **Broad locations** — searches rooted at `~`, `~/dev`, `/`, `/Users`,
  `/home`, and other broad roots.
- **Heavy recursion** — unbounded recursive searches (`find`, `grep -r`,
  `ls -R`, …) without exclusions or a `-maxdepth`.
- **Indirection / traversal** — `..`, shell substitution (`$()`, `${}`,
  `$VAR`), and backticks in search commands.

Gitignore-aware tools (`rg`, `fd`, `ag`) are allowed to recurse unless they
explicitly target a heavy directory or run unrestricted (`-u`).

## Install (Pi)

```bash
# install and persist in ~/.pi/agent/settings.json
pi install git:github.com/farishan-labs/search-guard

# try for one session only
pi -e git:github.com/farishan-labs/search-guard
```

Or from a local checkout:

```bash
pi install ./path/to/search-guard
```

## OpenCode

Copy or symlink the adapter into your OpenCode plugins directory:

```bash
ln -s /path/to/search-guard/adapters/opencode/plugins/search-guard.ts \
  ~/.config/opencode/plugins/search-guard.ts
```

The adapter imports the shared core from `../../../core/search-guard.ts`, so keep
the package layout intact.

## Triage blocked events

Blocked commands are appended to `~/.optmem/search-guard/events.jsonl`. Review
them with the helper:

```bash
python3 tools/triage-search-guard.py --report
python3 tools/triage-search-guard.py --apply   # remove false positives
```

True positives are recorded in `~/.optmem/search-guard/decisions.jsonl` and the
event log is emptied after triage.

## Development

Run smoke tests:

```bash
bun run core/search-guard.smoke.test.ts
```

Build the adapters:

```bash
bun build adapters/pi/extensions/search-guard.ts --outdir /tmp/sg --external @earendil-works/pi-coding-agent
bun build adapters/opencode/plugins/search-guard.ts --outdir /tmp/sg --external @opencode/plugin
```

## Layout

```text
core/search-guard.ts              shared guard logic
core/search-guard.smoke.test.ts   smoke tests
tools/triage-search-guard.py      triage helper
tools/search-guard-review.py      log metrics
adapters/pi/extensions/           Pi extension wrapper
adapters/opencode/plugins/        OpenCode plugin wrapper
docs/                            design notes and review decisions
```
