# Planning in Svipper

Use a [feature plan](feature-plans/README.md) for intended behavior or an architectural decision, a [milestone plan](milestone-plans/README.md) for a group of capabilities and its acceptance scenario, and a [work plan](work-plans/README.md) for a bounded implementation or verification effort. Link to the plan that owns the detail. Keep operating instructions and current implementation evidence in the [implementation docs](README.md).

## Create a plan

Run `./scripts/new-plan.ts` with no arguments to enter the name and type interactively. With arguments, the default type is feature.

```sh
./scripts/new-plan.ts "add cool horse"
./scripts/new-plan.ts -w "verify queue recovery"
./scripts/new-plan.ts --milestone "remote worker preview"
```

Use `-f` or `--feature`, `-w` or `--work`, and `-m` or `--milestone`. The script creates the Markdown file and adds its numbered title to the category index.

All three categories share one sequence, including archived plans. The number begins both the filename and heading, has at least two digits and stays with the plan through completion. For example, if the highest number is 04, the first command creates `docs/feature-plans/05-add-cool-horse.md`. The first 20 records were numbered during migration, retaining 01–05 for M1–M5.

Numbers are reserved across linked Git worktrees on the same checkout, so concurrent creations receive distinct IDs. Gaps are valid. Independent clones have separate allocators. Reconcile any duplicate IDs before merging their plans.

## Plan format

Start each plan with YAML front matter, followed by its type and title and a Description. Use an ISO 8601 timestamp with a timezone. Quote the commit so Markdown tools and Obsidian treat it as a string.

```markdown
---
Status: planned
Timestamp: "<last substantive work, ISO 8601>"
Commit: "<Git commit for that work>"
---

# <number> — Feature Plan: <title>

## Description

Describe the outcome and scope.

## Implementation details

Include design or implementation decisions when useful.

## Depends on

Link to prerequisite plans when applicable.
```

Use `planned` for agreed future work, `in-progress` for partial delivery or outstanding acceptance checks, and `implemented` when the stated scope is delivered and verified. Add acceptance criteria where they distinguish a milestone or work plan from its parent feature.

## History and completion

Timestamp and Commit identify the last substantive planning, implementation or verification evidence. Migrated records use the historical evidence revision. A newly generated plan starts with `Commit: null`. Commit its proposal first, then record that revision in the metadata. When closing a plan, point to the commit delivering or verifying the work so the final record does not need to reference its own commit.

Keep every plan. On completion, set the final metadata, move the file into its category’s `completed/` folder, and update incoming links and the category index in the same change. Treat its text and metadata as immutable thereafter. Record corrections, extensions and replacement decisions in a new plan linking back to it. If a frozen record already links to a plan at its old location, leave a short forwarding link there. Maintain links to completed records from the catalog. Indexes and current implementation docs can continue to evolve.
