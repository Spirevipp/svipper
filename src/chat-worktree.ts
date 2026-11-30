import { createHash } from "node:crypto"
import { Effect, FileSystem, Path } from "effect"

import { projectDirectory } from "./projects"

const git = (directory: string, ...args: readonly string[]) => Effect.tryPromise({
  try: async (signal) => {
    const child = Bun.spawn(["git", "-C", directory, ...args], { signal, stdout: "pipe", stderr: "ignore" })
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()])
    if (code !== 0) throw new Error(`Git ${args[0]} failed`)
    return output.replace(/\r?\n$/u, "")
  },
  catch: (cause) => new Error("Git worktree command failed", { cause }),
})

export const prepareChatWorktree = (project: string, stateDir: string, chatId: string, saved: string | null) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* git(project, "rev-parse", "--show-toplevel")
    const commonDir = yield* git(project, "rev-parse", "--path-format=absolute", "--git-common-dir")
    const projectRelative = path.relative(root, project)
    let directory = saved
    if (directory === null) {
      const parent = path.join(stateDir, "worktrees")
      yield* fs.makeDirectory(parent, { recursive: true, mode: 0o700 })
      const key = createHash("sha256").update(chatId).digest("hex").slice(0, 24)
      const branch = `svipper/chat-${key}`
      const checkout = path.join(yield* fs.realPath(parent), key)
      if (!(yield* fs.exists(checkout))) {
        const branchExists = yield* git(project, "show-ref", "--verify", `refs/heads/${branch}`).pipe(Effect.isSuccess)
        yield* git(project, "-c", "core.hooksPath=/dev/null", "worktree", "add", checkout,
          ...(branchExists ? [branch] : ["-b", branch, "HEAD"]))
      }
      directory = path.join(checkout, projectRelative)
      if ((yield* git(directory, "rev-parse", "--show-toplevel")) !== checkout) return null
    }
    if ((yield* projectDirectory(directory)) !== directory) return null
    if ((yield* git(directory, "rev-parse", "--show-toplevel")) === root) return null
    if ((yield* git(directory, "rev-parse", "--path-format=absolute", "--git-common-dir")) !== commonDir) return null
    return directory
  }).pipe(Effect.timeout("20 seconds"), Effect.catch(() => Effect.succeed(null)))
