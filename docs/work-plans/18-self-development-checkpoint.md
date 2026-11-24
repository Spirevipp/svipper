---
Status: in-progress
Timestamp: "2026-11-24T18:49:01+01:00"
Commit: "d9c1dcc"
---

# 18 — Work Plan: Minimal self-development checkpoint

## Description

Use Svipper to make, review, test and activate a change to itself in the already-open app. The checked browser workflow, live Work Item page and core API handoff, and recovery from a failed replacement have verification evidence. The checkpoint still requires releasing capacity while a chat awaits a reply. Keep it open until all criteria are verified together or tracked explicitly as follow-up decisions.

## Acceptance

1. Save a request as a draft Work Item with a dedicated Git worktree, one implicit task and one persistent OpenCode chat. Discuss, plan and implement in that chat. Start explicitly and stop without losing history or partial changes. Other requests can wait as drafts. Limit execution to one active run, freeing capacity while waiting for a reply.
2. Inspect output and source changes, run the project's existing checks, review and build the change separately from the running instance. The initial workflow can use ordinary Git for worktree creation and merging. The browser now supports managed worktrees and explicit build acceptance.
3. Change Svipper's own Work Item page and a core API handler. Apply the checked build while another Work Item streams an OpenCode turn and force a stream reconnect during handoff. Verify new UI and API behavior in the same tab without a manual refresh or restart. Retain the view, unsent draft and same run. Verify uninterrupted output with no missing or duplicate entries.
4. Verify recovery from a failed replacement. Keep durable state outside the worktree, reconnect after browser reload and reopen the Work Item after application restart to see whether the turn finished or was interrupted.

## Next checkpoint work

Let the user answer OpenCode forms and permission requests in the owning Work Item chat. Show that work as needing input and free its execution slot while it waits. Verify that Work Item B can start while Work Item A is waiting, that A can resume the same turn when a slot is available, and that at most one turn executes at a time. Cover both forms and permission requests. See [Dashboard agent activity](../feature-plans/10-dashboard.md) and [admission and queueing](../feature-plans/13-intake-and-scheduling.md#admission-and-queueing).

## Follow-on work

Use the accepted revision as a starting point for subsequent work. Build a basic ready queue through Svipper, then expand into dependencies, configurable capacity, structured planning, Graph and partial-work forks. The wider foundation includes candidate integration into the project branch. Inbox, Ideas, suggestion cards and deferral have an open delivery order.

See [verification evidence](../architecture.md#verification), [live updates](../feature-plans/12-live-updates.md) and [M1](../milestone-plans/01-platform.md).
