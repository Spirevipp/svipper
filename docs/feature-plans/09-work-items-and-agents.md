---
Status: in-progress
Timestamp: "2026-11-24T01:03:14+01:00"
Commit: "806a671"
---

# 09 — Feature Plan: Work Items, tasks and chats

## Description

A Work Item starts as a request. Track its goals, requirements, decisions and progress independently of any individual chat run. Begin with one implicit task and grow a graph when needed. Each task describes a distinct result.

## Guided intake

**New Work Item** offers discussion, planning and guided task splitting, selected by default and individually overridable. Discussion clarifies the goal. Planning identifies approaches and open decisions. Splitting proposes smaller tasks and dependencies so candidates can share prerequisite work. Review the draft graph before authorizing implementation. Simple requests can go directly to work, and stages can be invoked again as requirements evolve.

Pass agreed requirements, decisions and relevant outputs to downstream tasks, keeping source chats accessible. A shaped Idea can carry these into a Work Item that begins with discovery.

See [request classification](22-request-classification.md) for proposed intake suggestions and [Work Item tagging](22-request-classification.md#work-item-tagging).

## Agent execution

A session holds persistent runtime context. A run executes one turn in that session. Tasks and candidates can have several chats for implementation, review and testing. Continue an existing chat or open a fresh one with the same work as context. Preserve session history and execution state through restarts where the runtime supports it. Sequential tasks may reuse a workspace with separate chats.

The first browser workflow connects a provider and model, creates a dedicated Git worktree, and supports planning and implementation turns, cancellation, output replay, change review and checked builds. An accepted local Git revision can seed later work. Work Items should become searchable and revisitable from the Work Items tab.

See [branching and comparison](11-candidates-and-graph.md), [agent activity](10-dashboard.md) and the [self-development checkpoint](../work-plans/completed/18-self-development-checkpoint.md).

See [model selection by task and workflow step](24-model-selection-by-task-and-workflow-step.md) for model and reasoning settings when running work.
