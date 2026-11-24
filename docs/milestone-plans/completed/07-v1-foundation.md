---
Status: implemented
Timestamp: "2026-11-24T20:15:35+01:00"
Commit: "e8ae900"
---

# 07 — Milestone Plan: Self-developing v1 foundation

## Description

Build the minimum platform needed to develop Svipper through Svipper. Begin with the [minimal checkpoint](../../work-plans/completed/18-self-development-checkpoint.md), then increasingly use the platform itself to build its features. The broader v1 goal includes developing competing implementations, comparing them and incorporating the selection into Svipper. Milestones describe capabilities without fixed dates. Priorities may evolve as the platform becomes usable.

## Milestones

1. [Basic self-hosted platform](01-platform.md)
2. [Work Items, task splitting and parallel candidates](02-task-graphs.md)
3. [Graph, previews and comparison](03-comparison.md)
4. [Selection, integration and self-update](04-integration.md)
5. [Dependencies and task queues](05-task-queues.md)

## Acceptance scenario

The primary demonstration of v1 should be a self-development Work Item.

1. The user requests an improvement to the Svipper interface and reviews a proposed plan with shared and candidate-specific work.
2. The shared work is completed once. The user forks an in-progress implementation, then continues both candidates in independent worktrees and OpenCode chats.
3. With more than one Work Item open, the user sees each full graph in the overview and opens a candidate's detail view directly from its node.
4. The user previews both versions, compares the results and records a selection. The open Work Item's graph still shows the completed shared task and the candidate that was passed over.
5. The selected implementation is integrated and validated, then activated. Existing Work Items, decisions and chats remain available after the update.

A secondary demonstration should verify that a dependent task remains queued until its prerequisite is satisfied.

Open and manage Svipper's own repository for this demonstration. Verify that decisions, chats and development state survive the update.

## Verification

On 2026-11-24, the running Svipper instance used its configured OpenCode agent to plan and develop two versions of a Work Item empty-state improvement. The operator reviewed and adopted a plan with a shared task and dependent verification. The shared implementation was completed once, and the queued dependent ran under its original run ID once the prerequisite was marked complete.

Candidate B started from Candidate A's reviewed partial work and source chat handoff. Two turns then refined the candidates in parallel in separate Git worktrees and chats. In the internal browser, the Graph overview showed multiple open Work Items and opened Candidate B's detail directly from its node. Both checked previews rendered side by side. The operator selected Candidate B for its explanation of the isolated Git worktree.

Svipper checked the integration, advanced `refs/heads/codex/v1-acceptance` and activated release `af120dc5-049e-4b1f-9f3b-4f1d2aead2a2` from `cf3c5b6`. During that planned restart, the running turn completed and the held turn dispatched afterward. The same tab retained the selected node, shared task, passed-over candidate and chat. The validated revision was fast-forwarded onto local `main`. A compatible follow-up gave wrapped Graph labels more room and advanced the running release to `c1054ab2-718b-4f02-a76c-44e8a361cf21`.

The automated suite verified compatible web replacement, persistent queued work, independent previews, resumed dispatch, and rollback after a deliberately failed migration. See [the verification summary](../../architecture.md#verification).

## Scope boundaries

Defer multiple agent runtimes, distributed execution, external messaging, a general-purpose plugin framework or marketplace, sophisticated security sandboxing, multi-user collaboration, automatic upstream synchronization between forks and comprehensive autonomous project management. Preserve room for these as projects and their forks evolve.

The [initial feature-complete goal](../06-feature-complete.md) extends the foundation. Longer-term directions are collected in the [feature catalog](../../feature-plans/README.md).
