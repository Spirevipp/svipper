---
Status: in-progress
Timestamp: "2026-11-24T20:34:34+01:00"
Commit: "838dbfa"
---

# 11 — Feature Plan: Candidates, Graph and integration

## Description

Treat a candidate as a persistent approach to a task. Candidates can differ in architecture, implementation, technology, design or workflow. Give each its source, agent sessions, execution state, history and results. Use common acceptance criteria and normally a common baseline. An iteration refines a candidate.

The [v1 walkthrough](../milestone-plans/completed/07-v1-foundation.md#verification) verified reviewed forks, Graph navigation, checked Svipper previews, selection and promotion. Browser and computer-use tooling for agents remains a future extension.

## Branch from here

Fork from the original baseline or a specific revision of an in-progress task or candidate. Let the user review which uncommitted edits to include in a local checkpoint commit. Create an independent branch and worktree and a fresh chat. Hand off requirements, decisions, implementation state, remaining work and instructions for the new approach. Link to the source chat at the fork point. Both candidates can continue independently, with different agents, tools and execution resources.

## Graph and comparison

Show standalone Work Items, work graphs and candidates on one scrollable canvas, including completed nodes and candidates passed over. In a [work graph](26-discussion-plans-and-work-graphs.md), show the end goal above its related Work Items and indicate which links are prerequisites. Distinguish those links from grouping and from candidate forks. A searchable dropdown jumps to open nodes and prioritizes turns that are queued, running or waiting for input. Hovering over or selecting a node shows its type, status, outcome or open question, and prerequisite progress. **Open Work Item** opens its thread, outputs and actions in the standard Work Item view.

Select a node to access candidate comparison for its Work Item below the canvas. Compare live web previews side by side. For backend work, inspect diffs, architecture descriptions, test outcomes, benchmarks and runtime behavior. Other projects can preview generated files, logs or interactive tools. Keep candidates available for further independent refinement during comparison.

## Selection and promotion

Record the chosen and passed-over candidates and the reasoning. Keep the latter inspectable and resumable. Integrate the selected revision into the target branch, preserve relevant history, resolve conflicts and validate the integrated build. Combining compatible work from multiple candidates is a separate decision. Longer-term evaluation can add automated tests, benchmarks, agent evaluations, visual comparison and synthesis.

## Browser and computer-use testing

Give Svipper built-in tools to interact with and test the web interfaces it develops, including Svipper itself. Direct testing to the preview for the intended Work Item or Candidate and link the results to that work.

Evaluate embedded Playwright tooling for browser automation and open computer-use systems for visual interaction. The integration choice is open.

## Depends on

[Work Items, tasks and chats](09-work-items-and-agents.md) and [isolated execution resources](08-platform-and-projects.md).
