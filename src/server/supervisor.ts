import { copyFile, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runSupervisor, type RuntimeOptions } from "./supervisor-runtime.ts";

async function loadRuntime(directory: string): Promise<typeof runSupervisor> {
  const module = await import(pathToFileURL(join(directory, "server/src/server/supervisor-runtime.js")).href);
  if (typeof module.runSupervisor !== "function") throw new Error("The checked release has no supervisor runtime.");
  return module.runSupervisor;
}

let run = runSupervisor;
let options: RuntimeOptions = {};
const state = resolve(process.env.SVIPPER_STATE_DIR ?? join(homedir(), ".local/state/svipper"));
const databases = ["agent.sqlite", "opencode.sqlite", "reviews.sqlite", "svipper.sqlite"];
const databaseFiles = databases.flatMap((name) => [name, name + "-wal", name + "-shm"]);
let recovery: { run: typeof runSupervisor; directory: string; port: number; backup?: string } | undefined;

async function backupState() {
  const backup = await mkdtemp(join(state, "restart-backup-"));
  try {
    for (const file of databaseFiles) {
      await copyFile(join(state, file), join(backup, file)).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    return backup;
  } catch (error) {
    await rm(backup, { recursive: true, force: true });
    throw error;
  }
}

async function restoreState(backup: string) {
  for (const file of databaseFiles) {
    const temporary = join(state, file + ".recovering");
    try {
      await copyFile(join(backup, file), temporary);
      await rename(temporary, join(state, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await rm(join(state, file), { force: true });
    }
  }
  await rm(backup, { recursive: true, force: true });
}

if (!process.argv[2]) {
  try {
    const active = (await readFile(join(state, "active-release"), "utf8")).trim();
    if (/^[a-f0-9-]{36}$/.test(active)) {
      const directory = join(state, "releases", active);
      run = await loadRuntime(directory);
      options = { directory };
    }
  } catch { /* A launch checkout can serve while no staged supervisor is available. */ }
}

for (;;) {
  try {
    const next = await run(options);
    if (!next) break;
    recovery = { run, directory: next.previousDirectory, port: next.port };
    const backup = recovery.backup = await backupState();
    run = await loadRuntime(next.directory);
    options = {
      directory: next.directory, port: next.port, replacement: true,
      ...(next.acceptance ? { acceptance: next.acceptance } : {}),
      onReady: async () => {
        recovery = undefined;
        await rm(backup, { recursive: true, force: true }).catch(console.error);
      },
    };
  } catch (error) {
    if (!recovery) throw error;
    console.error("Checked restart failed:", error);
    if (recovery.backup) await restoreState(recovery.backup);
    run = recovery.run;
    options = {
      directory: recovery.directory, port: recovery.port,
      restartFailure: "The replacement did not start. Svipper restored the previous release.",
    };
    recovery = undefined;
  }
}
