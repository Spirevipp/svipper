---
Status: implemented
Timestamp: "2026-11-24T20:13:30+01:00"
Commit: "cf3c5b6"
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

See [promotion](../../feature-plans/11-candidates-and-graph.md#selection-and-promotion) and [live updates](../../feature-plans/12-live-updates.md).

## Verification

The selected Work Item improvement passed the integrated build and advanced the target branch to `cf3c5b6`. Svipper activated release `af120dc5-049e-4b1f-9f3b-4f1d2aead2a2` after the active turn completed, then dispatched the preserved queued turn. The automated suite also verified explicit interruption and restoration of SQLite state and the previous release after a failed migration. Scheduled builds use the installed dependency lock.
