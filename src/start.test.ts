import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test.skipIf(process.platform === "win32")("SIGINT shuts down Svipper without reporting a worker failure", async () => {
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = reservation.port!
  await reservation.stop(true)
  const folder = await mkdtemp(join(tmpdir(), "svipper-shutdown-"))
  const launcher = spawn(process.execPath, ["src/start.ts", "--dev"], {
    cwd: join(import.meta.dir, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      SVIPPER_CONFIG_PATH: folder,
      SVIPPER_STATE_DIR: folder,
      SVIPPER_DB_PATH: join(folder, "svipper.sqlite"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  launcher.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk })
  launcher.stderr.setEncoding("utf8").on("data", (chunk) => { output += chunk })
  const closed = once(launcher, "close", { signal: AbortSignal.timeout(12_000) })

  try {
    const deadline = Date.now() + 8_000
    while (!output.includes("Improve worker listening") && launcher.exitCode === null && Date.now() < deadline) {
      await Bun.sleep(20)
    }
    expect(output).toContain("Improve worker listening")

    launcher.kill("SIGINT")
    expect(await closed).toEqual([0, null])
    expect(output).not.toContain("Restart Svipper to start the Improve worker again.")
    expect(output).not.toContain("exited (code ")
    const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() })
    await probe.stop(true)
  } finally {
    if (launcher.exitCode === null && launcher.signalCode === null) launcher.kill("SIGTERM")
    await closed.catch(() => undefined)
    await rm(folder, { recursive: true, force: true })
  }
}, 15_000)
