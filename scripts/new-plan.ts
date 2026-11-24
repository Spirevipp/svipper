#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const types = ["feature", "work", "milestone"] as const;
type PlanType = typeof types[number];
const usage = 'new-plan.ts [-f|--feature | -w|--work | -m|--milestone] "plan name"';

async function interactive(): Promise<{ name: string; type: PlanType }> {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const lines = reader[Symbol.asyncIterator]();
  async function ask(prompt: string) {
    process.stdout.write(prompt);
    const answer = await lines.next();
    if (answer.done) throw new Error("Input ended before the plan was specified.");
    return answer.value.trim();
  }
  try {
    const name = await ask("Plan name: ");
    const choice = (await ask("Plan type [feature / work / milestone] (feature): ")).toLowerCase();
    const type = types.find((item) => choice === item || choice === item[0]);
    if (choice && !type) throw new Error("Choose feature, work or milestone.");
    return { name, type: type ?? "feature" };
  } finally {
    reader.close();
  }
}

function reserveNumber() {
  let highest = 0;
  for (const type of types) {
    const files = readdirSync(join(root, "docs", type + "-plans"), { recursive: true, encoding: "utf8" });
    for (const file of files) {
      const match = /^(\d+)-.+\.md$/.exec(basename(file));
      if (match) highest = Math.max(highest, Number(match[1]));
    }
  }

  // Linked worktrees share this allocator. Tracked filenames seed it on a fresh clone.
  const gitDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
  const db = new DatabaseSync(join(gitDir, "svipper-plan-sequence.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS sequence (id INTEGER PRIMARY KEY CHECK (id = 1), last_number INTEGER NOT NULL)");
    const row = db.prepare(`
      INSERT INTO sequence (id, last_number) VALUES (1, ? + 1)
      ON CONFLICT (id) DO UPDATE SET last_number = max(last_number + 1, excluded.last_number)
      RETURNING last_number
    `).get(highest)!;
    return String(row.last_number).padStart(2, "0");
  } finally {
    db.close();
  }
}

function createPlan(name: string, type: PlanType) {
  const slug = name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  if (/[\x00-\x1f\x7f]/.test(name) || !/[\p{L}\p{N}]/u.test(slug)) {
    throw new Error("Use a single-line plan name containing a letter or number.");
  }
  const number = reserveNumber();
  const filename = `${number}-${slug}.md`;
  const folder = join(root, "docs", type + "-plans");
  const path = join(folder, filename);
  const title = name.replace(/[\\[\]*_`~<>]/g, "\\$&");
  const category = type[0].toUpperCase() + type.slice(1);
  const content = `---
Status: planned
Timestamp: "${new Date().toISOString()}"
Commit: null
---

# ${number} — ${category} Plan: ${title}

## Description

<!-- Describe the outcome and scope. -->
`;
  writeFileSync(path, content, { flag: "wx" });
  try {
    appendFileSync(join(folder, "README.md"), `- [${number} — ${title}](${filename}) · planned\n`);
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
  console.log(relative(root, path));
}

async function main() {
  if (process.argv.length === 2) {
    const { name, type } = await interactive();
    createPlan(name, type);
    return;
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      feature: { type: "boolean", short: "f" },
      work: { type: "boolean", short: "w" },
      milestone: { type: "boolean", short: "m" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage + "\nNo arguments starts interactive mode. The default type is feature.");
    return;
  }
  const chosen = types.filter((type) => values[type]);
  if (chosen.length > 1 || positionals.length !== 1) throw new Error(usage);
  createPlan(positionals[0].trim(), chosen[0] ?? "feature");
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
