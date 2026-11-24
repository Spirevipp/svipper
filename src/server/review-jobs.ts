import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { BuildRecord, type BuildState } from "../shared/workspace.ts";
import { Release, requestJson, RequestError, runRequest, type WorkItem } from "../shared/protocol.ts";
import { openDatabase } from "./database.ts";
import { commitReview, currentHead, git, reviewTree } from "./git-worktrees.ts";
import type { WorktreeSource } from "./work-items.ts";

type Source = typeof WorktreeSource.Type;

function runCommand(directory: string, args: string[], onOutput: (text: string) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(PATH|HOME|USER|TMPDIR|TMP|TEMP|SystemRoot|LOCALAPPDATA|XDG_.*|LANG|LC_.*|CI)$/i.test(name)));
    // pnpm is the project package manager. No shell or browser-supplied arguments are used.
    const child = spawn("pnpm", args, {
      cwd: directory, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32",
    });
    const stop = () => {
      if (!child.pid) return;
      try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM"); } catch { /* already stopped */ }
    };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.stdout.on("data", (chunk: Buffer) => onOutput(chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => onOutput(chunk.toString()));
    child.once("error", reject);
    child.once("close", (code) => {
      signal.removeEventListener("abort", stop);
      if (code === 0 && !signal.aborted) resolve();
      else reject(new Error(signal.aborted ? "The build was interrupted." : `pnpm ${args[0]} exited with code ${code ?? "signal"}.`));
    });
  });
}

export function reviewJobs(stateDir: string, ownRepository: string, dependencies: string) {
  const db = openDatabase(join(stateDir, "reviews.sqlite"));
  db.exec(`CREATE TABLE IF NOT EXISTS reviews (
    item TEXT PRIMARY KEY, status TEXT NOT NULL, log TEXT NOT NULL, tree TEXT NOT NULL,
    commit_id TEXT, directory TEXT NOT NULL, message TEXT NOT NULL, owner INTEGER
  ) STRICT;`);
  const columns = db.prepare("PRAGMA table_info(reviews)").all();
  if (!columns.some((column) => column.name === "owner")) db.exec("ALTER TABLE reviews ADD COLUMN owner INTEGER;");
  const lookup = db.prepare("SELECT status, log, tree, commit_id AS commitId, directory, message, owner FROM reviews WHERE item = ?");
  const record = db.prepare(`INSERT INTO reviews (item, status, log, tree, commit_id, directory, message, owner)
    VALUES (?, 'building', '', ?, ?, ?, 'Preparing checked source.', ?)
    ON CONFLICT(item) DO UPDATE SET status='building', log='', tree=excluded.tree,
    commit_id=excluded.commit_id, directory=excluded.directory, message=excluded.message, owner=excluded.owner
    WHERE reviews.status NOT IN ('building', 'applied')`);
  const status = db.prepare("UPDATE reviews SET status=?, message=? WHERE item=?");
  const log = db.prepare("UPDATE reviews SET log=substr(log || ?, -100000) WHERE item=?");
  const jobs = new Map<string, { controller: AbortController; completion: Promise<void> }>();
  const applying = new Set<string>();

  function processAlive(pid: unknown) {
    if (typeof pid !== "number" || pid < 2) return false;
    if (pid === process.pid) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  }

  function state(item: string, source: Source | null): BuildState {
    let row = lookup.get(item);
    if (row?.status === "building" && !jobs.has(item) && (row.owner === process.pid || !processAlive(row.owner))) {
      status.run("failed", "The app restarted during checks. Review the work and try again.", item);
      row = lookup.get(item);
    }
    const build = row ? Schema.decodeUnknownSync(BuildRecord)({ ...row, commit: row.commitId }) : null;
    return { build, canApply: source?.repository === ownRepository };
  }

  async function checkedSource(directory: string, itemId: string, source: Source, commit: string, signal: AbortSignal) {
    const checkout = join(directory, "source");
    const stage = join(directory, "release");
    const write = (text: string) => log.run(text, itemId);
    const run = (args: string[]) => runCommand(checkout, args, write, signal);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await runRequest(git(source.repository, ["worktree", "add", "--detach", "--", checkout, commit]));
    try {
      for (const file of ["pnpm-lock.yaml", "pnpm-workspace.yaml"]) {
        const expected = await readFile(join(dependencies, file));
        const actual = await readFile(join(checkout, file));
        if (!expected.equals(actual)) throw new Error("Dependency changes need a checked install and a planned restart.");
      }
      write("Installing the reviewed lockfile from the local package store.\n");
      await run(["install", "--offline", "--frozen-lockfile", "--ignore-scripts", "--ignore-pnpmfile"]);
      await run(["build"]);
      await run(["test"]);
      await cp(join(checkout, "dist"), stage, { recursive: true });
    } finally {
      await runRequest(git(source.repository, ["worktree", "remove", "--force", "--", checkout]));
    }
  }

  return {
    state,
    busy: (id: string) => state(id, null).build?.status === "building" || applying.has(id),
    start(item: WorkItem, source: Source | null, tree: string) {
      return Effect.gen(function* () {
        if (!source || source.repository !== ownRepository) return yield* Effect.fail(new RequestError(409, "Create a managed Work Item for the Svipper repository to build updates."));
        const previousStatus = state(item.id, source).build?.status;
        if (previousStatus === "building" || applying.has(item.id)) return yield* Effect.fail(new RequestError(409, "This Work Item already has an update in progress."));
        if (previousStatus === "applied") return yield* Effect.fail(new RequestError(409, "Create another Work Item for the next update."));
        const snapshot = yield* reviewTree(item.worktree);
        if (snapshot.tree !== tree || (!snapshot.diff && item.node?.kind !== "candidate") || (yield* currentHead(item.worktree)) !== source.base) {
          return yield* Effect.fail(new RequestError(409, "The worktree changed or has no changes. Review it again."));
        }
        const commit = yield* commitReview(item.worktree, tree, source.base, item.title);
        if (jobs.has(item.id) || applying.has(item.id)) return yield* Effect.fail(new RequestError(409, "This Work Item already has an update in progress."));
        const directory = join(stateDir, "builds", randomUUID());
        const prior = lookup.get(item.id)?.directory as string | undefined;
        if (!record.run(item.id, tree, commit, directory, process.pid).changes) {
          return yield* Effect.fail(new RequestError(409, "This Work Item already has an update in progress."));
        }
        const controller = new AbortController();
        const completion = checkedSource(directory, item.id, source, commit, controller.signal).then(() => {
          status.run("ready", "Checks passed. This build is ready to apply.", item.id);
        }, (error: unknown) => {
          status.run("failed", error instanceof Error ? error.message : "Checks failed.", item.id);
        }).finally(() => jobs.delete(item.id));
        jobs.set(item.id, { controller, completion });
        if (prior) yield* Effect.promise(() => rm(prior, { recursive: true, force: true }));
        return state(item.id, source);
      });
    },
    artifact(item: WorkItem, source: Source | null, tree: string) {
      return Effect.gen(function* () {
        const found = lookup.get(item.id);
        if (!source || !found?.commitId || !["ready", "applied"].includes(String(found.status)) || found.tree !== tree) {
          return yield* Effect.fail(new RequestError(409, "Check and build the candidate before previewing it."));
        }
        const snapshot = yield* reviewTree(item.worktree);
        if (snapshot.tree !== tree || snapshot.head !== source.base) {
          return yield* Effect.fail(new RequestError(409, "The candidate changed. Review and build it again."));
        }
        return {
          directory: join(String(found.directory), "release"), revision: String(found.commitId), repository: source.repository,
        };
      });
    },
    apply(item: WorkItem, source: Source | null, tree: string) {
      return Effect.gen(function* () {
        const found = lookup.get(item.id);
        if (!source || source.repository !== ownRepository || found?.status !== "ready" || found.tree !== tree || applying.has(item.id)) {
          return yield* Effect.fail(new RequestError(409, "Review and build the changes before applying."));
        }
        applying.add(item.id);
        return yield* Effect.gen(function* () {
          const snapshot = yield* reviewTree(item.worktree);
          if (snapshot.tree !== tree || (yield* currentHead(item.worktree)) !== source.base) {
            return yield* Effect.fail(new RequestError(409, "The worktree changed since the checks. Review and build again."));
          }
          const control = yield* Effect.tryPromise({
            try: async () => JSON.parse(await readFile(join(stateDir, "control.json"), "utf8")) as { origin: string; token: string },
            catch: () => new RequestError(503, "The supervisor is unavailable."),
          });
          const result = yield* requestJson(Release, control.origin + "/_svipper/apply", {
            method: "POST",
            headers: { authorization: `Bearer ${control.token}`, "content-type": "application/json" },
            body: JSON.stringify({
              directory: join(String(found.directory), "release"),
              acceptance: { commit: found.commitId, previous: source.accepted },
            }),
          });
          status.run("applied", "The checked build is active.", item.id);
          return result;
        }).pipe(Effect.ensuring(Effect.sync(() => { applying.delete(item.id); })));
      });
    },
    async close() {
      for (const { controller } of jobs.values()) controller.abort();
      await Promise.allSettled([...jobs.values()].map(({ completion }) => completion));
      db.close();
    },
  };
}
