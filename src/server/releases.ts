import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Schema } from "effect";

const Manifest = Schema.Struct({ id: Schema.String, dependencies: Schema.String, host: Schema.String });
export type Manifest = typeof Manifest.Type;

export async function readManifest(directory: string) {
  const result = Schema.decodeUnknownSync(Manifest)(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  if (!/^[a-f0-9-]{36}$/.test(result.id)) throw new Error("Invalid release ID.");
  return result;
}

export async function stageRelease(source: string, root: string, dependencies: string) {
  const manifest = await readManifest(source);
  const app = await stat(join(source, "ui", "app.js"));
  if (!app.isFile() || app.size === 0) throw new Error("The release has no browser bundle.");
  const directory = join(root, manifest.id);
  await mkdir(directory, { recursive: false });
  try {
    await cp(join(source, "server"), join(directory, "server"), { recursive: true });
    await cp(join(source, "ui"), join(directory, "ui"), { recursive: true });
    await cp(join(source, "manifest.json"), join(directory, "manifest.json"));
    await cp(join(source, "package.json"), join(directory, "package.json"));
    await symlink(dependencies, join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    return { manifest, directory };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export type ProcessService = { child: ChildProcess; port: number };

export async function stopService(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 6000).unref();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

export function startService(directory: string, entry: string, env: NodeJS.ProcessEnv) {
  return Effect.tryPromise({
    try: async () => {
      const child = spawn(process.execPath, [join(directory, "server/src/server", entry)], {
        cwd: directory,
        env: { ...process.env, ...env },
        stdio: ["ignore", "inherit", "inherit", "ipc"],
      });
      try {
        const port = await new Promise<number>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timeout);
            child.off("error", onError);
            child.off("exit", onExit);
            child.off("message", onMessage);
          };
          const onError = (error: Error) => { cleanup(); reject(error); };
          const onExit = (code: number | null) => onError(new Error(`${entry} exited during startup (${code ?? "signal"}).`));
          const onMessage = (message: unknown) => {
            if (typeof message !== "object" || message === null || !("port" in message)) return;
            if (typeof message.port !== "number" || !Number.isInteger(message.port) || message.port < 1 || message.port > 65535) return;
            cleanup();
            resolve(message.port);
          };
          const timeout = setTimeout(() => onError(new Error(`${entry} did not report readiness.`)), 30000);
          child.once("error", onError);
          child.once("exit", onExit);
          child.on("message", onMessage);
        });
        return { child, port };
      } catch (error) {
        await stopService(child);
        throw error;
      }
    },
    catch: (error) => error instanceof Error ? error : new Error("Service failed to start."),
  });
}
