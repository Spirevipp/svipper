import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { AgentActivity } from "../shared/agent-activity.ts";
import { TaskPlan, type TaskProposal } from "../shared/task-plan.ts";
import { Output, Outputs, RequestError, Run, type RunStatus, TurnInput, type TurnMode } from "../shared/protocol.ts";
import { openDatabase } from "./database.ts";

const activeStates = "'starting', 'running', 'stopping'";
const sessionStates = `${activeStates}, 'waiting'`;
const unfinishedStates = `${sessionStates}, 'queued'`;

export function agentStore(path: string) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (item_id TEXT PRIMARY KEY, session_id TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL, status TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS run_modes (run_id TEXT PRIMARY KEY, mode TEXT NOT NULL) STRICT;
    DROP INDEX IF EXISTS one_active_run;
    CREATE INDEX IF NOT EXISTS runs_by_status ON runs(status);
    CREATE UNIQUE INDEX IF NOT EXISTS one_scheduled_run_per_item ON runs(item_id)
      WHERE status IN (${unfinishedStates});
    DROP INDEX IF EXISTS one_unfinished_run_per_item;
    CREATE TABLE IF NOT EXISTS queued_turns (
      run_id TEXT PRIMARY KEY, input TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS run_worktrees (run_id TEXT PRIMARY KEY, worktree TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS runs_by_worktree ON run_worktrees(worktree);
    INSERT OR IGNORE INTO run_worktrees
      SELECT run_id, json_extract(input, '$.item.worktree') FROM queued_turns;
    CREATE TABLE IF NOT EXISTS execution_limit (id INTEGER PRIMARY KEY CHECK(id=1), maximum INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS work_item_completion (item_id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS task_plan_requests (run_id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS task_plans (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL, proposal TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS task_plans_by_item ON task_plans(item_id);
    CREATE TABLE IF NOT EXISTS work_item_prerequisites (
      item_id TEXT NOT NULL, prerequisite_id TEXT NOT NULL,
      PRIMARY KEY (item_id, prerequisite_id), CHECK (item_id <> prerequisite_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS output (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL, run_id TEXT NOT NULL,
      kind TEXT NOT NULL, text TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS item_output ON output(item_id, sequence);
  `);
  const runColumns = "id, item_id AS workItemId, status";
  const activityColumns = `${runColumns}, (SELECT mode FROM run_modes WHERE run_id = runs.id) AS mode`;
  const latest = db.prepare(`SELECT ${runColumns} FROM runs WHERE item_id = ? ORDER BY rowid DESC LIMIT 1`);
  const active = db.prepare(`SELECT ${activityColumns} FROM runs WHERE status IN (${activeStates}) ORDER BY rowid`);
  const activeCount = db.prepare(`SELECT COUNT(*) AS count FROM runs WHERE status IN (${activeStates})`);
  const limit = db.prepare("SELECT maximum FROM execution_limit WHERE id=1");
  const setLimit = db.prepare("INSERT INTO execution_limit VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET maximum=excluded.maximum");
  const workspaceBusy = db.prepare(`SELECT 1 FROM runs JOIN run_worktrees AS workspace ON workspace.run_id=runs.id
    WHERE workspace.worktree=? AND status IN (${sessionStates}) LIMIT 1`);
  const assignWorkspace = db.prepare("INSERT INTO run_worktrees VALUES (?, ?)");
  const setWorkspace = db.prepare("INSERT INTO run_worktrees VALUES (?, ?) ON CONFLICT(run_id) DO UPDATE SET worktree=excluded.worktree");
  const pendingWorkspaces = db.prepare(`SELECT run_id AS runId, worktree FROM run_worktrees JOIN runs ON runs.id=run_worktrees.run_id
    WHERE status IN (${unfinishedStates})`);
  const unfinished = db.prepare(`SELECT ${activityColumns} FROM runs WHERE status IN (${sessionStates}) ORDER BY rowid DESC`);
  const queued = db.prepare(`SELECT ${activityColumns} FROM runs WHERE status = 'queued' ORDER BY rowid`);
  const recent = db.prepare(`SELECT ${activityColumns} FROM runs
    WHERE status IN ('completed', 'stopped', 'failed', 'interrupted') ORDER BY rowid DESC LIMIT 10`);
  const bySession = db.prepare(`SELECT ${runColumns} FROM runs
    WHERE item_id = (SELECT item_id FROM sessions WHERE session_id = ?)
    AND status IN (${sessionStates})`);
  const current = db.prepare(`SELECT ${runColumns} FROM runs WHERE item_id = ? AND status IN (${unfinishedStates})`);
  const sessionByItem = db.prepare("SELECT session_id FROM sessions WHERE item_id = ?");
  const setSession = db.prepare("INSERT INTO sessions VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET session_id = excluded.session_id");
  const insertRun = db.prepare("INSERT INTO runs VALUES (?, ?, ?)");
  const enqueue = db.prepare("INSERT INTO queued_turns VALUES (?, ?)");
  const nextQueued = db.prepare(`SELECT ${runColumns}, queued_turns.input FROM runs
    JOIN queued_turns ON queued_turns.run_id = runs.id
    JOIN run_worktrees AS workspace ON workspace.run_id = runs.id
    WHERE status = 'queued' AND NOT EXISTS (
      SELECT 1 FROM work_item_prerequisites AS edge
      LEFT JOIN work_item_completion AS result ON result.item_id = edge.prerequisite_id
      WHERE edge.item_id = runs.item_id AND result.item_id IS NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM runs AS occupied JOIN run_worktrees AS other ON other.run_id = occupied.id
      WHERE other.worktree = workspace.worktree AND occupied.status IN (${sessionStates})
    ) ORDER BY runs.rowid LIMIT 1`);
  const removeQueued = db.prepare("DELETE FROM queued_turns WHERE run_id = ?");
  const isComplete = db.prepare("SELECT 1 FROM work_item_completion WHERE item_id = ?");
  const prerequisites = db.prepare(`SELECT edge.prerequisite_id AS id, result.item_id IS NOT NULL AS complete
    FROM work_item_prerequisites AS edge LEFT JOIN work_item_completion AS result ON result.item_id = edge.prerequisite_id
    WHERE edge.item_id = ? ORDER BY edge.rowid`);
  const clearPrerequisites = db.prepare("DELETE FROM work_item_prerequisites WHERE item_id = ?");
  const addPrerequisite = db.prepare("INSERT INTO work_item_prerequisites VALUES (?, ?)");
  const markComplete = db.prepare("INSERT OR IGNORE INTO work_item_completion VALUES (?)");
  const reopen = db.prepare("DELETE FROM work_item_completion WHERE item_id = ?");
  const reaches = db.prepare(`WITH RECURSIVE ancestors(id) AS (
      VALUES (?) UNION SELECT edge.prerequisite_id FROM work_item_prerequisites AS edge JOIN ancestors ON edge.item_id = ancestors.id
    ) SELECT 1 FROM ancestors WHERE id = ? LIMIT 1`);
  const insertMode = db.prepare("INSERT INTO run_modes VALUES (?, ?)");
  const updateRun = db.prepare("UPDATE runs SET status = ? WHERE id = ?");
  const insertOutput = db.prepare("INSERT INTO output (item_id, run_id, kind, text) VALUES (?, ?, ?, ?)");
  const readOutput = db.prepare(`SELECT sequence, run_id AS runId, kind, text FROM output
    WHERE item_id = ? AND sequence > ? ORDER BY sequence LIMIT 250`);
  const recentChat = db.prepare(`SELECT run_id AS runId, kind, substr(text, -12000) AS text FROM output WHERE item_id = ?
    AND kind IN ('prompt', 'text') ORDER BY sequence DESC LIMIT 160`);
  const graphRuns = db.prepare(`SELECT ${runColumns} FROM runs
    WHERE rowid IN (SELECT MAX(rowid) FROM runs GROUP BY item_id)`);
  const graphCompletion = db.prepare("SELECT item_id AS id FROM work_item_completion");
  const graphEdges = db.prepare(`SELECT item_id AS itemId, prerequisite_id AS prerequisiteId
    FROM work_item_prerequisites ORDER BY rowid`);
  const allowTaskPlan = db.prepare("INSERT OR IGNORE INTO task_plan_requests VALUES (?)");
  const taskPlanAllowed = db.prepare("SELECT 1 FROM task_plan_requests WHERE run_id = ?");
  const insertTaskPlan = db.prepare("INSERT INTO task_plans VALUES (?, ?, ?)");
  const latestTaskPlan = db.prepare("SELECT id, proposal FROM task_plans WHERE item_id = ? ORDER BY rowid DESC LIMIT 1");
  const taskPlanById = db.prepare("SELECT id, proposal FROM task_plans WHERE item_id = ? AND id = ?");
  const decodeRun = (row: unknown) => row ? Schema.decodeUnknownSync(Run)(row) : null;
  const decodePlan = (row: { id?: unknown; proposal?: unknown } | undefined) =>
    row ? Schema.decodeUnknownSync(TaskPlan)({ ...JSON.parse(String(row.proposal)), id: row.id }) : null;

  function append(run: Run, kind: Output["kind"], text: string) {
    insertOutput.run(run.workItemId, run.id, kind, text);
  }

  function transaction<T>(write: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function record(workItemId: string, prompt: string, mode: TurnMode | undefined, status: "starting" | "queued", worktree?: string): Run {
    if (current.get(workItemId)) throw new RequestError(409, "This Work Item already has an unfinished turn.");
    if (isComplete.get(workItemId)) throw new RequestError(409, "Reopen this Work Item before starting another turn.");
    const run = { id: randomUUID(), workItemId, status };
    insertRun.run(run.id, workItemId, status);
    if (worktree) assignWorkspace.run(run.id, worktree);
    if (mode) insertMode.run(run.id, mode);
    append(run, "prompt", prompt);
    return run;
  }

  function readiness(item: string) {
    return {
      complete: !!isComplete.get(item),
      prerequisites: prerequisites.all(item).map((edge) => ({ id: String(edge.id), complete: edge.complete === 1 })),
    };
  }

  function requireReady(item: string) {
    if (readiness(item).prerequisites.some((edge) => !edge.complete)) {
      throw new RequestError(409, "This Work Item is waiting for its prerequisites.");
    }
  }

  const allowedTurns = () => Number(limit.get()?.maximum ?? 1);
  const hasCapacity = () => Number(activeCount.get()?.count) < allowedTurns();
  const execution = () => ({ limit: allowedTurns(), running: Schema.decodeUnknownSync(Schema.Array(Run))(active.all()) });

  function transcript(item: string) {
    const messages: { run: string; kind: string; text: string }[] = [];
    for (const entry of recentChat.all(item).reverse()) {
      const previous = messages.at(-1);
      if (previous && previous.run === entry.runId && previous.kind === entry.kind) previous.text += String(entry.text);
      else messages.push({ run: String(entry.runId), kind: String(entry.kind), text: String(entry.text) });
    }
    return messages.map((message) => (message.kind === "prompt" ? "User: " : "Agent: ") + message.text).join("\n\n").slice(-12000);
  }

  return {
    close: () => db.close(),
    active: () => decodeRun(active.get()),
    hasCapacity,
    execution,
    pendingWorkspaces: () => pendingWorkspaces.all().map((row) => ({ runId: String(row.runId), worktree: String(row.worktree) })),
    rememberWorkspace: (runId: string, worktree: string) => { setWorkspace.run(runId, worktree); },
    setLimit(maximum: number) {
      setLimit.run(maximum);
      return execution();
    },
    activity: () => ({
      active: Schema.decodeUnknownSync(AgentActivity.fields.active)(active.get() ?? null),
      executing: Schema.decodeUnknownSync(AgentActivity.fields.executing)(active.all()),
      recent: Schema.decodeUnknownSync(AgentActivity.fields.recent)(recent.all()),
      queued: Schema.decodeUnknownSync(AgentActivity.fields.queued)(queued.all()),
      unfinished: Schema.decodeUnknownSync(AgentActivity.fields.recent)(unfinished.all()),
    }),
    bySession: (sessionId: string) => decodeRun(bySession.get(sessionId)),
    current: (item: string) => decodeRun(current.get(item)),
    readiness,
    setPrerequisites(item: string, prerequisiteIds: readonly string[]) {
      return transaction(() => {
        const run = decodeRun(current.get(item));
        if (run && run.status !== "queued") throw new RequestError(409, "Wait for this Work Item's turn to finish.");
        if (isComplete.get(item)) throw new RequestError(409, "Reopen this Work Item before editing its prerequisites.");
        const unique = [...new Set(prerequisiteIds)];
        if (unique.some((prerequisite) => reaches.get(prerequisite, item))) {
          throw new RequestError(409, "A Work Item cannot depend on itself or form a dependency cycle.");
        }
        clearPrerequisites.run(item);
        for (const prerequisite of unique) addPrerequisite.run(item, prerequisite);
        return readiness(item);
      });
    },
    setCompletion(item: string, complete: boolean) {
      return transaction(() => {
        if (current.get(item)) throw new RequestError(409, "Finish or stop this Work Item's turn first.");
        if (complete) {
          requireReady(item);
          markComplete.run(item);
        } else reopen.run(item);
        return readiness(item);
      });
    },
    session: (item: string) => sessionByItem.get(item)?.session_id as string | undefined,
    rememberSession: (item: string, session: string) => setSession.run(item, session),
    reserve(workItemId: string, prompt: string, mode?: TurnMode, worktree?: string): Run {
      return transaction(() => {
        if (current.get(workItemId)) throw new RequestError(409, "This Work Item already has an unfinished turn.");
        if (!hasCapacity()) throw new RequestError(409, "All execution slots are occupied.");
        if (worktree && workspaceBusy.get(worktree)) throw new RequestError(409, "This worktree is in use by another turn.");
        requireReady(workItemId);
        return record(workItemId, prompt, mode, "starting", worktree);
      });
    },
    enqueue(input: TurnInput) {
      return transaction(() => {
        const run = record(input.item.id, input.prompt, input.mode, "queued", input.item.worktree);
        enqueue.run(run.id, JSON.stringify(input));
        return run;
      });
    },
    claim() {
      return transaction(() => {
        if (!hasCapacity()) return null;
        const row = nextQueued.get();
        if (!row) return null;
        const run = { ...Schema.decodeUnknownSync(Run)(row), status: "starting" } satisfies Run;
        const input = Schema.decodeUnknownSync(TurnInput)(JSON.parse(String(row.input)));
        updateRun.run(run.status, run.id);
        removeQueued.run(run.id);
        return { run, input };
      });
    },
    resume(run: Run) {
      return transaction(() => {
        const parked = decodeRun(current.get(run.workItemId));
        if (parked?.id !== run.id || parked.status !== "waiting" || !hasCapacity()) return false;
        updateRun.run("running", run.id);
        return true;
      });
    },
    cancelQueued(run: Run) {
      return transaction(() => {
        if (!removeQueued.run(run.id).changes) throw new RequestError(409, "This turn has already left the queue.");
        updateRun.run("stopped", run.id);
        append(run, "status", "Removed from the queue.");
        return { ...run, status: "stopped" } satisfies Run;
      });
    },
    status(run: Run, status: RunStatus, detail?: string) {
      return transaction(() => {
        updateRun.run(status, run.id);
        if (detail) append(run, "status", detail);
        return { ...run, status };
      });
    },
    append,
    allowTaskPlan: (run: Run) => { allowTaskPlan.run(run.id); },
    saveTaskPlan(run: Run, proposal: TaskProposal) {
      if (!taskPlanAllowed.get(run.id)) return false;
      insertTaskPlan.run(randomUUID(), run.workItemId, JSON.stringify(proposal));
      return true;
    },
    taskPlan: (item: string, plan: string) => decodePlan(taskPlanById.get(item, plan)),
    graph: () => ({
      runs: Schema.decodeUnknownSync(Schema.Array(Run))(graphRuns.all()),
      completed: graphCompletion.all().map((row) => String(row.id)),
      edges: graphEdges.all(),
    }),
    transcript,
    prerequisiteContext(item: string) {
      let remaining = 16000;
      const context = [];
      for (const { id, complete } of readiness(item).prerequisites) {
        if (!complete) continue;
        const chat = transcript(id);
        if (!chat) continue;
        const excerpt = ("Work Item " + id + "\n" + chat).slice(0, remaining);
        context.push(excerpt);
        remaining -= excerpt.length;
        if (!remaining) break;
      }
      return context.join("\n\n");
    },
    snapshot(item: string, after: number) {
      return {
        run: decodeRun(latest.get(item)), outputs: Schema.decodeUnknownSync(Outputs)(readOutput.all(item, after)),
        readiness: readiness(item), taskPlan: decodePlan(latestTaskPlan.get(item)),
      };
    },
  };
}
