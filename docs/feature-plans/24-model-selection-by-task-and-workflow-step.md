---
Status: planned
Timestamp: "2026-11-24T19:37:54+01:00"
Commit: "e27fcf6"
---

# 24 — Feature Plan: Model and reasoning settings

## Description

Let users choose a provider model and a supported reasoning level for each agent, chat and Work Item task. Preserve step-level selection so a Work Item can use different settings for discussion, planning, task splitting, implementation and review.

## Providers default

Extend the existing default model control in **Settings → Providers** so the user can save a default reasoning level for the selected model. Offer the levels supported by that model and runtime, with a way to use the model's default behavior. When the user changes the default model, refresh the available levels and save a supported level or the model default. Existing saved model selections without a reasoning setting should continue to use the runtime's default behavior.

## Agent, chat, task and workflow settings

- Let users set or clear a model and reasoning choice on an agent, a chat or a task. Agent settings apply to that agent's work, chat settings apply to turns in that chat, and task settings apply to runs for that task. Allow configured defaults for workflow steps.
- Preserve an explicit choice for the current step or turn. Define and test precedence where agent, chat and task scopes overlap. An unset scope inherits the applicable settings, with the Providers default as the final fallback. Explain how inheritance works when a narrower scope selects a model that lacks the inherited reasoning level.
- Expose available choices through the existing provider and runtime interfaces. When the user reviews or starts work, show the effective provider, model and reasoning level, along with where the selections came from. If an explicit choice becomes unavailable, explain the issue and let the user select an available configuration. For models without a selectable reasoning level, show the supported runtime behavior.
- Carry the resolved choice into execution and retain the actual settings with the run. Define when a queued run's choice becomes fixed, and make the effect of later settings changes visible. Check which runtimes support a model change in an existing session and make any requirement for a fresh session explicit.

[Request classification](22-request-classification.md) may use Jev or another evaluated classifier for intake suggestions. [Complexity-based model and reasoning selection](25-complexity-based-model-and-reasoning-selection.md) builds on the same model controls and adds automatic recommendations. Explicit choices for the work take precedence when automatic selection is enabled.

## Acceptance

- Save a default model and reasoning level in **Settings → Providers**, reload Svipper, and verify a run without overrides receives the saved settings. Verify that an existing saved model without a reasoning setting still works.
- Assign model and reasoning settings independently to an agent, a chat and a task. Test distinct settings at each scope, overlapping scopes, and clearing an override to restore inheritance. Verify that the UI and run history reflect the model and reasoning level the runtime used.
- Use one model and reasoning level for planning and another for implementation in the same Work Item. Verify that changing step settings applies to the intended work.
- Verify the behavior when a chosen reasoning level is incompatible with the effective model, a queued or resumed run's selected model is unavailable, or a runtime only supports switching models in a fresh session.

## Depends on

- [Work Items, tasks and chats](09-work-items-and-agents.md) for task boundaries, intake stages and runs.
- [OpenCode provider connections](../work-plans/completed/19-provider-connections.md) for the current model selector and provider catalog.
