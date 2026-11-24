import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import type { DashboardActivity } from "../src/shared/agent-activity.ts";
import type { Output, Run, RunSnapshot, WorkItem } from "../src/shared/protocol.ts";
import type { WorkGraph } from "../src/shared/work-graph.ts";

async function until<T>(probe: () => Promise<T | undefined>): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await probe();
    if (result !== undefined) return result;
    await delay(100);
  }
  throw new Error("Timed out waiting for Svipper.");
}

async function* snapshots(origin: string, item: string, after: number) {
  const response = await fetch(`${origin}/api/work-items/${item}/events?after=${after}`);
  assert(response.ok, await (response.ok ? Promise.resolve("") : response.text()));
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return;
      buffer += part.value;
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split("\n").find((line) => line.startsWith("data: "));
        if (data && frame.includes("event: update")) yield JSON.parse(data.slice(6)) as RunSnapshot;
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

test("managed Work Item review and live handoff preserve source and output", { timeout: 30000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), "svipper-handoff-"));
  const source = resolve("dist");
  const first = join(temporary, "first");
  const next = join(temporary, "next");
  const bad = join(temporary, "bad");
  const state = join(temporary, "state");
  const worktree = join(temporary, "repository");
  const entry = "server/src/server";
  let child: ReturnType<typeof spawn> | undefined;
  let logs = "";
  try {
    await cp(source, first, { recursive: true });
    await writeFile(join(first, entry, "agent-host.js"), 'import "../../test/fixtures/agent-host.js";');
    await cp(first, next, { recursive: true });
    await cp(first, bad, { recursive: true });
    const nextId = randomUUID();
    for (const [directory, id] of [[next, nextId], [bad, randomUUID()]]) {
      const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
      await writeFile(join(directory, "manifest.json"), JSON.stringify({ ...manifest, id }));
    }
    const backendPath = join(next, entry, "web-backend.js");
    const backend = await readFile(backendPath, "utf8");
    assert(backend.includes("=> ({ release })"));
    await writeFile(backendPath, backend.replace("=> ({ release })", '=> ({ release, check: "updated" })'));
    await writeFile(join(bad, entry, "web-backend.js"), 'throw new Error("expected fixture startup failure");');
    execFileSync("git", ["init", "-q", "-b", "main", worktree]);
    execFileSync("git", ["-C", worktree, "config", "user.name", "Svipper Test"]);
    execFileSync("git", ["-C", worktree, "config", "user.email", "svipper@example.invalid"]);
    execFileSync("git", ["-C", worktree, "-c", "user.name=Svipper Test", "-c", "user.email=svipper@example.invalid", "commit", "--allow-empty", "-qm", "Baseline"]);
    const original = execFileSync("git", ["-C", worktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

    child = spawn(process.execPath, [join(source, entry, "supervisor.js"), first], {
      env: { ...process.env, SVIPPER_STATE_DIR: state, SVIPPER_PORT: "0", SVIPPER_REPOSITORY: worktree },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => { logs += chunk; });
    child.stderr!.on("data", (chunk) => { logs += chunk; });
    const { origin, token } = await until(async () => {
      if (child!.exitCode !== null) throw new Error(logs);
      try {
        return JSON.parse(await readFile(join(state, "control.json"), "utf8")) as { origin: string; token: string };
      } catch {
        return undefined;
      }
    });
    const post = (endpoint: string, data: unknown, authorization?: string) => fetch(origin + endpoint, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(data),
    });
    const activity = async () => {
      const reply = await fetch(origin + "/api/agent-activity");
      assert.equal(reply.status, 200);
      return await reply.json() as DashboardActivity;
    };
    assert.deepEqual(await activity(), { active: null, executing: [], recent: [], queued: [], needsInput: [] });
    const created = await post("/api/work-items", { title: "Live continuity", repository: worktree, branch: "main", prompt: "Stream fixture output" });
    assert.equal(created.status, 201);
    const item = await created.json() as WorkItem;
    assert.notEqual(item.worktree, worktree);
    assert.equal(execFileSync("git", ["-C", item.worktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), original);
    const added = join(item.worktree, "untracked.txt");
    await writeFile(added, "first version");
    const review = await fetch(origin + `/api/work-items/${item.id}/changes`).then((response) => response.json());
    assert.match(review.diff, /untracked\.txt/);
    assert.match(review.diff, /first version/);
    assert.equal(execFileSync("git", ["-C", item.worktree, "diff", "--cached", "--name-only"], { encoding: "utf8" }), "");
    await writeFile(added, "changed after review");
    const stale = await post(`/api/work-items/${item.id}/build`, { tree: review.tree });
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /worktree changed/);
    assert.equal(execFileSync("git", ["-C", worktree, "status", "--porcelain"], { encoding: "utf8" }), "");
    const started = await post(`/api/work-items/${item.id}/start`, { prompt: item.prompt, mode: "build" });
    assert.equal(started.status, 200);
    const turn = (await started.json() as { run: Run }).run;
    assert.deepEqual(await activity(), {
      active: { ...turn, mode: "build", title: item.title },
      executing: [{ ...turn, mode: "build", title: item.title }], recent: [], queued: [], needsInput: [],
    });
    const received: Output[] = [];
    const firstStream = snapshots(origin, item.id, 0);
    for await (const update of firstStream) {
      received.push(...update.outputs);
      if (received.some((entry) => entry.kind === "text")) break;
    }
    const apply = await post("/_svipper/apply", { directory: next }, `Bearer ${token}`);
    assert.equal(apply.status, 200, await apply.text());
    const status = await fetch(`${origin}/api/health`).then((response) => response.json());
    assert.deepEqual(status, { release: nextId, check: "updated" });
    const last = received.at(-1)!.sequence;
    for await (const update of snapshots(origin, item.id, last)) {
      assert.equal(update.run?.id, turn.id);
      received.push(...update.outputs);
      if (update.run?.status === "completed" && received.filter((entry) => entry.kind === "text").length === 40) break;
    }
    assert.deepEqual(received.filter((entry) => entry.kind === "text").map((entry) => entry.text),
      Array.from({ length: 40 }, (_, index) => `fixture-${index + 1}\n`));
    assert.equal(new Set(received.map((entry) => entry.sequence)).size, received.length);
    const waiting = await post(`/api/work-items/${item.id}/start`, { prompt: "Wait for input", mode: "plan" });
    assert.equal(waiting.status, 200);
    const discussion = (await waiting.json() as { run: Run }).run;
    const completed = { ...turn, status: "completed", mode: "build", title: item.title };
    const pending = { ...discussion, mode: "plan", title: item.title };
    assert.deepEqual(await activity(), { active: pending, executing: [pending], recent: [completed], queued: [], needsInput: [{ ...pending, requests: ["Form: Choose an option"] }] });
    assert.equal((await post(`/api/work-items/${item.id}/stop`, {})).status, 200);
    assert.deepEqual(await activity(), {
      active: null, executing: [], recent: [{ ...pending, status: "stopped" }, completed], queued: [], needsInput: [],
    });
    const failed = await post("/_svipper/apply", { directory: bad }, `Bearer ${token}`);
    assert.equal(failed.status, 409);
    assert.deepEqual(await fetch(`${origin}/_svipper/release`).then((response) => response.json()), { id: nextId });
    assert.equal((await fetch(`${origin}/api/work-items`).then((response) => response.json()) as WorkItem[])[0].id, item.id);
    assert.equal(execFileSync("git", ["-C", worktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), original);

    const taskReply = await post(`/api/work-items/${item.id}/tasks`, { title: "Shared work", prompt: "Complete shared work once" });
    assert.equal(taskReply.status, 201);
    const task = await taskReply.json() as WorkItem;
    assert.deepEqual(task.node, { parentId: item.id, kind: "task", revision: original });
    assert.notEqual(task.worktree, item.worktree);

    const reviewPath = `${origin}/api/work-items/${item.id}/changes`;
    await writeFile(join(item.worktree, "other.txt"), "Keep this only on the source");
    const forkReview = await fetch(reviewPath).then((response) => response.json());
    assert.deepEqual(forkReview.files, ["other.txt", "untracked.txt"]);
    const payload = { title: "Independent candidate", prompt: "Refine the selected work", source: {
      kind: "reviewed", head: forkReview.head, tree: forkReview.tree, paths: ["untracked.txt"],
    }};
    await writeFile(added, "updated after reviewing the fork");
    assert.equal((await post(`/api/work-items/${item.id}/candidates`, payload)).status, 409);
    const currentReview = await fetch(reviewPath).then((response) => response.json());
    payload.source.tree = currentReview.tree;
    const forked = await post(`/api/work-items/${item.id}/candidates`, payload);
    assert.equal(forked.status, 201, forked.ok ? "" : await forked.text());
    const candidate = await forked.json() as WorkItem;
    assert.equal(candidate.node?.parentId, item.id);
    assert.equal(candidate.node?.kind, "candidate");
    assert.notEqual(candidate.node?.revision, original);
    assert.equal(execFileSync("git", ["-C", candidate.worktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), candidate.node?.revision);
    assert.match(candidate.prompt, /Refine the selected work/);
    assert.match(candidate.prompt, /User: Stream fixture output/);
    assert.match(candidate.prompt, /fixture-40/);
    assert.equal(await readFile(join(candidate.worktree, "untracked.txt"), "utf8"), "updated after reviewing the fork");
    await assert.rejects(readFile(join(candidate.worktree, "other.txt")), { code: "ENOENT" });
    assert.equal(await readFile(join(item.worktree, "other.txt"), "utf8"), "Keep this only on the source");
    assert.equal(execFileSync("git", ["-C", item.worktree, "diff", "--cached", "--name-only"], { encoding: "utf8" }), "");
    const comparison = await fetch(`${origin}/api/work-items/${candidate.id}/changes?compare=baseline`).then((response) => response.json());
    assert.match(comparison.diff, /updated after reviewing the fork/);
    const otherReply = await post(`/api/work-items/${item.id}/candidates`, {
      title: "Baseline candidate", prompt: "Start fresh from the baseline", source: { kind: "baseline" },
    });
    assert.equal(otherReply.status, 201);
    const otherCandidate = await otherReply.json() as WorkItem;
    assert.equal(otherCandidate.node?.revision, original);
    assert.equal((await post(`/api/work-items/${item.id}/selection`, {
      chosen: candidate.id, passedOver: candidate.id, reason: "Cannot compare a candidate with itself",
    })).status, 409);
    const selected = await post(`/api/work-items/${item.id}/selection`, {
      chosen: candidate.id, passedOver: otherCandidate.id, reason: "Preserves the partial implementation",
    });
    assert.equal(selected.status, 200);
    const graph = await fetch(`${origin}/api/work-graph`).then((response) => response.json()) as WorkGraph;
    assert.equal(graph.nodes.find((node) => node.id === item.id)?.run, "stopped");
    assert.deepEqual(graph.nodes.find((node) => node.id === task.id)?.node, task.node);
    assert.deepEqual(graph.nodes.find((node) => node.id === candidate.id)?.node, candidate.node);
    assert.deepEqual(graph.decisions, [{ rootId: item.id, ...(await selected.json()).decision }]);
  } finally {
    if (child && child.exitCode === null) {
      const done = new Promise<void>((resolve) => child!.once("exit", () => resolve()));
      child.kill("SIGTERM");
      await done;
    }
    await rm(temporary, { recursive: true, force: true });
  }
});
