// Shared search-guard core (harness-agnostic).
// Used by pi extension and opencode plugin. Keep logic here; wrappers only wire hooks.

import { existsSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Resolve a `timeout` binary that works on both Linux (/usr/bin/timeout) and
// macOS (Homebrew coreutils: /usr/local/bin/timeout or /opt/homebrew/bin/gtimeout).
// Falls back to a bare "timeout" so PATH resolution can still apply.
const TIMEOUT_CANDIDATES = [
  "/usr/local/bin/timeout",
  "/usr/bin/timeout",
  "/opt/homebrew/bin/timeout",
  "/opt/homebrew/bin/gtimeout",
];
export const TIMEOUT_BIN =
  TIMEOUT_CANDIDATES.find((p) => {
    try { return existsSync(p); } catch { return false; }
  }) ?? "timeout";

export const BROAD_HOME_SUBDIRS = ["", "dev", ".config", ".pi", ".cache"];
// Multi-level container directories under ~ that are too broad to search as a whole.
export const BROAD_EXTRA_PATHS = ["dev/personal", "dev/personal/research"];
export const HEAVY_DIRS = ["node_modules", ".git", ".cache", "dist", "build", ".next", "target", "vendor", ".bun"];
export const TIMEOUT_SECS = 60;

export function expandHome(p: string, home: string): string {
  p = p.trim().replace(/^["'`]+/, "").replace(/["'`]+$/, "");
  if (p === "~" || p === "~/") return home;
  if (p.startsWith("~/")) return `${home}/${p.slice(2)}`;
  if (p === "$HOME" || p === "$HOME/") return home;
  if (p.startsWith("$HOME/")) return `${home}/${p.slice(6)}`;
  const m = p.match(/^\$\{HOME\}\/?(.*)$/);
  if (m) return m[1] ? `${home}/${m[1]}` : home;
  return p;
}

export function isBroadRoot(raw: string, home: string): boolean {
  const e = expandHome(raw, home).replace(/\/+$/, "");
  const root = e === "" ? "/" : e;
  if (root === "/") return true;
  if (root === "/Users") return true;
  if (!home) return false;
  if (root === home) return true;
  if (!root.startsWith(home + "/")) return false;
  const rel = root.slice(home.length + 1);
  if (BROAD_EXTRA_PATHS.indexOf(rel) !== -1) return true;
  if (rel.includes("/")) return false;
  return BROAD_HOME_SUBDIRS.indexOf(rel) !== -1;
}

// Extract inner commands from `sh -c '...'` / `bash -c "..."` / `eval ...`
// so wrapped searches are still detected.
function extractInnerCommands(command: string): string[] {
  const inners: string[] = [];
  const re = /(?:^|[\s;|&(){}])(?:sh|bash|zsh|dash)\b\s+-c\s+(['"])([\s\S]*?)\1/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(command)) !== null) {
    inners.push(m[2]);
  }
  const evalRe = /\beval\s+(['"])([\s\S]*?)\1/gi;
  let em: RegExpExecArray | null;
  while ((em = evalRe.exec(command)) !== null) {
    inners.push(em[2]);
  }
  return inners;
}

// Extract commands embedded in shell command substitutions $(...) and backticks,
// so searches hidden inside for-loops / variable assignments are still detected.
function extractCommandSubstitutions(command: string): string[] {
  const inners: string[] = [];
  let i = 0;
  while (i < command.length) {
    if (command[i] === "$" && command[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      while (j < command.length && depth > 0) {
        if (command[j] === "(") depth++;
        else if (command[j] === ")") depth--;
        if (depth === 0) break;
        j++;
      }
      if (depth === 0) {
        inners.push(command.slice(i + 2, j));
        i = j + 1;
        continue;
      }
    }
    if (command[i] === "`") {
      let j = i + 1;
      while (j < command.length && command[j] !== "`") j++;
      if (j < command.length) {
        inners.push(command.slice(i + 1, j));
        i = j + 1;
        continue;
      }
    }
    i++;
  }
  return inners;
}


function stripQuoted(command: string): string {
  return command.replace(/'[^']*'/g, " ").replace(/"(?:[^"\\]|\\.)*"/g, " ");
}

export function isSearchCommand(command: string, _depth: number = 0): boolean {
  command = stripHeredocs(command);
  if (_depth > 4) return false;
  // Wrapped searches (sh -c 'find ...') count.
  for (const inner of extractInnerCommands(command)) {
    if (isSearchCommand(inner, _depth + 1)) return true;
  }
  for (const inner of extractCommandSubstitutions(command)) {
    if (isSearchCommand(inner, _depth + 1)) return true;
  }
  // Ignore keywords that appear only inside quoted arguments (e.g. commit
  // messages, echo strings) to avoid false positives.
  const scanned = stripQuoted(command);
  const CMD_BOUNDARY = "(?:^|[\\s;|&(){}$`])";
  const TRAIL_BOUNDARY = "(?=[\\s;|&(){}$`]|$)";
  const hasSearch = new RegExp(
    CMD_BOUNDARY + "(find|grep|rg|ripgrep|fd|fdfind|ag|ack|tree)" + TRAIL_BOUNDARY,
    "i",
  ).test(scanned);
  const hasLs = new RegExp(CMD_BOUNDARY + "ls" + TRAIL_BOUNDARY, "i").test(scanned);
  const hasLsRecursive = hasLs && /(?:^|\s)-[A-Za-z]*R[A-Za-z]*(?:\s|$)/.test(scanned);
  // Plain `ls` of a broad root is also denied by the permission rules; treat any
  // standalone `ls` as a search command so the guard intercepts it (nicer
  // message + timeout wrap) instead of falling through to "Permission denied".
  return hasSearch || hasLs;
}

// Strip heredoc bodies (<<DELIM ... DELIM) so keywords/paths inside data or
// scripts are not mistaken for searches. The command header is retained.
function stripHeredocs(command: string): string {
  return command.replace(/<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\n[\s\S]*?\n\1(?:\n|$)/g, (m, delim) => `<<${delim}\n`);
}

export function isGitignoreAware(command: string): boolean {
  command = stripHeredocs(command);
  return /\b(rg|ripgrep|fd|fdfind|ag)\b/i.test(command);
}

export function isUnrestricted(command: string): boolean {
  command = stripHeredocs(command);
  return /(?:^|\s)(-u\b|--unrestricted\b|--no-ignore(?:-vcs)?\b|-uu\b)/i.test(command);
}

export function hasExclusion(command: string): boolean {
  command = stripHeredocs(command);
  return /--exclude(?:-dir)?\b|--ignore\b|-not\s+-path\b|-prune\b/i.test(command);
}

// Split a (possibly compound) command into simple command segments, respecting
// quotes. Chain operators (&&, ||, ;, |) and newlines separate segments.
function splitCommandSegments(command: string): string[] {
  const segs: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      cur += c;
      if (c === quote && command[i - 1] !== "\\") quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "&" && command[i + 1] === "&") {
      segs.push(cur);
      cur = "";
      i++;
      continue;
    }
    if (c === "|" && command[i + 1] === "|") {
      segs.push(cur);
      cur = "";
      i++;
      continue;
    }
    if (c === ";" || c === "|" || c === "\n") {
      segs.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== "") segs.push(cur);
  return segs;
}

// Tools that recurse by default even without an explicit flag.
const RECURSIVE_BY_DEFAULT = new Set([
  "find",
  "rg",
  "ripgrep",
  "ag",
  "ack",
  "fd",
  "fdfind",
  "tree",
]);

// Wrapper commands that delegate to another command given as their next arg.
const RECURSIVE_WRAPPERS = new Set([
  "xargs", "sudo", "env", "time", "command", "nice", "nohup", "strace",
]);

// Names of the actual commands a segment runs (command position), not arbitrary
// path components or arguments. Prevents a directory literally named "tree",
// "find", etc. from being mistaken for a recursive search tool.
function segmentCommandNames(seg: string): string[] {
  const tokens = seg.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const names: string[] = [tokens[0]];
  const first = tokens[0].replace(/^.*\//, "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (RECURSIVE_WRAPPERS.has(first) && tokens[1]) {
    names.push(tokens[1]);
  }
  return names.map((t) =>
    t.replace(/^.*\//, "").toLowerCase().replace(/[^a-z0-9_-]/g, ""),
  );
}
// Tools where recursion only happens with an explicit -r/-R flag.
const RECURSIVE_WITH_FLAG = new Set(["ls", "grep"]);

export function segmentIsRecursive(seg: string): boolean {
  if (seg.trim() === "") return false;
  // Default-recursive tools recurse regardless of flags; only treat them as
  // commands (command position), not path components/arguments named like them.
  for (const name of segmentCommandNames(seg)) {
    if (name && RECURSIVE_BY_DEFAULT.has(name)) return true;
  }
  // Flag-recursive tools only recurse with an explicit -r/-R/--recursive.
  // Match the tool by command position (segmentCommandNames), not by a bare
  // word-boundary regex, so substrings like "ls" in "ls-tree" (git) don't
  // trigger a false positive.
  const names = segmentCommandNames(seg);
  for (const tool of RECURSIVE_WITH_FLAG) {
    if (names.indexOf(tool) === -1) continue;
    if (/(?:^|\s)-[A-Za-z]*[rR][A-Za-z]*(?:\s|$)/.test(seg)) return true;
    if (/--recursive\b/i.test(seg)) return true;
  }
  return false;
}

export function isRecursive(command: string): boolean {
  command = stripHeredocs(command);
  // --recursive anywhere still counts (covers tools not explicitly listed).
  if (/--recursive\b/i.test(command)) return true;
  const segs = splitCommandSegments(command);
  for (const seg of segs) {
    if (segmentIsRecursive(seg)) return true;
  }
  // Searches hidden inside command substitutions (e.g. `for f in $(find ...)`)
  // still recurse; treat them as recursive so heavy-risk catches them.
  for (const inner of extractCommandSubstitutions(command)) {
    if (isRecursive(inner)) return true;
    for (const name of ["find","rg","ripgrep","ag","ack","fd","fdfind","tree"]) {
      if (new RegExp("\\b" + name + "\\b", "i").test(inner)) return true;
    }
  }
  return false;
}

export function targetsHeavyDir(command: string): boolean {
  // True when the command explicitly references a heavy directory (by name)
  // in its search target, so gitignore-aware tools still get flagged when
  // they deliberately search inside a heavy dir. Mentions inside quoted
  // exclusion globs (e.g. --glob '!**/node_modules/**') or in downstream
  // filters (e.g. `| grep -v node_modules`) do NOT count as targeting.
  // Strip quoted strings, then only inspect the portion before any pipe so
  // downstream filters cannot trigger a false positive.
  const unquoted = command.replace(/'[^']*'/g, " ").replace(/"(?:[^"\\]|\\.)*"/g, " ");
  const main = unquoted.split("|")[0];
  return /(?:^|[\/\s])(node_modules|\.git|\.cache|dist|build|\.next|target|vendor|\.bun)(?:[\/\s]|$)/i.test(main);
}

export function heavyRisk(command: string): boolean {
  command = stripHeredocs(command);
  if (!isSearchCommand(command)) return false;
  if (hasExclusion(command)) return false;
  if (!isRecursive(command)) return false;
  // Bounded recursion (-maxdepth N) is not "heavy": the search depth is
  // explicitly capped, so it cannot run away through node_modules/.git/etc.
  if (/-maxdepth\s+\d+/.test(command)) return false;
  // Gitignore-aware tools (rg, fd, ag, ...) respect ignore files by default and
  // skip heavy dirs (.git, node_modules, ...) unless explicitly unrestricted,
  // so unbounded recursion is not "heavy" for them.
  if (isGitignoreAware(command) && !isUnrestricted(command)) {
    if (!targetsHeavyDir(command)) return false;
  }
  return true;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildBroadPatterns(home: string): { rootRes: RegExp[]; cdBroadRe: RegExp } {
  const BOUNDARY = "[\\s\"'`;|&()]";
  const rootRes: RegExp[] = [];

  const allSubs = [...BROAD_HOME_SUBDIRS, ...BROAD_EXTRA_PATHS];
  for (const sub of allSubs) {
    const suffix = sub ? "/" + sub : "";
    const tokens = ["~", "$HOME", "${HOME}"];
    if (home) tokens.push(home);
    // macOS parent of all home dirs; Linux parent of all home dirs.
    // (kept as broad roots regardless of current user for cross-platform parity.)
    for (const token of tokens) {
      const base = token + suffix;
      const src = "(?:^|" + BOUNDARY + ")" + escapeRe(base) + "\\/?" + "(?=" + BOUNDARY + "|$)";
      rootRes.push(new RegExp(src, "i"));
    }
  }
  rootRes.push(new RegExp("(?:^|" + BOUNDARY + ")" + "\\/" + "(?=" + BOUNDARY + "|$)", "i"));
  // /Users (parent of all home dirs) is also broad.
  rootRes.push(new RegExp("(?:^|" + BOUNDARY + ")" + escapeRe("/Users") + "\\/?" + "(?=" + BOUNDARY + "|$)", "i"));
  // /home (Linux parent of all home dirs) is also broad, for cross-platform parity.
  rootRes.push(new RegExp("(?:^|" + BOUNDARY + ")" + escapeRe("/home") + "\\/?" + "(?=" + BOUNDARY + "|$)", "i"));

  const cdTokens: string[] = [];
  for (const sub of allSubs) {
    const suffix = sub ? "/" + sub : "";
    cdTokens.push("~" + suffix);
    cdTokens.push("$HOME" + suffix);
    cdTokens.push("${HOME}" + suffix);
    if (home) cdTokens.push(home + suffix);
  }
  cdTokens.push("/Users");
  cdTokens.push("/home");
  const cdBroadRe = new RegExp(
    "\\bcd\\s+[\"']?(" + cdTokens.map((t) => escapeRe(t) + "\\/?").join("|") + "|/)[\"']?(?=" + BOUNDARY + "|$)",
    "i",
  );
  return { rootRes, cdBroadRe };
}

const SEARCH_TOOL_NAMES = new Set([
  "find", "grep", "rg", "ripgrep", "fd", "fdfind", "ag", "ack", "tree", "ls",
]);

function segmentHasSearchTool(seg: string): boolean {
  for (const name of segmentCommandNames(seg)) {
    if (name && SEARCH_TOOL_NAMES.has(name)) return true;
  }
  return false;
}

// True when any segment that contains a search tool also uses path traversal
// (..), shell variable expansion ($IDENT/${}/$()), or backticks. Scoped to
// search-tool segments so unrelated parts of a compound command (e.g. an
// `echo \"DISPLAY=$DISPLAY\"` next to an `ls`) do not trip the guard.
export function hasIndirectionOrTraversal(command: string, _depth: number = 0): boolean {
  command = stripHeredocs(command);
  if (_depth > 4) return false;
  for (const inner of extractInnerCommands(command)) {
    if (hasIndirectionOrTraversal(inner, _depth + 1)) return true;
  }
  // Command substitutions that embed a (recursive) search are indirection
  // around a search (e.g. `for f in $(find ...)`); block so the agent rewrites
  // as a direct, targeted search. Benign non-recursive substitutions such as
  // `$(grep -c foo file)` are left alone.
  for (const inner of extractCommandSubstitutions(command)) {
    if (isRecursive(inner)) return true;
    if (hasIndirectionOrTraversal(inner, _depth + 1)) return true;
  }
  const segs = splitCommandSegments(command);
  for (const seg of segs) {
    if (!segmentHasSearchTool(seg)) continue;
    // Ignore traversal/backtick markers that appear only inside quoted strings
    // (e.g. a grep pattern containing ".." or a literal backtick search),
    // so quoted literals are not mistaken for path traversal / substitution.
    const unquoted = seg.replace(/'[^']*'/g, " ").replace(/"(?:[^"\\]|\\.)*"/g, " ");
    if (unquoted.indexOf("..") !== -1) return true;
    if (unquoted.indexOf("`") !== -1) return true;
    // Shell expansion / indirection: catch ${...}, $(...), and $UPPERCASE env
    // vars (these are real indirection even inside quotes). Plain lowercase
    // loop variables ($f, $d, ...) are treated as benign to avoid false
    // positives on common for-loops over project files. $HOME / ${HOME} are
    // equivalent to ~ and are safe, so they are exempted.
    if (/(?<!\\)\$\{(?!(HOME|PWD|OLDPWD)\})/.test(seg)) return true;
    if (/(?<!\\)\$\(/.test(seg)) return true;
    if (/(?<!\\)\$(?!(HOME|PWD|OLDPWD)\b)[A-Z_][A-Za-z0-9_]*/.test(seg)) return true;
  }
  return false;
}

export function detectBroad(command: string, cwd: string, home: string, _depth: number = 0): boolean {
  command = stripHeredocs(command);
  if (_depth > 4) return false;
  // Scoped indirection/traversal check (see hasIndirectionOrTraversal).
  if (hasIndirectionOrTraversal(command)) return true;
  for (const inner of extractInnerCommands(command)) {
    if (detectBroad(inner, cwd, home, _depth + 1)) return true;
  }
  for (const inner of extractCommandSubstitutions(command)) {
    if (detectBroad(inner, cwd, home, _depth + 1)) return true;
  }
  const { rootRes, cdBroadRe } = buildBroadPatterns(home);
  let broad = false;
  const segs = splitCommandSegments(command);
  for (const seg of segs) {
    if (segmentHasSearchTool(seg) && rootRes.some((re) => re.test(seg)) && segmentIsRecursive(seg)) {
      broad = true;
      break;
    }
  }
  if (!broad && cdBroadRe.test(command)) broad = true;
  if (!broad && !/\bcd\b/i.test(command) && isBroadRoot(cwd, home) && /(?:^|[\s])\.\/?(?=[\s"'`;|&()]|$)/.test(command)) {
    if (segmentHasSearchTool(command) && isRecursive(command)) broad = true;
  }
  return broad;
}

export function wrapTimeout(command: string): string {
  if (/\btimeout\b/i.test(command)) return command;
  const escaped = command.replace(/'/g, "'\\''");
  return `${TIMEOUT_BIN} ${TIMEOUT_SECS} bash -c '${escaped}'`;
}

// --- Self-improving guard log -----------------------------------------------
// Every time the guard blocks a command, recordBlocked() appends a JSON line to
// ~/.optmem/search-guard/events.jsonl. At the end of a session the agent reviews
// this log: delete entries that are false positives, or fix the guard / take a
// todo note for genuine bugs. This is how the guard improves on each use.

export function searchGuardLogDir(home: string): string {
  return join(home || "", ".optmem", "search-guard");
}

export function searchGuardLogPath(home: string): string {
  return join(searchGuardLogDir(home), "events.jsonl");
}

export interface BlockedEvent {
  tool?: string;
  command?: string;
  reason?: string;
  kind?: string; // "broad" | "heavy" | "indirection" | "traversal"
  cwd?: string;
  key?: string; // dedup key: sha256 of normalized command
}

export function recordBlocked(home: string, event: BlockedEvent): void {
  try {
    const dir = searchGuardLogDir(home);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const norm = (event.command || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    const key = createHash("sha256").update(norm).digest("hex").slice(0, 12);
    const line =
      JSON.stringify({
        ts: new Date().toISOString(),
        home: home || "",
        key,
        ...event,
      }) + "\n";
    appendFileSync(searchGuardLogPath(home), line);
  } catch {
    // Logging must never break the guard itself.
  }
}