---
Status: in-progress
Timestamp: "2026-11-24T01:03:14+01:00"
Commit: "806a671"
---

# 09 — Feature Plan: Work Items, tasks and chats

## Description

A Work Item is one agent thread with a purpose, status and history. A Discussion and an Implementation are both Work Item types. A Work Item can stand alone or belong to a [work graph](26-discussion-plans-and-work-graphs.md). Its type may change as the work develops.

## Generic entry point

Replace the guided-stage checkboxes with one **New** composer for Svipper intake. Buttons select a type explicitly or hand the choice to **Auto**. An explicit choice takes precedence. Auto uses [request classification](22-request-classification.md) and shows the chosen route so the user can correct it. Use Discussion as the normal starting point, including when an automatic choice is inconclusive. Supported intake destinations such as Thoughts and Ideas can use the same entry point while retaining their existing meaning.

A Discussion can produce a Markdown Plan and continue as a single Implementation Work Item in the same thread. It can also become the root of a work graph. The user can request either action when it suits the work. A concrete request may start as Implementation directly. Starting or queuing code changes remains an explicit action governed by [execution scheduling](13-intake-and-scheduling.md#admission-and-queueing).

## Threads and execution

A thread can contain many turns. Keep the conversation, decisions, artifacts and progress available when a Work Item changes type or joins a graph. Each child Work Item and candidate has its own thread with a link to its source. Keep Svipper's thread identity stable across runtime session changes and preserve the transcript and execution state through restarts where the runtime supports it.

The first browser workflow uses a dedicated Git worktree per Work Item and supports planning and implementation turns, cancellation, output replay, change review and checked builds. The revised workflow selects a workspace at implementation dispatch according to the [execution mode](13-intake-and-scheduling.md#admission-and-queueing). Work Items remain searchable and revisitable from the Work Items tab.

## Acceptance

- Start a Discussion from New without allocating an implementation workspace. A clear implementation request can take the direct route by manual choice or Auto.
- Correct an automatic route, keep the original prompt and verify that choosing a route leaves code execution awaiting authorization.
- Convert a Discussion into standalone implementation and retain its thread, Plan and decisions. Start a work graph from the same thread when the scope grows.

See [branching and comparison](11-candidates-and-graph.md), [agent activity](10-dashboard.md), [model and reasoning settings](24-model-selection-by-task-and-workflow-step.md) and the [self-development checkpoint](../work-plans/completed/18-self-development-checkpoint.md).
