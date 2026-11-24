---
Status: in-progress
Timestamp: "2026-11-24T19:28:47+01:00"
Commit: "ad685ab"
---

# 05 — Milestone Plan: M5 — Dependencies and Task Queues

## Description

Introduce basic coordination of related development work.

The Work Item turn queue supports persistent FIFO dispatch, withdrawal and queued reply priority. Work Items and their task nodes can wait in the queue until the user marks their prerequisites complete. A blocked entry lets later ready work proceed. The end-to-end v1 acceptance scenario remains open.

- Use task and Work Item dependencies to determine readiness.
- Track readiness and completion.
- Queue work until its prerequisites are satisfied.
- Dispatch eligible agent tasks.
- Display execution and dependency states.

## Acceptance

A development task can be defined in advance and automatically become eligible for execution after its prerequisites are completed.

See [intake and scheduling](../feature-plans/13-intake-and-scheduling.md).
