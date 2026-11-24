---
Status: planned
Timestamp: "2026-11-24T21:39:58+01:00"
Commit: "33d97e5"
---

# 06 — Milestone Plan: Initial feature-complete goal

## Description

Build on the self-development foundation with an end-to-end workflow for capturing, shaping, prioritizing and executing work. Begin with the generic entry point and the Discussion-to-Plan flow. Graph generation builds on that result artifact.

## Acceptance

- Use New to choose a destination or let Auto classify the request. Start exploratory work as a Discussion and retain the path from Thoughts and Ideas into Work Items.
- Save a Discussion's result as a Markdown Plan, including open decisions when applicable. Continue directly as a standalone Implementation in the same thread, or generate and review a work graph rooted in the original end goal.
- Use the graph to create typed Work Items with their own threads and prerequisites. Grow an existing Work Item into a graph as more work emerges.
- Run concurrent Discussions. Start, queue or stop code changes on main with one writer per checkout by default. Opt in to parallel worktrees. Respect prerequisites and agent capacity, and retain checkout ownership when an implementation waits for input and needs to resume.
- Select or annotate suggestions, request individual or collective revisions and carry accepted decisions forward.
- Defer and resume unfinished work with its context and dependencies. Find blocking, stale, deferred and awaiting-input Ideas.

See [generic intake](../feature-plans/09-work-items-and-agents.md#generic-entry-point), [Discussion Plans and work graphs](../feature-plans/26-discussion-plans-and-work-graphs.md) and [intake, scheduling and deferral](../feature-plans/13-intake-and-scheduling.md). Additional runtime, remote execution, platform specialization and external integration directions have no assigned release. [Improve](../feature-plans/17-project-specialization.md#improve-the-projects-svipper-fork) is deferred until Svipper is ready for other projects.
