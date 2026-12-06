import { Context, Effect } from "effect"

type NotifyCompletion = (message: string) => Effect.Effect<void>

export const CompletionNotification = Context.Reference<NotifyCompletion>("svipper/CompletionNotification", {
  defaultValue: () => () => Effect.void,
})

const script = `on run argv
  display notification (item 1 of argv) with title "Svipper"
end run`

export const notifyCompletion: NotifyCompletion = (message) => {
  if (process.platform !== "darwin" || process.env.SVIPPER_MACOS_NOTIFICATIONS === "0") return Effect.void
  return Effect.tryPromise(async (signal) => {
    const child = Bun.spawn(["/usr/bin/osascript", "-e", script, message], { signal, stdout: "ignore", stderr: "pipe" })
    const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(error.trim() || `osascript exited with code ${code}`)
  }).pipe(
    Effect.timeout("3 seconds"),
    Effect.interruptible,
    Effect.catch((error) => Effect.logWarning("Could not post a macOS notification", error)),
  )
}
