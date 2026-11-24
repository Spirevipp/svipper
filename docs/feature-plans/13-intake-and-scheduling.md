---
Status: planned
Timestamp: "2026-11-23T20:29:49+01:00"
Commit: "f7273cd"
---

# 13 — Feature Plan: Intake, backlog and scheduling

## Description

Capture, shape and prioritize requests before dispatching work. The full intake flow belongs to the [initial feature-complete goal](../milestone-plans/06-feature-complete.md).

## Thoughts, Ideas and decisions

The Inbox is a quick-capture to-do list. Check off a Thought or use **Convert to Idea** to preserve its original text and start triage. Capture Thoughts, Ideas and Work Items through the [generic entry point](09-work-items-and-agents.md#generic-entry-point). An agent can assess an Idea, ask focused questions and present suggestions. When a Discussion follows, carry over its original context and decisions. The Discussion can produce a [Markdown Plan](26-discussion-plans-and-work-graphs.md) and proceed directly to implementation or to graph review. Code execution begins with explicit user authorization.

See [request classification](22-request-classification.md) for proposals to assist capture and Idea triage.

In planning or discussion, present proposals as suggestion cards. Select a card with optional notes or request revisions to one card or the entire set with optional feedback. Record accepted decisions for later planning and tasks.

## Deferral and the Ideas view

Defer an Idea, discussion, plan or Work Item to the backlog and resume with its context, progress and dependencies intact. Identify the specific decision or outcome each dependent needs where possible. Prioritize blocking Ideas, support manual pinning and filter by blocking, stale, deferred or awaiting input. Opening a blocker shows the unresolved decision and the work waiting on it.

## Admission and queueing

Discussions, Plan drafting and graph generation can run concurrently, including while implementation is running. They can use an agent capacity limit of their own and do not acquire the implementation queue's write slot. Keep repository access read-only for these turns. Discussion Work Items can still be prerequisites for implementation.

### Implementation modes

| Mode | Workspace and dispatch |
| --- | --- |
| **Queued on main** (default) | Run one code-changing Work Item at a time against the repository's local main branch and shared checkout. Resolve the current main revision at dispatch and use that checkout directly. |
| **Parallel worktree** | Use a dedicated Git worktree. Independent work can execute in parallel within its capacity limit and use the existing review and integration flow. |
| **Out of queue on main** (future option) | If added, make this an explicit per-run choice to bypass main's queue order. Define what happens when another writer already owns the checkout before enabling it. |

For the supported modes, use the same readiness checks for manual and queued starts. Dispatch the oldest eligible queued item for an available workspace. Skip blocked entries so unrelated work may proceed. Show which prerequisite, workspace or capacity limit is holding each item. Stop removes queued work or requests cancellation of an active turn. Preserve the thread and partial work for explicit restart.

An implementation turn awaiting input can yield agent capacity while it still owns uncommitted changes or needs to resume in the same checkout. Keep the main checkout reserved until Svipper can safely hand it to the next writer. Check the branch and workspace before dispatch and report a blocked state if they cannot be used safely. Use the same reservation for Svipper actions that advance the main checkout, including integrating a selected worktree candidate. Verify workspace ownership across retries and restarts.

Svipper owns dependencies across Work Items, tracks and development outcomes. Integration can wait for shared implementation, platform work for the revision containing a project capability, and deployment for successful validation. Show dependency state, readiness, completion, execution state and the reason for each wait.

### Open decisions for main

Decide whether successful checks can authorize a local commit and release the checkout, or whether Svipper holds it until the user accepts the reviewed changes. Define how to resume or release the checkout after failed checks, cancellation or interrupted work. For the optional queue bypass, decide whether it may start only on an idle checkout or may also overlap an active writer.

### Acceptance

- Run two Discussions concurrently while a main implementation is active. Verify that repository writes are available only to the implementation.
- Queue two eligible implementations for the same main checkout, wait for input in the first, and verify that the second starts only after a safe handoff. Verify that blocked prerequisites stay pending and do not prevent unrelated ready work from dispatching.
- Run opted-in implementations in separate worktrees in parallel and retain the existing candidate review and integration workflow.
