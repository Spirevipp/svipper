---
Status: implemented
Timestamp: "2026-11-24T20:13:30+01:00"
Commit: "cf3c5b6"
---

# 02 — Milestone Plan: M2 — Work Items, Task Splitting and Parallel Candidates

## Description

Turn a request into a Work Item and support independent approaches to its tasks.


- Submit a request through **New Work Item** and revisit it through **Work Items**.
- Offer optional discussion, planning and guided task splitting. Let the user review the draft graph before implementation and take a direct route for simple requests.
- Record task dependencies so shared work can be done once before candidates branch.
- Associate chats with tasks and candidates and preserve their history.
- Develop candidates concurrently in independent Git worktrees. Support starting from a common baseline or forking partial work at a specific revision with a chat handoff.

## Acceptance

A user can turn a request into a Work Item and review its proposed tasks and dependencies. They can branch from an in-progress implementation and continue both candidates independently, with the new chat receiving the context needed to proceed.

See [Work Items and chats](../../feature-plans/09-work-items-and-agents.md) and [branching](../../feature-plans/11-candidates-and-graph.md).

## Verification

Verified with the configured OpenCode agent in the running app. An adopted two-task plan kept the shared implementation separate from dependent verification. Two candidates used independent worktrees and chats. The second inherited the reviewed partial work and chat handoff of the first, and their refinement turns ran concurrently.
