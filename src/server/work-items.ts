import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { RequestError, WorkItem, WorkItems } from "../shared/protocol.ts";
import { ModelPreference, type ModelChoice } from "../shared/providers.ts";
import { openDatabase } from "./database.ts";
import { createWorktree, repositoryRoot, reviewTree } from "./git-worktrees.ts";

export const WorktreeSource = Schema.Struct({
  repository: Schema.String,
  branch: Schema.String,
  base: Schema.String,
  accepted: Schema.NullOr(Schema.String),
});

export function workItemStore(path: string, stateDir: string, ownRepository: string) {
  const db = openDatabase(path);
  db.exec(`CREATE TABLE IF NOT EXISTS work_items (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, worktree TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS work_item_sources (
    id TEXT PRIMARY KEY, repository TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL, accepted TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS model_preference (
    id INTEGER PRIMARY KEY CHECK(id = 1), provider TEXT NOT NULL, model TEXT NOT NULL
  ) STRICT;`);
  const getById = db.prepare("SELECT id, title, prompt, worktree FROM work_items WHERE id = ?");
  const getTitle = db.prepare("SELECT title FROM work_items WHERE id = ?");
  const getAll = db.prepare("SELECT id, title, prompt, worktree FROM work_items ORDER BY rowid DESC");
  const insert = db.prepare("INSERT INTO work_items (id, title, prompt, worktree) VALUES (?, ?, ?, ?)");
  const setSource = db.prepare("INSERT INTO work_item_sources (id, repository, branch, base, accepted) VALUES (?, ?, ?, ?, ?)");
  const getSource = db.prepare("SELECT repository, branch, base, accepted FROM work_item_sources WHERE id = ?");
  const preference = db.prepare("SELECT provider, model FROM model_preference");
  const savePreference = db.prepare("INSERT INTO model_preference VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, model = excluded.model");

  return {
    close: () => db.close(),
    list: (query?: string) => {
      const items = Schema.decodeUnknownSync(WorkItems)(getAll.all());
      const titleQuery = query?.toLowerCase();
      return titleQuery ? items.filter((item) => item.title.toLowerCase().includes(titleQuery)) : items;
    },
    title: (id: string) => getTitle.get(id)?.title as string | undefined,
    get: (id: string) => Effect.gen(function* () {
      const row = getById.get(id);
      if (!row) return yield* Effect.fail(new RequestError(404, "Work Item not found."));
      return Schema.decodeUnknownSync(WorkItem)(row);
    }),
    source: (id: string) => {
      const row = getSource.get(id);
      return row ? Schema.decodeUnknownSync(WorktreeSource)(row) : null;
    },
    model: () => Schema.decodeUnknownSync(ModelPreference)({ selected: preference.get() ?? null }),
    saveModel: (model: ModelChoice) => {
      savePreference.run(model.provider, model.model);
      return { selected: model };
    },
    create: (input: { title: string; prompt: string } & ({ worktree: string } | { repository: string; branch: string })) =>
      Effect.gen(function* () {
        const id = randomUUID();
        if ("worktree" in input) {
          const worktree = yield* repositoryRoot(input.worktree);
          const item = { id, title: input.title, prompt: input.prompt, worktree };
          insert.run(id, item.title, item.prompt, worktree);
          return item;
        }
        const source = yield* createWorktree(input.repository, input.branch, join(stateDir, "worktrees"), id, ownRepository);
        const item = { id, title: input.title, prompt: input.prompt, worktree: source.worktree };
        db.exec("BEGIN IMMEDIATE");
        try {
          insert.run(id, item.title, item.prompt, item.worktree);
          setSource.run(id, source.repository, source.branch, source.base, source.accepted);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return item;
      }),
  };
}

export const gitChanges = reviewTree;
