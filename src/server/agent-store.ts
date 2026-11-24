import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { AgentActivity } from "../shared/agent-activity.ts";
import { Output, Outputs, RequestError, Run, type RunStatus, type TurnMode } from "../shared/protocol.ts";
import { openDatabase } from "./database.ts";

const activeStates = "'starting', 'running', 'stopping'";
const unfinishedStates = `${activeStates}, 'waiting'`;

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
    CREATE UNIQUE INDEX IF NOT EXISTS one_unfinished_run_per_item ON runs(item_id)
      WHERE status IN (${unfinishedStates});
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
  const unfinished = db.prepare(`SELECT ${activityColumns} FROM runs WHERE status IN (${unfinishedStates}) ORDER BY rowid DESC`);
  const recent = db.prepare(`SELECT ${activityColumns} FROM runs
    WHERE status IN ('completed', 'stopped', 'failed', 'interrupted') ORDER BY rowid DESC LIMIT 10`);
  const bySession = db.prepare(`SELECT ${runColumns} FROM runs
    WHERE item_id = (SELECT item_id FROM sessions WHERE session_id = ?)
    AND status IN (${unfinishedStates})`);
  const current = db.prepare(`SELECT ${runColumns} FROM runs WHERE item_id = ? AND status IN (${unfinishedStates})`);
  const sessionByItem = db.prepare("SELECT session_id FROM sessions WHERE item_id = ?");
  const setSession = db.prepare("INSERT INTO sessions VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET session_id = excluded.session_id");
  const insertRun = db.prepare("INSERT INTO runs VALUES (?, ?, 'starting')");
  const insertMode = db.prepare("INSERT INTO run_modes VALUES (?, ?)");
  const updateRun = db.prepare("UPDATE runs SET status = ? WHERE id = ?");
  const insertOutput = db.prepare("INSERT INTO output (item_id, run_id, kind, text) VALUES (?, ?, ?, ?)");
  const readOutput = db.prepare(`SELECT sequence, run_id AS runId, kind, text FROM output
    WHERE item_id = ? AND sequence > ? ORDER BY sequence LIMIT 250`);
  const decodeRun = (row: unknown) => row ? Schema.decodeUnknownSync(Run)(row) : null;

  function append(run: Run, kind: Output["kind"], text: string) {
    insertOutput.run(run.workItemId, run.id, kind, text);
  }

  return {
    close: () => db.close(),
    active: () => decodeRun(active.get()),
    activity: () => ({
      active: Schema.decodeUnknownSync(AgentActivity.fields.active)(active.get() ?? null),
      recent: Schema.decodeUnknownSync(AgentActivity.fields.recent)(recent.all()),
      unfinished: Schema.decodeUnknownSync(AgentActivity.fields.recent)(unfinished.all()),
    }),
    bySession: (sessionId: string) => decodeRun(bySession.get(sessionId)),
    current: (item: string) => decodeRun(current.get(item)),
    session: (item: string) => sessionByItem.get(item)?.session_id as string | undefined,
    rememberSession: (item: string, session: string) => setSession.run(item, session),
    reserve(workItemId: string, prompt: string, mode?: TurnMode): Run {
      const run = { id: randomUUID(), workItemId, status: "starting" } satisfies Run;
      db.exec("BEGIN IMMEDIATE");
      try {
        if (current.get(workItemId)) throw new RequestError(409, "This Work Item already has an unfinished turn.");
        if (active.get()) throw new RequestError(409, "An agent turn is already active.");
        insertRun.run(run.id, workItemId);
        if (mode) insertMode.run(run.id, mode);
        append(run, "prompt", prompt);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return run;
    },
    status(run: Run, status: RunStatus, detail?: string) {
      db.exec("BEGIN IMMEDIATE");
      try {
        updateRun.run(status, run.id);
        if (detail) append(run, "status", detail);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return { ...run, status };
    },
    append,
    snapshot(item: string, after: number) {
      return { run: decodeRun(latest.get(item)), outputs: Schema.decodeUnknownSync(Outputs)(readOutput.all(item, after)) };
    },
  };
}
