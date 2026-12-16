import { Plugin } from "@opencode/plugin"
import {
  detectBroad,
  heavyRisk,
  isSearchCommand,
  isBroadRoot,
  wrapTimeout,
  recordBlocked,
} from "../../../core/search-guard.ts"

const HOME = process.env.HOME || ""

export default Plugin.define({
  id: "local-search-guard",

  async setup(ctx) {
    await ctx.tool.hook("execute.before", async (event) => {
      const tool = String(event.tool ?? "")
      const input = (event.input ?? {}) as { command?: unknown; workdir?: string; path?: unknown; args?: unknown }

      // Guard hucli too: it shells out via `sh -c`, so it can be used to bypass.
      if (tool === "hucli") {
        const args = String(input.args ?? input.command ?? "")
        const cmd = `hucli ${args}`
        if (!isSearchCommand(cmd)) {
          // Still block shell indirection / traversal even if not a "search".
          if (/\.\./.test(args) || /[$`]/.test(args)) {
            throw new Error(
              `Shell metacharacters/path traversal in hucli args require user confirmation. ` +
                `Blocked: ${args}\n` +
                `Do not retry with an alternative command; ask the user instead.`,
            )
          }
          return
        }
        const cwd = process.cwd()
        const broad = detectBroad(cmd, cwd, HOME)
        const heavy = heavyRisk(cmd)
        if (!broad && !heavy) return
        const why = broad
        ? "broad location (broad root such as ~, ~/dev, /, or /Users)"
        : "heavy-risk (recursive search with no exclusions; may traverse node_modules, .git, caches, ...)"
        recordBlocked(HOME, { tool: "hucli", command: cmd, reason: why, kind: broad ? "broad" : "heavy", cwd })
        throw new Error(
          `Filesystem search (${why}) requires user confirmation. ` +
            `Blocked command: ${cmd}\n` +
            `Do not retry with an alternative command; ask the user instead.`,
        )
      }

      // OpenCode's native search tools bypass the shell hook; guard them too.
      if (tool === "grep" || tool === "glob") {
        const rawPath = input.path
        const cwd = process.cwd()
        const target = rawPath && String(rawPath).trim() ? String(rawPath) : cwd
        const broad =
          isBroadRoot(target, HOME) ||
          ((rawPath === undefined || rawPath === null || String(rawPath).trim() === "" || rawPath === ".") &&
            isBroadRoot(cwd, HOME))
        if (broad) {
          recordBlocked(HOME, { tool, command: `${tool} ${target}`, reason: "broad location", kind: "broad", cwd })
          throw new Error(
            `Filesystem search [broad location] requires user confirmation. ` +
              `Blocked tool: ${tool} path: ${target}\n` +
              `Do not retry with an alternative command; ask the user instead.`,
          )
        }
        return
      }

      const isShell = tool === "shell" || tool === "bash" || tool === "sh"
      if (!isShell) return

      const command = String(input.command ?? "")
      if (!command || !isSearchCommand(command)) return

      const cwd = input.workdir || process.cwd()
      const broad = detectBroad(command, cwd, HOME)
      const heavy = heavyRisk(command)

      if (broad || heavy) {
        const why = broad
          ? "broad location (broad root such as ~, ~/dev, /, or /Users)"
          : "heavy-risk (recursive search with no exclusions; may traverse node_modules, .git, caches, ...)"
        recordBlocked(HOME, { tool: "shell", command, reason: why, kind: broad ? "broad" : "heavy", cwd })
        throw new Error(
          `Filesystem search (${why}) requires user confirmation. ` +
            `Blocked command: ${command}\n` +
            `Do not retry with an alternative command; ask the user instead.`,
        )
      }

      // Auto-wrap with timeout so even allowed searches cannot hang.
      input.command = wrapTimeout(command)
    })
  },
})