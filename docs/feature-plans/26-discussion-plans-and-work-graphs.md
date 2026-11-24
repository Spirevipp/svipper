---
Status: planned
Timestamp: "2026-11-24T21:39:58+01:00"
Commit: "33d97e5"
---

# 26 — Feature Plan: Discussion Plans and work graphs

## Description

Give Discussions a durable Markdown result, called a **Plan**. Let the user turn that result into an optional work graph for creating and managing related Work Items. Each Work Item has one agent thread.

## Discussion Plans

A Plan records the discussion's result. It may describe implementation steps and acceptance criteria, summarize decisions and evidence, or capture open questions and where to continue exploring. Finishing a Discussion can mean recording that result with unresolved questions still visible. Keep the Plan accessible from its source thread and allow new revisions as the work evolves.

For standalone work, the user can continue the Discussion or convert it to Implementation in the same thread, carrying the Plan forward. A Plan stored by the application is distinct from the repository's [numbered planning records](../planning.md).

## Generate a work graph

1. When the user invokes **Create work graph**, select a Plan revision from the thread and pass the complete Markdown artifact to an agent. Instruct it to identify the end goal, extract distinct outcomes or questions, classify each proposed Work Item and identify which outcomes are prerequisites for others. Associate the draft with the revision it used. If the agent cannot take the whole artifact, report that before generating a draft.
2. Use the source Work Item as the root representing the end goal. Organize the work top-down beneath it. For each new node, propose a title, Work Item type, requested outcome or open decision, and the prerequisites that gate it. Use Discussion for work that needs exploration or a decision and Implementation for actionable code changes. Give grouping and execution prerequisites distinct meanings. The root can depend on the work needed to satisfy its goal.
3. Show the draft in the [Graph canvas](11-candidates-and-graph.md#graph-and-comparison) with editable nodes, types and dependency edges. Validate that prerequisites refer to existing or proposed Work Items and form no cycles, including with existing dependencies. Show when a draft was generated from an earlier Plan revision so the user can review or regenerate it.
4. On adoption, create one thread per new Work Item and carry over the relevant source context, Plan link and prerequisites. Preserve existing Work Item identities and commitments. Apply [execution admission](13-intake-and-scheduling.md#admission-and-queueing) when the user starts or queues work.

## Grow a graph during work

Offer **Add subtask** from an existing Work Item, including one already in progress. The first subtask initializes a graph around the current Work Item. The user can add one Work Item manually or ask the agent to propose a split from a Plan. If the thread has no Plan yet, capture its current findings and open work as one. Once a graph exists, use the same actions to extend it from any Work Item in it. Preserve the current thread, run state and completed work. Review new prerequisites and show which future starts or outcomes they gate.

## Acceptance

- Finish one Discussion with an implementation Plan and another with open decisions. Reopen both Markdown artifacts from their threads.
- Convert a simple Discussion directly to Implementation and retain its context. Verify that it can stay standalone.
- Generate a graph from an entire Plan with both decision and implementation nodes. Review edited types and dependencies, reject invalid dependencies, and verify that each adopted node opens its own thread.
- Add a subtask to an in-progress Work Item, then extend that graph. Verify that its original thread, run history and prior dependencies remain available and that repeated adoption of the same draft creates a single set of nodes.

## Depends on

- [Work Item threads and generic intake](09-work-items-and-agents.md)
- [Graph canvas and candidate navigation](11-candidates-and-graph.md)
- [Request and Work Item types](22-request-classification.md)
- [Dependencies and execution admission](13-intake-and-scheduling.md#admission-and-queueing)
