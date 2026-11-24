---
Status: in-progress
Timestamp: "2026-11-24T01:03:14+01:00"
Commit: "806a671"
---

# 07 — Milestone Plan: Self-developing v1 foundation

## Description

Build the minimum platform needed to develop Svipper through Svipper. Begin with the [minimal checkpoint](../work-plans/completed/18-self-development-checkpoint.md), then increasingly use the platform itself to build its features. The broader v1 goal includes developing competing implementations, comparing them and incorporating the selection into Svipper. Milestones describe capabilities without fixed dates. Priorities may evolve as the platform becomes usable.

## Milestones

1. [Basic self-hosted platform](completed/01-platform.md)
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

## Scope boundaries

Defer multiple agent runtimes, distributed execution, external messaging, a general-purpose plugin framework or marketplace, sophisticated security sandboxing, multi-user collaboration, automatic upstream synchronization between forks and comprehensive autonomous project management. Preserve room for these as projects and their forks evolve.

The [initial feature-complete goal](06-feature-complete.md) extends the foundation. Longer-term directions are collected in the [feature catalog](../feature-plans/README.md).
