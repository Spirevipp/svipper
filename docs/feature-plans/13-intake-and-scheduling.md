---
Status: planned
Timestamp: "2026-11-23T20:29:49+01:00"
Commit: "f7273cd"
---

# 13 — Feature Plan: Intake, backlog and scheduling

## Description

Capture, shape and prioritize requests before dispatching work. The full intake flow belongs to the [initial feature-complete goal](../milestone-plans/06-feature-complete.md).

## Thoughts, Ideas and decisions

The Inbox is a quick-capture to-do list. Check off a Thought or use **Convert to Idea** to preserve its original text and start triage. Ideas can also be created directly. An agent assesses completeness and complexity, asks focused questions, presents suggestions or drafts a plan with tasks and candidates. Carry discussion and decisions into the Work Item. Execution begins with explicit user authorization.

See [request classification](22-request-classification.md) for proposals to assist capture and Idea triage.

In planning or discussion, present proposals as suggestion cards. Select a card with optional notes or request revisions to one card or the entire set with optional feedback. Record accepted decisions for later planning and tasks.

## Deferral and the Ideas view

Defer an Idea, discussion, plan or Work Item to the backlog and resume with its context, progress and dependencies intact. Identify the specific decision or outcome each dependent needs where possible. Prioritize blocking Ideas, support manual pinning and filter by blocking, stale, deferred or awaiting input. Opening a blocker shows the unresolved decision and the work waiting on it.

## Admission and queueing

Start gives a ready task priority for the next slot. Queue waits for prerequisites or capacity. Dispatch eligible tasks in queue order, skipping blockers so unrelated work proceeds. Stop removes queued work from dispatch or requests cancellation of an active turn. Preserve chat, workspace and partial work for explicit restart.

Svipper owns dependencies across tasks, Work Items, tracks and development outcomes. Integration can wait for shared implementation, platform work for the revision containing a project capability, and deployment for successful validation. Show dependency state, readiness, completion, execution state and the reason for each wait.

Use the same admission path for manual and queued starts. A basic ready-task queue can be developed inside Svipper first. Extend it to dependency-aware scheduling and a configurable maximum across Idea triage, planning and implementation. A chat awaiting input should release its slot. Later work can extend background execution, agent coordination, review workflows and automation.
