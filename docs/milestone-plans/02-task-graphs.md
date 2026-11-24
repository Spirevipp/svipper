---
Status: in-progress
Timestamp: "2026-11-23T23:32:29+01:00"
Commit: "ec5fba8"
---

# 02 — Milestone Plan: M2 — Work Items, Task Splitting and Parallel Candidates

## Description

Turn a request into a Work Item and support independent approaches to its tasks.

Managed Work Items can propose and adopt a reviewed task plan, then fork reviewed partial work into independent candidate worktrees. The candidate's chat starts with a source handoff. Configurable slots allow independent worktrees to execute concurrently. The full acceptance scenario remains open.

- Submit a request through **New Work Item** and revisit it through **Work Items**.
- Offer optional discussion, planning and guided task splitting. Let the user review the draft graph before implementation and take a direct route for simple requests.
- Record task dependencies so shared work can be done once before candidates branch.
- Associate chats with tasks and candidates and preserve their history.
- Develop candidates concurrently in independent Git worktrees. Support starting from a common baseline or forking partial work at a specific revision with a chat handoff.

## Acceptance

A user can turn a request into a Work Item and review its proposed tasks and dependencies. They can branch from an in-progress implementation and continue both candidates independently, with the new chat receiving the context needed to proceed.

See [Work Items and chats](../feature-plans/09-work-items-and-agents.md) and [branching](../feature-plans/11-candidates-and-graph.md).
