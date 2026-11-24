# Planning in Svipper

Use a [feature plan](feature-plans/README.md) for intended behavior or an architectural decision, a [milestone plan](milestone-plans/README.md) for a group of capabilities and its acceptance scenario, and a [work plan](work-plans/README.md) for a bounded implementation or verification effort. Link to the plan that owns the detail. Keep operating instructions and current implementation evidence in the [implementation docs](README.md).

## Plan format

Start each plan with YAML front matter, followed by its type and title and a Description. Use an ISO 8601 timestamp with a timezone. Quote the commit so Markdown tools and Obsidian treat it as a string.

```markdown
---
Status: planned
Timestamp: "<last substantive work, ISO 8601>"
Commit: "<Git commit for that work>"
---

# Feature Plan: <title>

## Description

Describe the outcome and scope.

## Implementation details

Include design or implementation decisions when useful.

## Depends on

Link to prerequisite plans when applicable.
```

Use `planned` for agreed future work, `in-progress` for partial delivery or outstanding acceptance checks, and `implemented` when the stated scope is delivered and verified. Add acceptance criteria where they distinguish a milestone or work plan from its parent feature.

## History and completion

Timestamp and Commit identify the last substantive planning, implementation or verification evidence. Migrated records use the historical evidence revision. For a new plan with no earlier revision, commit its proposal first, then record that commit in the metadata. When closing a plan, point to the commit delivering or verifying the work so the final record does not need to reference its own commit.

Keep every plan. On completion, set the final metadata, move the file into its category’s `completed/` folder, and update incoming links and the category index in the same change. Treat its text and metadata as immutable thereafter. Record corrections, extensions and replacement decisions in a new plan linking back to it. If a frozen record already links to a plan at its old location, leave a short forwarding link there. Maintain links to completed records from the catalog. Indexes and current implementation docs can continue to evolve.
