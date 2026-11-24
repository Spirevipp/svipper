---
Status: in-progress
Timestamp: "2026-11-24T00:40:06+01:00"
Commit: "ea991fb"
---

# 04 — Milestone Plan: M4 — Selection, Integration and Self-Update

## Description

Complete the initial self-development workflow.

- Record the selected candidate and the decision behind it.
- Integrate the selected implementation into the project.
- Validate and build the integrated version.
- Activate compatible updates across the running UI and backend, including core changes and project-specific features.
- Schedule restarts for changes such as SDK upgrades, incompatible agent host interface changes or incompatible migrations. Show the pending restart, let active turns finish, and hold new turns until the replacement is ready. Support **Restart now** and an optional deadline to interrupt remaining turns.
- Preserve application state through updates.
- Recover from unsuccessful updates.

## Acceptance

Svipper can use its own development workflow to implement, compare, select and deploy an improvement to itself.

Verify scheduled restart separately by requesting one during an active turn. The turn finishes before the affected services restart, and dispatch resumes after recovery.

See [promotion](../feature-plans/11-candidates-and-graph.md#selection-and-promotion) and [live updates](../feature-plans/12-live-updates.md).
