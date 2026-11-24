import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { RequestError, WorkItem } from "../shared/protocol.ts";
import type { CandidateInput, TaskInput } from "../shared/work-nodes.ts";
import { ModelPreference, type ModelChoice } from "../shared/providers.ts";
import { openDatabase } from "./database.ts";
import { addWorktree, createWorktree, forkRevision, git, repositoryRoot, reviewTree } from "./git-worktrees.ts";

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
  CREATE TABLE IF NOT EXISTS work_item_nodes (
    id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, kind TEXT NOT NULL, revision TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS work_item_node_parent ON work_item_nodes(parent_id);
  CREATE TABLE IF NOT EXISTS model_preference (
    id INTEGER PRIMARY KEY CHECK(id = 1), provider TEXT NOT NULL, model TEXT NOT NULL
  ) STRICT;`);
  const itemRows = `SELECT work_items.id, title, prompt, worktree, node.parent_id AS parentId, node.kind, node.revision
    FROM work_items LEFT JOIN work_item_nodes AS node ON node.id = work_items.id`;
  const getById = db.prepare(itemRows + " WHERE work_items.id = ?");
  const getTitle = db.prepare("SELECT title FROM work_items WHERE id = ?");
  const getAll = db.prepare(itemRows + " ORDER BY work_items.rowid DESC");
  const insert = db.prepare("INSERT INTO work_items (id, title, prompt, worktree) VALUES (?, ?, ?, ?)");
  const setSource = db.prepare("INSERT INTO work_item_sources (id, repository, branch, base, accepted) VALUES (?, ?, ?, ?, ?)");
  const getSource = db.prepare("SELECT repository, branch, base, accepted FROM work_item_sources WHERE id = ?");
  const insertNode = db.prepare("INSERT INTO work_item_nodes VALUES (?, ?, ?, ?)");
  const preference = db.prepare("SELECT provider, model FROM model_preference");
  const savePreference = db.prepare("INSERT INTO model_preference VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, model = excluded.model");

  const decodeItem = (row: Record<string, unknown>) =>
    Schema.decodeUnknownSync(WorkItem)({ ...row, ...(row.parentId ? { node: row } : {}) });

  function source(id: string) {
    const row = getSource.get(id);
    return row ? Schema.decodeUnknownSync(WorktreeSource)(row) : null;
  }

  function save(item: WorkItem, managed: typeof WorktreeSource.Type) {
    db.exec("BEGIN IMMEDIATE");
    try {
      insert.run(item.id, item.title, item.prompt, item.worktree);
      setSource.run(item.id, managed.repository, managed.branch, managed.base, managed.accepted);
      if (item.node) insertNode.run(item.id, item.node.parentId, item.node.kind, item.node.revision);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    close: () => db.close(),
    list: (query?: string) => {
      const items = getAll.all().map(decodeItem);
      const titleQuery = query?.toLowerCase();
      return titleQuery ? items.filter((item) => item.title.toLowerCase().includes(titleQuery)) : items;
    },
    title: (id: string) => getTitle.get(id)?.title as string | undefined,
    get: (id: string) => Effect.gen(function* () {
      const row = getById.get(id);
      if (!row) return yield* Effect.fail(new RequestError(404, "Work Item not found."));
      return decodeItem(row);
    }),
    source,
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
        save(item, source);
        return item;
      }),
    createNode(parent: WorkItem, input: TaskInput | CandidateInput) {
      return Effect.gen(function* () {
        const managed = source(parent.id);
        if (!managed) return yield* Effect.fail(new RequestError(409, "Create a managed Work Item to add tasks or candidates."));
        const base = "source" in input && input.source.kind === "reviewed"
          ? yield* forkRevision(parent.worktree, input.source, input.title)
          : managed.base;
        const id = randomUUID();
        const worktree = yield* addWorktree(managed.repository, join(stateDir, "worktrees"), id, base);
        const item: WorkItem = {
          id, title: input.title, prompt: input.prompt, worktree,
          node: { parentId: parent.id, kind: "source" in input ? "candidate" : "task", revision: base },
        };
        yield* Effect.try({
          try: () => save(item, { ...managed, base }),
          catch: () => new RequestError(500, "Could not record the new worktree."),
        }).pipe(Effect.tapError(() => git(managed.repository, ["worktree", "remove", "--force", "--", worktree]).pipe(
          Effect.andThen(git(managed.repository, ["branch", "-D", "codex/svipper-" + id])),
          Effect.ignore,
        )));
        return item;
      });
    },
  };
}

export const gitChanges = reviewTree;
