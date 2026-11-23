import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import { Effect, Schema } from "effect";
import { RequestError, WorkItem, WorkItems } from "../shared/protocol.ts";
import { openDatabase } from "./database.ts";

const exec = promisify(execFile);

const git = (worktree: string, args: string[]) => Effect.tryPromise({
  try: async () => (await exec("git", ["-C", worktree, ...args], { maxBuffer: 2_000_000 })).stdout,
  catch: () => new RequestError(400, "Could not read the Git worktree. Check the path and size of the changes."),
});

export function workItemStore(path: string) {
  const db = openDatabase(path);
  db.exec(`CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, worktree TEXT NOT NULL
  ) STRICT;`);
  const getById = db.prepare("SELECT id, title, prompt, worktree FROM work_items WHERE id = ?");
  const getAll = db.prepare("SELECT id, title, prompt, worktree FROM work_items ORDER BY rowid DESC");
  const insert = db.prepare("INSERT INTO work_items (id, title, prompt, worktree) VALUES (?, ?, ?, ?)");
  return {
    close: () => db.close(),
    list: () => Schema.decodeUnknownSync(WorkItems)(getAll.all()),
    get: (id: string) => Effect.gen(function* () {
      const row = getById.get(id);
      if (!row) return yield* Effect.fail(new RequestError(404, "Work Item not found."));
      return Schema.decodeUnknownSync(WorkItem)(row);
    }),
    create: (input: Omit<WorkItem, "id">) => Effect.gen(function* () {
      if (!isAbsolute(input.worktree)) {
        return yield* Effect.fail(new RequestError(400, "Enter an absolute Git worktree path."));
      }
      const root = yield* git(input.worktree, ["rev-parse", "--show-toplevel"]);
      const worktree = yield* Effect.tryPromise({
        try: () => realpath(root.trimEnd()),
        catch: () => new RequestError(400, "The Git worktree is unavailable."),
      });
      const row = { ...input, id: randomUUID(), worktree };
      insert.run(row.id, row.title, row.prompt, row.worktree);
      return row;
    }),
  };
}

export const gitChanges = (worktree: string) => Effect.gen(function* () {
  const status = yield* git(worktree, ["status", "--short"]);
  const diff = yield* git(worktree, ["diff", "--no-ext-diff", "--no-textconv", "HEAD", "--"]);
  return { status, diff };
});
