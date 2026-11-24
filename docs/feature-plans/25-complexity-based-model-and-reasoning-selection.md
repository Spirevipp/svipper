---
Status: planned
Timestamp: "2026-11-24T18:35:22.040Z"
Commit: "e27fcf6"
---

# 25 — Feature Plan: Complexity-based model and reasoning selection

## Description

Assess the complexity of a Work Item task or workflow step and use that assessment to select a model and reasoning level. Evaluate Jev as a candidate for the assessment. Let users inspect the result and override either the complexity assessment or the resulting model and reasoning settings.

## Complexity assessment

Assess the work about to run using the task goal, known constraints and relevant outputs from earlier steps. Evaluate whether scope, uncertainty, dependencies and required verification distinguish tasks that benefit from different model and reasoning settings. Define the labels and rubric before evaluation, including an outcome for cases with too little information. Reassess when the task or step materially changes and preserve any user override.

## Model and reasoning selection

- Map each supported complexity outcome to a provider model and a supported reasoning level. Keep the mapping configurable so users can choose which available models serve their workflows. Confirm the rubric and initial mappings with evaluation before enabling them.
- Show the assessed complexity and the proposed execution settings before a turn starts. Allow automatic selection when enabled. A user-picked model or reasoning setting takes precedence over the corresponding automatic choice. Changing the complexity manually updates the suggestion and preserves any explicit execution settings.
- Use the existing model selection defaults when classification abstains, times out, fails or has gone stale, or when the mapped settings are unavailable. Show the resulting settings and why the suggestion could not be used.

## Evaluation and acceptance

- Compare Jev and other candidates from the base classification evaluation against manually labeled examples and a fixed default configuration. Measure task outcomes, override frequency, cost and latency before deciding where to enable automatic selection. Include short but complex tasks and tasks whose complexity changes between workflow steps.
- Verify that different complexity outcomes can select different model and reasoning settings, and that Svipper shows the settings the runtime receives.
- Verify manual overrides for complexity, model and reasoning, including after reassessment. Verify that missing or stale suggestions and unavailable mappings leave the task usable with the effective defaults.

## Depends on

- [Request classification](22-request-classification.md) for classifier evaluation and handling of suggestions.
- [Model selection by task and workflow step](24-model-selection-by-task-and-workflow-step.md) for available settings, execution and overrides.
