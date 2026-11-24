import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { runRequest } from "../src/shared/protocol.ts";
import { previewJobs } from "../src/server/preview-jobs.ts";

test("two candidate previews run independently from their checked revision", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "svipper-previews-"));
  const repo = join(root, "repo");
  const previews = previewJobs(root, resolve("."));
  const release = resolve("dist");
  try {
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Svipper Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Candidate"]);
    const revision = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const manifest = JSON.parse(await readFile(join(release, "manifest.json"), "utf8")) as { id: string };
    const artifact = { directory: release, revision, repository: repo };
    const [a, b] = await Promise.all([
      runRequest(previews.start("candidate-a", artifact)), runRequest(previews.start("candidate-b", artifact)),
    ]);
    assert.notEqual(a.preview.url, b.preview.url);
    for (const { preview } of [a, b]) {
      assert.equal(preview.revision, revision);
      assert.deepEqual(await fetch(preview.url + "/api/health").then((response) => response.json()), { release: manifest.id });
      assert.deepEqual(await fetch(preview.url + "/api/work-items").then((response) => response.json()), []);
    }
    await previews.stop("candidate-a");
    assert.deepEqual(previews.state("candidate-a"), { preview: null });
    assert.equal((await fetch(b.preview.url + "/api/health")).status, 200);
    assert.equal(execFileSync("git", ["-C", repo, "status", "--porcelain"], { encoding: "utf8" }), "");
  } finally {
    await previews.close();
    await rm(root, { force: true, recursive: true });
  }
});
