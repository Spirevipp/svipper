import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

test("plan creation allocates across categories, archives and simultaneous requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "svipper-plans-"));
  try {
    execFileSync("git", ["init", "-q", root]);
    await mkdir(join(root, "scripts"));
    const script = join(root, "scripts/new-plan.ts");
    await copyFile("scripts/new-plan.ts", script);
    for (const type of ["feature", "milestone", "work"]) {
      const dir = join(root, "docs", type + "-plans");
      await mkdir(join(dir, "completed"), { recursive: true });
      await writeFile(join(dir, "README.md"), "# Plans\n\n");
    }
    await writeFile(join(root, "docs/work-plans/completed/04-earlier.md"), "# Archived plan\n");
    const call = async (...args: string[]) => {
      const { stdout } = await promisify(execFile)(process.execPath, [script, ...args]);
      return stdout.trim();
    };
    const first = await call("add cool horse");
    assert.equal(first, join("docs", "feature-plans", "05-add-cool-horse.md"));
    assert.match(await readFile(join(root, first), "utf8"), /^# 05 — Feature Plan: add cool horse$/m);
    assert.match(await readFile(join(root, "docs/feature-plans/README.md"), "utf8"),
      /\[05 — add cool horse\]\(05-add-cool-horse.md\)/);

    const flags = ["-w", "-m", "-f", "--milestone", "--feature", "--work"];
    const dirs = ["work", "milestone", "feature", "milestone", "feature", "work"];
    const files = await Promise.all(flags.map((flag) => call(flag, "Next")));
    const numbers = files.map((file, i) => {
      const match = /(\d+)-next\.md$/.exec(file);
      assert.ok(match);
      assert.equal(file, join("docs", dirs[i] + "-plans", match[0]));
      return Number(match[1]);
    });
    assert.deepEqual(numbers.sort((a, b) => a - b), [6, 7, 8, 9, 10, 11]);

    const interactive = execFileSync(process.execPath, [script], { input: "Test keyboard flow\nw\n", encoding: "utf8" });
    assert.ok(interactive.trimEnd().endsWith(join("docs", "work-plans", "12-test-keyboard-flow.md")));
    await assert.rejects(call("-m", "-w", "Conflicting types"));
    await assert.rejects(call("--unknown", "Unknown option"));
    await assert.rejects(call("!!!"));
    assert.ok((await call("Next valid plan")).endsWith("13-next-valid-plan.md"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
