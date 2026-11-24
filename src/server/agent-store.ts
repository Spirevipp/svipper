import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { AgentActivity } from "../shared/agent-activity.ts";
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
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs((1))
      WHERE status IN (${activeStates});
    CREATE UNIQUE INDEX IF NOT EXISTS one_scheduled_run_per_item ON runs(item_id)
      WHERE status IN (${unfinishedStates});
    DROP INDEX IF EXISTS one_unfinished_run_per_item;
    CREATE TABLE IF NOT EXISTS queued_turns (
      run_id TEXT PRIMARY KEY, input TEXT NOT NULL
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
  const active = db.prepare(`SELECT ${activityColumns} FROM runs WHERE status IN (${activeStates})`);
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
    JOIN queued_turns ON queued_turns.run_id = runs.id WHERE status = 'queued' ORDER BY runs.rowid LIMIT 1`);
  const removeQueued = db.prepare("DELETE FROM queued_turns WHERE run_id = ?");
  const insertMode = db.prepare("INSERT INTO run_modes VALUES (?, ?)");
  const updateRun = db.prepare("UPDATE runs SET status = ? WHERE id = ?");
  const insertOutput = db.prepare("INSERT INTO output (item_id, run_id, kind, text) VALUES (?, ?, ?, ?)");
  const readOutput = db.prepare(`SELECT sequence, run_id AS runId, kind, text FROM output
    WHERE item_id = ? AND sequence > ? ORDER BY sequence LIMIT 250`);
  const decodeRun = (row: unknown) => row ? Schema.decodeUnknownSync(Run)(row) : null;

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

  function record(workItemId: string, prompt: string, mode: TurnMode | undefined, status: "starting" | "queued"): Run {
    if (current.get(workItemId)) throw new RequestError(409, "This Work Item already has an unfinished turn.");
    const run = { id: randomUUID(), workItemId, status };
    insertRun.run(run.id, workItemId, status);
    if (mode) insertMode.run(run.id, mode);
    append(run, "prompt", prompt);
    return run;
  }

  return {
    close: () => db.close(),
    active: () => decodeRun(active.get()),
    activity: () => ({
      active: Schema.decodeUnknownSync(AgentActivity.fields.active)(active.get() ?? null),
      recent: Schema.decodeUnknownSync(AgentActivity.fields.recent)(recent.all()),
      queued: Schema.decodeUnknownSync(AgentActivity.fields.queued)(queued.all()),
      unfinished: Schema.decodeUnknownSync(AgentActivity.fields.recent)(unfinished.all()),
    }),
    bySession: (sessionId: string) => decodeRun(bySession.get(sessionId)),
    current: (item: string) => decodeRun(current.get(item)),
    session: (item: string) => sessionByItem.get(item)?.session_id as string | undefined,
    rememberSession: (item: string, session: string) => setSession.run(item, session),
    reserve(workItemId: string, prompt: string, mode?: TurnMode): Run {
      return transaction(() => {
        if (current.get(workItemId)) throw new RequestError(409, "This Work Item already has an unfinished turn.");
        if (active.get()) throw new RequestError(409, "An agent turn is already active.");
        return record(workItemId, prompt, mode, "starting");
      });
    },
    enqueue(input: TurnInput) {
      return transaction(() => {
        const run = record(input.item.id, input.prompt, input.mode, "queued");
        enqueue.run(run.id, JSON.stringify(input));
        return run;
      });
    },
    claim() {
      return transaction(() => {
        if (active.get()) return null;
        const row = nextQueued.get();
        if (!row) return null;
        const run = { ...Schema.decodeUnknownSync(Run)(row), status: "starting" } satisfies Run;
        const input = Schema.decodeUnknownSync(TurnInput)(JSON.parse(String(row.input)));
        updateRun.run(run.status, run.id);
        removeQueued.run(run.id);
        return { run, input };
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
    snapshot(item: string, after: number) {
      return { run: decodeRun(latest.get(item)), outputs: Schema.decodeUnknownSync(Outputs)(readOutput.all(item, after)) };
    },
  };
}
