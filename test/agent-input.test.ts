import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import type { DashboardActivity } from "../src/shared/agent-activity.ts";
import type { RestartState } from "../src/shared/restart.ts";
import type { InputReply } from "../src/shared/agent-input.ts";
import type { Run, RunSnapshot, WorkItem } from "../src/shared/protocol.ts";
import { agentStore } from "../src/server/agent-store.ts";

async function until<T>(probe: () => Promise<T | undefined>, message: string): Promise<T> {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const result = await probe();
    if (result !== undefined) return result;
    await delay(50);
  }
  assert.fail(message);
}

function streamGate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { wait: promise, open: resolve };
}

test("unclaimed queued turns survive reopening the agent journal", async () => {
  const root = await mkdtemp(join(tmpdir(), "svipper-queue-journal-"));
  const path = join(root, "agent.sqlite");
  const item = { id: "item", title: "Queued work", prompt: "Initial prompt", worktree: root };
  const input = { item, prompt: "Queued prompt", mode: "build" as const };
  try {
    const original = agentStore(path);
    let run: Run;
    try {
      run = original.enqueue(input);
    } finally {
      original.close();
    }
    const reopened = agentStore(path);
    try {
      assert.deepEqual(reopened.claim(), { input, run: { ...run, status: "starting" } });
      assert.equal(reopened.claim(), null);
      assert.equal(reopened.snapshot(item.id, 0).outputs.length, 1);
    } finally {
      reopened.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the embedded OpenCode host handles input, queued work and planned restarts", { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "svipper-input-"));
  const repository = join(root, "repo");
  const state = join(root, "state");
  const source = resolve("dist");
  const gates = new Map<string, ReturnType<typeof streamGate>>();
  const requests: string[] = [];
  const providerFailures: unknown[] = [];
  let app: ChildProcess | undefined;
  let logs = "";

  const provider = createServer(async (request, response) => {
    try {
      assert.equal(request.url, "/v1/chat/completions");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        stream?: boolean;
        messages: { role: string; content: unknown }[];
        tools?: { function: { name: string } }[];
      };
      const tags = [
        "CHECK_FORM", "CHECK_PERMISSION", "CHECK_STOP", "HOLD_FORM", "HOLD_PERMISSION", "HOLD_STOP",
        "HOLD_QUEUE", "QUEUE_FIRST", "QUEUE_SECOND", "QUEUE_THIRD", "QUEUE_CANCELLED", "CHECK_GUIDE",
        "HOLD_PARALLEL_A", "HOLD_PARALLEL_B",
        "HOLD_RESTART", "HOLD_FORCED_RESTART", "QUEUE_AFTER_RESTART",
        "PREREQUISITE_NOTE",
      ];
      const prompt = tags.find((tag) =>
        body.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes(tag)));
      const base = { id: "chatcmpl-input-fixture", model: "fixture", created: 1 };
      if (!body.stream) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{
          index: 0, message: { role: "assistant", content: "Input fixture" }, finish_reason: "stop",
        }] }));
        return;
      }
      const toolResult = body.messages.some((message) => message.role === "tool");
      if (prompt === "QUEUE_FIRST") assert.match(JSON.stringify(body.messages), /Agreed prerequisite output/);
      const hasQuestion = body.tools?.some((tool) => tool.function.name === "question");
      const draftPlan = prompt === "CHECK_GUIDE" && !toolResult;
      if (draftPlan) assert(body.tools?.some((tool) => tool.function.name === "propose_work_item_tasks"));
      const ask = prompt?.startsWith("CHECK_") && !toolResult && hasQuestion && !draftPlan;
      requests.push(prompt + (toolResult ? ":resumed" : ""));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const write = (delta: unknown, finish_reason: string | null = null) => response.write("data: " + JSON.stringify({
        ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }],
      }) + "\n\n");
      write({ role: "assistant", content: "" });
      if (draftPlan) {
        write({ tool_calls: [{
          index: 0, id: "call_plan_fixture", type: "function", function: {
            name: "propose_work_item_tasks",
            arguments: JSON.stringify({
              summary: "Implement shared work, then a dependent task.",
              tasks: [
                { key: "shared", title: "Shared implementation", prompt: "Implement shared work.", prerequisites: [] },
                { key: "dependent", title: "Variant design", prompt: "Design the variant.", prerequisites: ["shared"] },
              ],
            }),
          },
        }] });
      } else if (ask) {
        write({ tool_calls: [{
          index: 0, id: "call_question_fixture", type: "function", function: {
            name: "question",
            arguments: JSON.stringify({ questions: [{
              header: "Build choice", question: "Which approach should the fixture use?",
              options: [{ label: "Keep", description: "Keep the current behavior" }, { label: "Change", description: "Change it" }],
            }] }),
          },
        }] });
      } else {
        write({ content: prompt === "PREREQUISITE_NOTE" ? "Agreed prerequisite output." :
          toolResult ? "Continued after input." : "Second Work Item started." });
      }
      if (!toolResult) await gates.get(prompt ?? "")?.wait;
      write({}, ask || draftPlan ? "tool_calls" : "stop");
      response.end("data: [DONE]\n\n");
    } catch (error) {
      providerFailures.push(error);
      response.destroy();
    }
  });

  try {
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const address = provider.address();
    assert(address && typeof address !== "string");
    const config = {
      enabled_providers: ["fixture"],
      model: "fixture/fixture",
      small_model: "fixture/fixture",
      provider: {
        fixture: {
          name: "Fixture", npm: "@ai-sdk/openai-compatible",
          options: { baseURL: `http://127.0.0.1:${address.port}/v1`, apiKey: "local-test" },
          models: { fixture: { name: "Fixture", tool_call: true, limit: { context: 40000, output: 4000 } } },
        },
      },
      permission: { question: "allow" },
    };
    execFileSync("git", ["init", "-q", "-b", "main", repository]);
    await writeFile(join(repository, "opencode.json"), JSON.stringify(config));
    execFileSync("git", ["-C", repository, "add", "opencode.json"]);
    execFileSync("git", ["-C", repository, "-c", "user.name=Svipper Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Fixture"]);
    app = spawn(process.execPath, [join(source, "server/src/server/supervisor.js"), source], {
      env: {
        PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
        XDG_CONFIG_HOME: join(root, "config"), XDG_DATA_HOME: join(root, "data"),
        XDG_CACHE_HOME: join(root, "cache"), XDG_STATE_HOME: join(root, "xdg-state"),
        SVIPPER_STATE_DIR: state, SVIPPER_PORT: "0", SVIPPER_REPOSITORY: repository, SVIPPER_MODEL: "fixture/fixture",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    app.stdout!.on("data", (chunk) => { logs += chunk; });
    app.stderr!.on("data", (chunk) => { logs += chunk; });
    const { origin } = await until(async () => {
      if (app?.exitCode !== null) assert.fail(logs);
      try {
        return JSON.parse(await readFile(join(state, "control.json"), "utf8")) as { origin: string };
      } catch {
        return undefined;
      }
    }, "Supervisor did not start");

    const post = (path: string, data: unknown) => fetch(origin + path, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(data),
    });
    const itemPath = (item: WorkItem, route: string) => `/api/work-items/${item.id}/${route}`;
    async function create(title: string) {
      const response = await post("/api/work-items", { title, prompt: title, repository, branch: "main" });
      assert.equal(response.status, 201);
      return await response.json() as WorkItem;
    }
    async function start(item: WorkItem) {
      const response = await post(itemPath(item, "start"), { prompt: item.prompt, mode: "build" });
      assert.equal(response.status, 200, response.ok ? "" : await response.text());
      return (await response.json() as { run: Run }).run;
    }
    async function snapshot(item: WorkItem) {
      const response = await fetch(origin + itemPath(item, "events"), { signal: AbortSignal.timeout(3000) });
      assert.equal(response.status, 200);
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      try {
        do {
          const part = await reader.read();
          assert(!part.done, "Stream closed before the initial snapshot");
          text += part.value;
        } while (!text.includes("\n\n"));
        const data = text.split("\n").find((line) => line.startsWith("data: "));
        return JSON.parse(data!.slice(6)) as RunSnapshot;
      } finally {
        await reader.cancel();
      }
    }
    const activity = async () => await fetch(origin + "/api/agent-activity").then((response) => response.json()) as DashboardActivity;
    const replied = async (item: WorkItem, input: InputReply) => {
      const response = await post(itemPath(item, "reply"), input);
      assert.equal(response.status, 202, response.ok ? "" : await response.text());
      assert.deepEqual(await response.json(), { accepted: true });
    };

    for (const kind of ["form", "permission"] as const) {
      const a = await create("CHECK_" + kind.toUpperCase());
      const b = await create("HOLD_" + kind.toUpperCase());
      if (kind === "permission") {
        await writeFile(join(a.worktree, "opencode.json"), JSON.stringify({ ...config, permission: { question: "ask" } }));
      }
      const heldProvider = streamGate();
      gates.set(b.prompt, heldProvider);
      const heldRequest = streamGate();
      if (kind === "form") gates.set(a.prompt, heldRequest);
      const turn = await start(a);
      if (kind === "form") {
        await until(async () => requests.includes(a.prompt) ? true : undefined, "A did not reach the provider");
        assert.equal((await snapshot(a)).run?.status, "running");
        assert.equal((await post(itemPath(b, "start"), { prompt: b.prompt })).status, 409);
        heldRequest.open();
      }
      const pending = await until(async () => {
        const next = await snapshot(a);
        assert.notEqual(next.run?.status, "failed", JSON.stringify(next.outputs));
        return next.run?.status === "waiting" ? next.inputs[0] : undefined;
      }, `${kind} did not release the slot`);
      assert.equal(pending.kind, kind);
      assert.equal((await activity()).active, null);
      const identity = { id: pending.id, runId: turn.id };
      const reply: InputReply = kind === "form" ? { ...identity, kind, answer: { q0: "Keep" } } : { ...identity, kind, decision: "once" };
      assert.equal((await post(itemPath(b, "reply"), reply)).status, 409);
      assert.equal((await post(itemPath(a, "start"), { prompt: "Cannot replace the waiting turn" })).status, 409);
      assert.equal((await post(itemPath(a, "build"), { tree: "test" })).status, 409);

      if (kind === "form") {
        await replied(a, { ...identity, kind, answer: { unknown: true } });
        await until(async () => {
          const next = await snapshot(a);
          if (next.inputs[0]?.state === "open" && next.inputs[0].error) {
            assert.match(next.inputs[0].error, /Unknown form field/);
            assert.deepEqual(next.run, { ...turn, status: "waiting" });
            return true;
          }
        }, "An invalid form answer did not reopen the same request");
      }

      const second = await start(b);
      await until(async () => (await snapshot(b)).outputs.some((output) => output.kind === "text") ? true : undefined, "B did not stream while A waited");
      const during = await activity();
      assert.equal(during.active?.id, second.id);
      assert.equal(during.needsInput[0]?.id, turn.id);
      await replied(a, reply);
      assert.equal((await post(itemPath(a, "reply"), reply)).status, 409);
      const queued = await snapshot(a);
      assert.deepEqual(queued.run, { ...turn, status: "waiting" });
      assert.equal(queued.inputs[0]?.state, "queued");
      assert(!requests.includes(a.prompt + ":resumed"));
      heldProvider.open();

      if (kind === "permission") {
        const form = await until(async () => {
          const next = await snapshot(a);
          if (next.run?.status === "waiting" && next.inputs[0]?.kind === "form") return next.inputs[0];
        }, "The approved tool did not continue to its form");
        assert.equal((await snapshot(a)).run?.id, turn.id);
        await replied(a, { kind: "form", id: form.id, runId: turn.id, answer: { q0: "Keep" } });
      }
      const completed = await until(async () => {
        const next = await snapshot(a);
        return next.run?.status === "completed" ? next : undefined;
      }, "A did not complete after the execution slot became free");
      assert.equal(completed.run?.id, turn.id);
      assert.equal(completed.outputs.filter((output) => output.kind === "prompt").length, 1);
      assert.equal(completed.outputs.filter((output) => output.kind === "text").map((output) => output.text).join(""),
        "Continued after input.");
      assert.equal((await snapshot(b)).run?.status, "completed");
      assert.equal((await post(itemPath(a, "reply"), reply)).status, 409);
    }

    const a = await create("CHECK_STOP");
    const b = await create("HOLD_STOP");
    const heldProvider = streamGate();
    gates.set(b.prompt, heldProvider);
    const turn = await start(a);
    const form = await until(async () => {
      const next = await snapshot(a);
      return next.run?.status === "waiting" ? next.inputs[0] : undefined;
    }, "A did not wait for its form before stopping");
    const second = await start(b);
    await replied(a, { id: form.id, runId: turn.id, kind: "dismiss" });
    assert.equal((await post(itemPath(a, "stop"), {})).status, 200);
    await until(async () => {
      const next = await snapshot(a);
      if (next.run?.status !== "stopped") return;
      assert.equal(next.run.id, turn.id);
      assert.deepEqual(next.inputs, []);
      return true;
    }, "A did not stop while B was running");
    assert.equal((await activity()).active?.id, second.id);
    heldProvider.open();
    await until(async () => (await snapshot(b)).run?.status === "completed" ? true : undefined, "B did not complete");
    assert(!requests.includes(a.prompt + ":resumed"));

    const blocker = await create("HOLD_QUEUE");
    const first = await create("QUEUE_FIRST");
    const next = await create("QUEUE_SECOND");
    const third = await create("QUEUE_THIRD");
    const removed = await create("QUEUE_CANCELLED");
    const prerequisite = await create("PREREQUISITE_NOTE");
    assert.equal((await post(itemPath(first, "prerequisites"), { prerequisites: [prerequisite.id] })).status, 200);
    assert.deepEqual((await snapshot(first)).readiness, {
      complete: false, prerequisites: [{ id: prerequisite.id, complete: false }],
    });
    assert.equal((await post(itemPath(prerequisite, "prerequisites"), { prerequisites: [first.id] })).status, 409);
    assert.equal((await post(itemPath(first, "completion"), { complete: true })).status, 409);
    assert.equal((await post(itemPath(first, "start"), { prompt: first.prompt })).status, 409);
    const releaseBlocker = streamGate();
    gates.set(blocker.prompt, releaseBlocker);
    await start(blocker);

    async function queue(item: WorkItem) {
      const response = await post(itemPath(item, "queue"), { prompt: item.prompt, mode: "build" });
      assert.equal(response.status, 202, response.ok ? "" : await response.text());
      const { run } = await response.json() as { run: Run };
      assert.equal(run.status, "queued");
      return run.id;
    }

    const firstId = await queue(first);
    const nextId = await queue(next);
    const thirdId = await queue(third);
    const removedId = await queue(removed);
    assert.deepEqual((await activity()).queued.map(({ id }) => id), [firstId, nextId, thirdId, removedId]);
    assert.equal((await post(itemPath(first, "queue"), { prompt: first.prompt })).status, 409);
    assert.equal((await post(itemPath(first, "start"), { prompt: first.prompt })).status, 409);
    assert.equal((await post(itemPath(removed, "stop"), {})).status, 200);
    assert.equal((await snapshot(removed)).run?.status, "stopped");
    releaseBlocker.open();

    async function verifyDispatched(item: WorkItem, id: string) {
      await until(async () => {
        const { run, outputs } = await snapshot(item);
        if (run?.status !== "completed") return;
        assert.equal(run.id, id);
        assert.equal(outputs.filter((output) => output.kind === "prompt").length, 1);
        return true;
      }, "Queued work did not dispatch");
    }
    await verifyDispatched(next, nextId);
    await verifyDispatched(third, thirdId);
    assert.equal((await snapshot(first)).run?.status, "queued");
    const noteTurn = await start(prerequisite);
    await verifyDispatched(prerequisite, noteTurn.id);
    assert.equal((await post(itemPath(prerequisite, "completion"), { complete: true })).status, 200);
    await verifyDispatched(first, firstId);
    assert.deepEqual((await snapshot(first)).readiness.prerequisites, [{ id: prerequisite.id, complete: true }]);
    assert.deepEqual(requests.filter((prompt) => prompt.startsWith("QUEUE_")), ["QUEUE_SECOND", "QUEUE_THIRD", "QUEUE_FIRST"]);
    assert.equal((await post(itemPath(first, "completion"), { complete: true })).status, 200);
    assert.equal((await post(itemPath(first, "start"), { prompt: first.prompt })).status, 409);
    assert.equal((await post(itemPath(first, "completion"), { complete: false })).status, 200);
    assert.deepEqual((await activity()).queued, []);

    const planItem = await create("CHECK_GUIDE");
    const denied = await post(itemPath(planItem, "start"), { prompt: planItem.prompt, mode: "build", taskPlan: true });
    assert.equal(denied.status, 400);
    const planned = await post(itemPath(planItem, "start"), { prompt: planItem.prompt, mode: "plan", taskPlan: true });
    assert.equal(planned.status, 200);
    const plan = await until(async () => {
      const next = await snapshot(planItem);
      assert.notEqual(next.run?.status, "failed", JSON.stringify(next.outputs));
      if (next.run?.status === "completed" && next.taskPlan) return next.taskPlan;
    }, "The planning turn did not save its task draft");
    assert.deepEqual(plan.tasks.map((task) => task.prerequisites), [[], ["shared"]]);
    const adopted = await post(itemPath(planItem, "adopt-task-plan"), { id: plan.id });
    assert.equal(adopted.status, 200, adopted.ok ? "" : await adopted.text());
    const tasks = await adopted.json() as WorkItem[];
    assert.deepEqual(tasks.map((task) => task.node?.parentId), [planItem.id, planItem.id]);
    assert.notEqual(tasks[0].worktree, tasks[1].worktree);
    const dependent = await snapshot(tasks[1]);
    assert.equal(dependent.run, null);
    assert.deepEqual(dependent.readiness.prerequisites, [{ id: tasks[0].id, complete: false }]);
    const again = await post(itemPath(planItem, "adopt-task-plan"), { id: plan.id });
    assert.deepEqual(await again.json(), tasks);

    assert.equal((await post("/api/execution", { limit: 0 })).status, 400);
    assert.equal((await post("/api/execution", { limit: 2 })).status, 200);
    const parallelA = await create("HOLD_PARALLEL_A");
    const parallelB = await create("HOLD_PARALLEL_B");
    const gateA = streamGate();
    const gateB = streamGate();
    gates.set(parallelA.prompt, gateA);
    gates.set(parallelB.prompt, gateB);
    const runA = await start(parallelA);
    const alias = await post("/api/work-items", { title: "Same workspace", prompt: "Wait", worktree: parallelA.worktree });
    const aliasItem = await alias.json() as WorkItem;
    assert.equal((await post(itemPath(aliasItem, "start"), { prompt: aliasItem.prompt })).status, 409);
    const runB = await start(parallelB);
    await until(async () => {
      const active = (await activity()).executing;
      if (active.every((run) => run.status === "running") && active.length === 2) {
        assert.deepEqual(active.map(({ id }) => id), [runA.id, runB.id]);
        return true;
      }
    }, "Candidates did not execute simultaneously");
    const aliasRun = await queue(aliasItem);
    gateB.open();
    await verifyDispatched(parallelB, runB.id);
    assert.equal((await snapshot(aliasItem)).run?.status, "queued");
    gateA.open();
    await verifyDispatched(parallelA, runA.id);
    await verifyDispatched(aliasItem, aliasRun);
    assert.equal((await post("/api/execution", { limit: 1 })).status, 200);

    async function restartArtifact(kind: "replacement" | "broken") {
      const directory = join(root, kind);
      await cp(source, directory, { recursive: true });
      const manifestPath = join(directory, "manifest.json");
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      const id = randomUUID();
      await writeFile(manifestPath, JSON.stringify({ ...manifest, id, host: randomUUID() }));
      if (kind === "replacement") {
        const runtime = join(directory, "server/src/server/supervisor-runtime.js");
        const program = await readFile(runtime, "utf8");
        assert(program.includes("{ id: activeId });"));
        await writeFile(runtime, program.replace("{ id: activeId });", '{ id: activeId, fixture: "new supervisor" });'));
      } else {
        const backend = join(directory, "server/src/server/web-backend.js");
        await writeFile(backend, `import { DatabaseSync } from "node:sqlite";
          const store = new DatabaseSync(process.env.SVIPPER_STATE_DIR + "/svipper.sqlite");
          store.exec("DROP TABLE work_items");
          store.close();
          throw new Error("Expected failing migration");`);
      }
      return { id, directory };
    }
    async function schedule(artifact: { id: string; directory: string }) {
      const control = JSON.parse(await readFile(join(state, "control.json"), "utf8")) as { token: string };
      const response = await fetch(origin + "/_svipper/apply", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + control.token },
        body: JSON.stringify({ directory: artifact.directory }),
      });
      assert.equal(response.status, 200, response.ok ? "" : await response.text());
      assert.deepEqual(await response.json(), { id: artifact.id, restartPending: true });
    }
    const restartStatus = () => fetch(origin + "/_svipper/restart").then((response) => response.json()) as Promise<RestartState>;
    const restartWork = await create("HOLD_RESTART");
    const queuedDuringRestart = await create("QUEUE_AFTER_RESTART");
    const allowRestart = streamGate();
    gates.set(restartWork.prompt, allowRestart);
    const draining = await start(restartWork);
    await until(async () => (await snapshot(restartWork)).run?.status === "running" ? true : undefined, "Turn did not start");
    const replacement = await restartArtifact("replacement");
    await schedule(replacement);
    assert.equal((await restartStatus()).pending?.release, replacement.id);
    assert.equal((await post(itemPath(queuedDuringRestart, "start"), { prompt: queuedDuringRestart.prompt })).status, 409);
    const queuedForRestart = await queue(queuedDuringRestart);
    assert.equal((await snapshot(queuedDuringRestart)).run?.status, "queued");
    allowRestart.open();
    await until(async () => {
      try {
        const { id, fixture } = await fetch(origin + "/_svipper/release").then((response) => response.json());
        if (id === replacement.id && fixture === "new supervisor") return true;
      } catch { /* The loopback listener rebinds during restart. */ }
    }, "The checked supervisor did not replace the running version");
    await verifyDispatched(restartWork, draining.id);
    await verifyDispatched(queuedDuringRestart, queuedForRestart);

    const forced = await create("HOLD_FORCED_RESTART");
    const neverCompleted = streamGate();
    gates.set(forced.prompt, neverCompleted);
    const interrupted = await start(forced);
    await until(async () => (await snapshot(forced)).run?.status === "running" ? true : undefined, "Turn did not start");
    await schedule(await restartArtifact("broken"));
    assert.equal((await post("/_svipper/restart/now", {})).status, 200);
    await until(async () => {
      const result = await restartStatus().catch(() => undefined);
      if (result && result.failure?.includes("restored")) return true;
    }, "The previous release did not recover from the failed restart");
    assert.equal((await fetch(origin + "/api/health").then((response) => response.json())).release, replacement.id);
    const recovery = await snapshot(forced);
    assert.equal(recovery.run?.id, interrupted.id);
    assert(["stopped", "interrupted"].includes(recovery.run?.status ?? ""));
    assert(recovery.outputs.some((output) => output.kind === "prompt"));
    neverCompleted.open();
    assert.deepEqual(providerFailures, []);
  } catch (error) {
    console.error(logs, requests);
    throw error;
  } finally {
    for (const gate of gates.values()) gate.open();
    if (app?.exitCode === null && app.signalCode === null) {
      const exited = once(app, "exit");
      app.kill("SIGTERM");
      await exited;
    }
    provider.closeAllConnections();
    await new Promise<void>((done) => provider.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});
