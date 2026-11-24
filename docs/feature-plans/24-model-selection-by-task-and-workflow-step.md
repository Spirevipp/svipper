---
Status: planned
Timestamp: "2026-11-24T18:35:21.894Z"
Commit: "e27fcf6"
---

# 24 — Feature Plan: Model selection by task and workflow step

## Description

Let users choose different provider models for individual Work Item tasks and workflow steps while keeping a Svipper default. A Work Item can use different models for discussion, planning, task splitting, implementation and review. Let users choose a reasoning level where the selected model and runtime support it.

## Configuration and execution

- Expose available choices through the existing provider and runtime interfaces. Show the effective provider, model and applicable reasoning level at the point where the user reviews or starts the work.
- Use a narrower explicit choice ahead of a broader one. The proposed order is a choice for the current step or turn, a task choice, a configured default for that workflow step, and then the existing Svipper default. Confirm which workflows need each control before choosing the settings layout.
- Carry the resolved choice into execution and retain the actual settings with the run. Define when a queued run's choice becomes fixed, and make the effect of later settings changes visible. Check which runtimes support a model change in an existing session and make any requirement for a fresh session explicit.
- If the explicit choice becomes unavailable, explain the issue and let the user select an available configuration. For models without a selectable reasoning level, show the supported runtime behavior.

[Request classification](22-request-classification.md) may use Jev or another evaluated classifier for intake suggestions. [Complexity-based model and reasoning selection](25-complexity-based-model-and-reasoning-selection.md) builds on the same model controls and adds automatic recommendations. Explicit choices take precedence when automatic selection is enabled.

## Acceptance

- A Work Item can use one model for planning and another for implementation. Two tasks can use different choices for the same step, and an explicit step choice can override its task setting without changing other tasks.
- Existing Work Items can still run with the saved default. The displayed choice matches what the runtime receives, including supported reasoning settings, and the run history records which configuration was used.
- Verify the behavior when a queued or resumed run's selected model is unavailable or a runtime only supports switching models in a fresh session.

## Depends on

- [Work Items, tasks and chats](09-work-items-and-agents.md) for task boundaries, intake stages and runs.
- [OpenCode provider connections](../work-plans/completed/19-provider-connections.md) for the current model selector and provider catalog.
