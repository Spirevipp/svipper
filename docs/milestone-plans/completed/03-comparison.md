---
Status: implemented
Timestamp: "2026-11-24T20:15:35+01:00"
Commit: "e8ae900"
---

# 03 — Milestone Plan: M3 — Graph, Previews and Comparison

## Description

Make work visible across open Work Items and provide tools to inspect and compare candidates.


- Show all open Work Items in a top-down Graph overview, with the full task and candidate graph of each.
- Open the corresponding Work Item in a dedicated graph detail view when the user clicks a node. Preselect that node and show its status, chat, outputs and available actions in an information block.
- Inspect changes and results, launch live previews and compare candidates in the browser.
- Continue refining candidates independently.

## Acceptance

The user can see how open work fits together, drill into a specific node, and inspect competing implementations to decide which to use.

See [Graph, previews and comparison](../../feature-plans/11-candidates-and-graph.md).

## Verification

Verified in the internal browser. The overview showed multiple open Work Items. Selecting Candidate B opened its full graph and chat, and both checked variants rendered their different empty-state guidance in side-by-side previews. The completed shared task and the passed-over candidate remained visible after selection.
