import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const output = resolve("dist");
const stage = await mkdtemp(join(dirname(output), ".svipper-build-"));
function execute(script: string, args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit" });
  if (result.error || result.status !== 0) throw result.error ?? new Error("The build failed.");
}
try {
  execute(require.resolve("typescript/bin/tsc"), ["-p", "tsconfig.server.json", "--outDir", join(stage, "server")]);
  execute(join(dirname(require.resolve("vite/package.json")), "bin/vite.js"), ["build", "--outDir", join(stage, "ui"), "--emptyOutDir"]);
  const dependencies = createHash("sha256").update(await readFile("pnpm-lock.yaml")).digest("hex");
  const stable = createHash("sha256");
  for (const file of ["agent-host", "agent-input", "agent-store", "browser-entry", "database", "git-worktrees", "provider-connections", "releases", "server", "supervisor", "supervisor-runtime", "task-plan-tool"]) {
    stable.update(await readFile(join(stage, "server/src/server", file + ".js")));
  }
  for (const file of ["agent-activity", "agent-input", "execution", "protocol", "providers", "restart", "task-plan", "work-graph", "work-nodes", "work-readiness", "workspace"]) stable.update(await readFile(join(stage, "server/src/shared", file + ".js")));
  await writeFile(join(stage, "manifest.json"), JSON.stringify({ id: randomUUID(), dependencies, host: stable.digest("hex") }));
  await writeFile(join(stage, "package.json"), '{"type":"module"}\n');
  await rm(output, { recursive: true, force: true });
  await rename(stage, output);
} finally {
  await rm(stage, { recursive: true, force: true });
}
