import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { RequestError, WorkItem, type WorkItemInput } from "../shared/protocol.ts";
import type { CandidateInput, TaskInput } from "../shared/work-nodes.ts";
import { CandidateDecision, type CandidateDecisionInput } from "../shared/comparison.ts";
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
  CREATE TABLE IF NOT EXISTS work_item_guidance (
    id TEXT PRIMARY KEY, discussion INTEGER NOT NULL, planning INTEGER NOT NULL, splitting INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS task_plan_adoptions (
    id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, ready INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS adopted_tasks (
    plan_id TEXT NOT NULL, task_key TEXT NOT NULL, item_id TEXT NOT NULL UNIQUE, PRIMARY KEY(plan_id, task_key)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS candidate_decisions (
    root_id TEXT NOT NULL, chosen TEXT NOT NULL, passed_over TEXT NOT NULL, reason TEXT NOT NULL, recorded_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS candidate_decision_root ON candidate_decisions(root_id);
  CREATE TABLE IF NOT EXISTS model_preference (
    id INTEGER PRIMARY KEY CHECK(id = 1), provider TEXT NOT NULL, model TEXT NOT NULL
  ) STRICT;`);
  const itemRows = `SELECT work_items.id, title, prompt, worktree, node.parent_id AS parentId, node.kind, node.revision,
    guidance.discussion, guidance.planning, guidance.splitting
    FROM work_items LEFT JOIN work_item_nodes AS node ON node.id = work_items.id
    LEFT JOIN work_item_guidance AS guidance ON guidance.id = work_items.id`;
  const getById = db.prepare(itemRows + " WHERE work_items.id = ?");
  const getTitle = db.prepare("SELECT title FROM work_items WHERE id = ?");
  const getAll = db.prepare(itemRows + " ORDER BY work_items.rowid DESC");
  const insert = db.prepare("INSERT INTO work_items (id, title, prompt, worktree) VALUES (?, ?, ?, ?)");
  const setSource = db.prepare("INSERT INTO work_item_sources (id, repository, branch, base, accepted) VALUES (?, ?, ?, ?, ?)");
  const getSource = db.prepare("SELECT repository, branch, base, accepted FROM work_item_sources WHERE id = ?");
  const insertNode = db.prepare("INSERT INTO work_item_nodes VALUES (?, ?, ?, ?)");
  const insertGuidance = db.prepare("INSERT INTO work_item_guidance VALUES (?, ?, ?, ?)");
  const beginAdoption = db.prepare("INSERT OR IGNORE INTO task_plan_adoptions VALUES (?, ?, 0)");
  const finishAdoption = db.prepare("UPDATE task_plan_adoptions SET ready=1 WHERE id=?");
  const adoptionStatus = db.prepare("SELECT ready FROM task_plan_adoptions WHERE id=?");
  const adoptionInProgress = db.prepare("SELECT id FROM task_plan_adoptions WHERE parent_id=? AND ready=0");
  const assigned = db.prepare("INSERT INTO adopted_tasks VALUES (?, ?, ?)");
  const adopted = db.prepare(itemRows + " JOIN adopted_tasks AS adopted ON adopted.item_id = work_items.id WHERE adopted.plan_id=? AND adopted.task_key=?");
  const pending = db.prepare(`SELECT 1 FROM adopted_tasks JOIN task_plan_adoptions AS plan ON plan.id=adopted_tasks.plan_id
    WHERE item_id=? AND plan.ready=0`);
  const insertDecision = db.prepare("INSERT INTO candidate_decisions VALUES (?, ?, ?, ?, ?)");
  const decisionFields = "chosen, passed_over AS passedOver, reason, recorded_at AS recordedAt";
  const decision = db.prepare(`SELECT ${decisionFields} FROM candidate_decisions WHERE root_id=? ORDER BY rowid DESC LIMIT 1`);
  const decisions = db.prepare(`SELECT root_id AS rootId, ${decisionFields} FROM candidate_decisions
    WHERE rowid IN (SELECT MAX(rowid) FROM candidate_decisions GROUP BY root_id)`);
  const preference = db.prepare("SELECT provider, model FROM model_preference");
  const savePreference = db.prepare("INSERT INTO model_preference VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, model = excluded.model");

  const decodeItem = (row: Record<string, unknown>) => Schema.decodeUnknownSync(WorkItem)({
    ...row,
    ...(row.parentId ? { node: row } : {}),
    ...(row.discussion === null ? {} : { guidance: {
      discussion: row.discussion === 1, planning: row.planning === 1, splitting: row.splitting === 1,
    }}),
  });
  const readDecision = Schema.decodeUnknownSync(CandidateDecision);

  function source(id: string) {
    const row = getSource.get(id);
    return row ? Schema.decodeUnknownSync(WorktreeSource)(row) : null;
  }

  function save(item: WorkItem, managed: typeof WorktreeSource.Type | null, adoption?: { plan: string; key: string }) {
    db.exec("BEGIN IMMEDIATE");
    try {
      insert.run(item.id, item.title, item.prompt, item.worktree);
      if (managed) setSource.run(item.id, managed.repository, managed.branch, managed.base, managed.accepted);
      if (item.node) insertNode.run(item.id, item.node.parentId, item.node.kind, item.node.revision);
      if (adoption) assigned.run(adoption.plan, adoption.key, item.id);
      if (item.guidance) insertGuidance.run(item.id, ...[
        item.guidance.discussion, item.guidance.planning, item.guidance.splitting,
      ].map(Number));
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
    root(item: WorkItem) {
      let node = item;
      while (node.node) {
        const parent = getById.get(node.node.parentId);
        if (!parent) return node;
        node = decodeItem(parent);
      }
      return node;
    },
    decision(id: string) {
      const row = decision.get(id);
      return row ? readDecision(row) : null;
    },
    decisions: () => decisions.all().map((row) => ({ rootId: String(row.rootId), ...readDecision(row) })),
    choose(root: string, input: CandidateDecisionInput) {
      const recordedAt = new Date().toISOString();
      const result = { ...input, recordedAt };
      insertDecision.run(root, input.chosen, input.passedOver, input.reason, recordedAt);
      return result;
    },
    model: () => Schema.decodeUnknownSync(ModelPreference)({ selected: preference.get() ?? null }),
    saveModel: (model: ModelChoice) => {
      savePreference.run(model.provider, model.model);
      return { selected: model };
    },
    create: (input: WorkItemInput) =>
      Effect.gen(function* () {
        const id = randomUUID();
        const fields = { id, title: input.title, prompt: input.prompt, ...(input.guidance ? { guidance: input.guidance } : {}) };
        if ("worktree" in input) {
          const worktree = yield* repositoryRoot(input.worktree);
          const item = { ...fields, worktree };
          save(item, null);
          return item;
        }
        const source = yield* createWorktree(input.repository, input.branch, join(stateDir, "worktrees"), id, ownRepository);
        const item = { ...fields, worktree: source.worktree };
        save(item, source);
        return item;
      }),
    beginPlan(id: string, parent: string) {
      const running = adoptionInProgress.get(parent);
      if (running && running.id !== id) throw new RequestError(409, "Finish adopting the earlier task plan first.");
      beginAdoption.run(id, parent);
      return adoptionStatus.get(id)?.ready === 1;
    },
    finishPlan: (id: string) => { finishAdoption.run(id); },
    planPending: (item: string) => !!pending.get(item),
    adoptingPlan: (parent: string) => !!adoptionInProgress.get(parent),
    createNode(parent: WorkItem, input: TaskInput | CandidateInput, adoption?: { plan: string; key: string }) {
      return Effect.gen(function* () {
        if (adoption) {
          const existing = adopted.get(adoption.plan, adoption.key);
          if (existing) return decodeItem(existing);
        }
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
          try: () => save(item, { ...managed, base }, adoption),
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
