import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  isBroadRoot,
  isSearchCommand,
  heavyRisk,
  detectBroad,
  hasIndirectionOrTraversal,
  wrapTimeout,
  TIMEOUT_SECS,
  recordBlocked,
} from "../../../core/search-guard.ts";

const HOME = process.env.HOME || process.env.USERPROFILE || "";

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName === "find" || event.toolName === "grep") {
      const rawPath = (event.input as { path?: string }).path;
      const target = rawPath && String(rawPath).trim() ? String(rawPath) : ctx.cwd;
      const broad =
        isBroadRoot(target, HOME) ||
        ((rawPath === undefined || rawPath === null || String(rawPath).trim() === "" || rawPath === ".") &&
          isBroadRoot(ctx.cwd, HOME));
      if (broad) {
        recordBlocked(HOME, { tool: event.toolName, command: `${event.toolName} ${target}`, reason: "broad location", kind: "broad", cwd: ctx.cwd });
        return { block: true, reason: "Broad filesystem search blocked. Retry with a targeted path (a specific project/file directory) instead of a broad root. Do not ask the user; pick a narrower scope yourself." };
      }
      return undefined;
    }

    if (event.toolName !== "bash") return undefined;

    const command = String((event.input as { command?: unknown }).command ?? "");
    if (!command || !isSearchCommand(command)) return undefined;

    // Block traversal/indirection outright (only within search-tool segments); agent must rewrite as a direct targeted search.
    if (hasIndirectionOrTraversal(command)) {
      recordBlocked(HOME, { tool: "bash", command, reason: "path traversal or shell indirection", kind: "indirection", cwd: ctx.cwd });
      return { block: true, reason: "Filesystem search uses path traversal or shell indirection. Retry with a direct, targeted search (no '..', '$', or backticks). Do not ask the user; choose a narrower scope yourself." };
    }

    const broad = detectBroad(command, ctx.cwd, HOME);
    const heavy = heavyRisk(command);

    if (broad || heavy) {
      const why = broad
        ? "broad location (broad root such as ~, ~/dev, /, or /Users)"
        : "heavy-risk (recursive search with no exclusions; may traverse node_modules, .git, caches, ...)";
      recordBlocked(HOME, { tool: "bash", command, reason: why, kind: broad ? "broad" : "heavy", cwd: ctx.cwd });
      return { block: true, reason: `Filesystem search blocked (${why}). Retry with a targeted search: narrow the path to a specific directory and/or add exclusions (--exclude/--glob). Do not ask the user; pick a narrower scope yourself. (Auto-wrap with ${TIMEOUT_SECS}s timeout when allowed.)` };
    }

    (event.input as { command: string }).command = wrapTimeout(command);
    return undefined;
  });
}