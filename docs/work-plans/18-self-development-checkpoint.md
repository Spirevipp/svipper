---
Status: in-progress
Timestamp: "2026-11-24T19:14:53+01:00"
Commit: "804c5ec"
---

# 18 — Work Plan: Minimal self-development checkpoint

## Description

Use Svipper to make, review, test and activate a change to itself in the already-open app. The checked browser workflow, live Work Item page and core API handoff, recovery from a failed replacement, and release of capacity while a chat waits have verification evidence. Keep the checkpoint open for a single walkthrough that starts with an agent implementing the change and verifies the handoff and recovery with input scheduling enabled.

## Acceptance

1. Save a request as a draft Work Item with a dedicated Git worktree, one implicit task and one persistent OpenCode chat. Discuss, plan and implement in that chat. Start explicitly and stop without losing history or partial changes. Other requests can wait as drafts. Limit execution to one active run, freeing capacity while waiting for a reply.
2. Inspect output and source changes, run the project's existing checks, review and build the change separately from the running instance. The initial workflow can use ordinary Git for worktree creation and merging. The browser now supports managed worktrees and explicit build acceptance.
3. Change Svipper's own Work Item page and a core API handler. Apply the checked build while another Work Item streams an OpenCode turn and force a stream reconnect during handoff. Verify new UI and API behavior in the same tab without a manual refresh or restart. Retain the view, unsent draft and same run. Verify uninterrupted output with no missing or duplicate entries.
4. Verify recovery from a failed replacement. Keep durable state outside the worktree, reconnect after browser reload and reopen the Work Item after application restart to see whether the turn finished or was interrupted.

<a id="next-checkpoint-work"></a>

## Input and execution capacity

Implemented replies in the owning Work Item chat. The [OpenCode integration test](../../test/agent-input.test.ts) verifies both form and permission flows. Work Item B starts while A waits, A's reply queues while B streams, and A resumes with the same run ID after B completes. The test also covers invalid form answers, stale and cross-Work Item replies, and stopping A with a queued reply while B keeps running.

In Chromium, both reply types exercised the normal Work Item and Dashboard controls. A queued form reply and unsent chat draft also survived a checked UI and API replacement while B streamed. A resumed when B released the slot. Separate SDK checks verified form dismissal, permission denial and transcript recovery after restarting with a waiting turn. See [agent input and execution capacity](../architecture.md#agent-input-and-execution-capacity).

On 2026-11-24, the regular local Svipper instance restarted on release `6687597a-5fe5-4b8e-80cd-171e608f92b7`. In the internal browser, the configured OpenAI model opened a form for A, B streamed while A waited, and A's answer queued. After B completed, A resumed under its original run ID and returned “A resumed with Amber.” Both Work Items completed and the execution slot returned to idle.

## Follow-on work

Use the accepted revision as a starting point for subsequent work. Build a basic ready queue through Svipper, then expand into dependencies, configurable capacity, structured planning, Graph and partial-work forks. The wider foundation includes candidate integration into the project branch. Inbox, Ideas, suggestion cards and deferral have an open delivery order.

See [verification evidence](../architecture.md#verification), [live updates](../feature-plans/12-live-updates.md) and [M1](../milestone-plans/01-platform.md).
