import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { featureDenial } from "./feature-http"
import { resolveFeatures } from "./features"

test("read-only and agent restrictions compose for shared routes", () => {
  const modes = resolveFeatures({ features: { tasks: "readonly", improve: false } }).modes
  expect(featureDenial(modes, "GET", "/api/chat-transcript/:kind/:chatId", "improve")).toBe(404)
  expect(featureDenial(modes, "GET", "/api/chat-transcript/:kind/:chatId", "task")).toBeUndefined()
  expect(featureDenial(modes, "POST", "/api/tasks/:id/chats")).toBe(403)
  expect(featureDenial(modes, "GET", "/api/tasks/:id/chats")).toBeUndefined()
  const manual = resolveFeatures({ features: { agents: false } }).modes
  expect(featureDenial(manual, "PUT", "/api/tasks/:id")).toBeUndefined()
  expect(featureDenial(manual, "POST", "/api/tasks/:id/messages")).toBe(403)
  expect(featureDenial(manual, "GET", "/api/tasks/:id/chats/:chatId/usage")).toBe(403)
})

test("viewer denies direct API writes before decoding bodies and never starts OpenCode", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-viewer-"))
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = reservation.port!
  await reservation.stop(true)
  const env = { ...process.env, SVIPPER_CONFIG_PATH: folder, SVIPPER_DB_PATH: join(folder, "svipper.sqlite"),
    SVIPPER_STATE_DIR: folder, PORT: String(port), SVIPPER_FEATURE_PROFILE: "viewer", SVIPPER_FEATURE_IMPROVE: "false" }
  const cwd = join(import.meta.dir, "..")
  const web = Bun.spawn([process.execPath, "src/server.ts", "--dev"], {
    cwd, env: { ...env, SVIPPER_WEB_READY_FILE: join(folder, "ready") }, stdout: "ignore", stderr: "inherit",
  })
  try {
    const deadline = Date.now() + 10000
    while (!await Bun.file(join(folder, "ready")).exists() && web.exitCode === null && Date.now() < deadline) await Bun.sleep(30)
    const api = (path: string, method = "GET") => fetch("http://127.0.0.1:" + port + "/api/" + path, { method })
    expect(await (await api("features")).json()).toMatchObject({ profile: "viewer", modes: { tasks: "readonly" } })
    expect((await api("tasks")).status).toBe(200)
    for (const [method, path] of [["POST", "tasks"], ["POST", "ideas"], ["PUT", "projects"], ["GET", "settings"],
      ["GET", "settings/credential-import"], ["POST", "agent-runs/claim"], ["DELETE", "tasks/invalid"]] as const) {
      expect((await api(path, method)).status).toBe(403)
    }
    expect((await api("improve/workspace")).status).toBe(404)
    expect((await api("chat-transcript/improve/invalid")).status).toBe(404)
    const worker = Bun.spawn([process.execPath, "src/improve-worker.ts"], { cwd, env, timeout: 4000 })
    expect(await worker.exited).toBe(0)
    expect(await Bun.file(join(folder, "opencode.sqlite")).exists()).toBeFalse()
  } finally {
    web.kill("SIGINT")
    await web.exited
    await rm(folder, { recursive: true, force: true })
  }
}, 20000)
