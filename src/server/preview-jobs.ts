import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import type { CandidatePreview } from "../shared/comparison.ts";
import { RequestError, runRequest } from "../shared/protocol.ts";
import { git } from "./git-worktrees.ts";
import { stageRelease, stopService } from "./releases.ts";

type Artifact = { directory: string; revision: string; repository: string };
type Job = {
  child?: ChildProcess;
  preview?: CandidatePreview;
  directory?: string;
  cancelled: boolean;
  done: Promise<CandidatePreview>;
};

export function previewJobs(stateDir: string, dependencyRoot: string) {
  const jobs = new Map<string, Job>();
  const parent = join(stateDir, "previews");
  const dependencies = join(dependencyRoot, "node_modules");

  async function dispose(item: string, job: Job) {
    if (jobs.get(item) !== job) return;
    jobs.delete(item);
    await stopService(job.child);
    if (job.directory) await rm(job.directory, { recursive: true, force: true });
  }

  async function launch(item: string, job: Job, artifact: Artifact) {
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const directory = job.directory = await mkdtemp(join(parent, "candidate-"));
    const checkout = join(directory, "checkout");
    const state = join(directory, "state");
    const releases = join(state, "releases");
    await runRequest(git(artifact.repository, ["clone", "--quiet", "--shared", "--no-checkout", "--", artifact.repository, checkout]));
    await runRequest(git(checkout, ["checkout", "--quiet", "--detach", artifact.revision]));
    await runRequest(git(checkout, ["remote", "remove", "origin"]));
    await symlink(dependencies, join(checkout, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    await mkdir(releases, { recursive: true, mode: 0o700 });
    const staged = await stageRelease(artifact.directory, releases, dependencies);
    if (job.cancelled) throw new RequestError(409, "Preview startup was cancelled.");
    const child = job.child = spawn(process.execPath, [
      join(staged.directory, "server/src/server/supervisor.js"), artifact.directory,
    ], {
      cwd: checkout,
      env: {
        PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG,
        XDG_CONFIG_HOME: join(directory, "config"), XDG_CACHE_HOME: join(directory, "cache"),
        XDG_DATA_HOME: join(directory, "data"), XDG_STATE_HOME: join(directory, "xdg-state"),
        SVIPPER_STATE_DIR: state, SVIPPER_PORT: "0", SVIPPER_REPOSITORY: checkout,
      },
      stdio: "ignore",
    });
    let failed = false;
    child.once("error", () => { failed = true; });
    for (let attempt = 0; attempt < 150 && !failed && child.exitCode === null && child.signalCode === null && !job.cancelled; attempt++) {
      const json = await readFile(join(state, "control.json"), "utf8").catch(() => null);
      if (json) {
        const address = new URL(JSON.parse(json).origin);
        if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || !address.port) {
          throw new RequestError(502, "The preview returned an invalid local address.");
        }
        const preview = job.preview = { url: address.origin, revision: artifact.revision };
        child.once("exit", () => { void dispose(item, job).catch(console.error); });
        return preview;
      }
      await delay(100);
    }
    throw new RequestError(502, "The checked preview did not become ready.");
  }

  return {
    state: (item: string) => ({ preview: jobs.get(item)?.preview ?? null }),
    start(item: string, artifact: Artifact) {
      return Effect.tryPromise({
        try: async () => {
          if (jobs.has(item)) throw new RequestError(409, "Stop the current preview before starting another.");
          const job: Job = { cancelled: false, done: Promise.resolve().then(() => launch(item, job, artifact)) };
          jobs.set(item, job);
          try {
            return { preview: await job.done };
          } catch (error) {
            await dispose(item, job);
            throw error;
          }
        },
        catch: (error) => error instanceof RequestError ? error : new RequestError(502, "Could not start the candidate preview."),
      });
    },
    async stop(item: string) {
      const job = jobs.get(item);
      if (job) {
        job.cancelled = true;
        if (job.child) await stopService(job.child);
        await job.done.catch(() => {});
        await dispose(item, job);
      }
      return { preview: null };
    },
    async close() {
      await Promise.allSettled([...jobs.keys()].map((item) => this.stop(item)));
    },
  };
}
