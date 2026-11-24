---
Status: planned
Timestamp: "2026-11-24T18:38:41+01:00"
Commit: "01f70f1"
---

# 22 — Feature Plan: Request classification

## Description

Support automatic routing in the [generic New composer](09-work-items-and-agents.md#generic-entry-point) and classify each node proposed by the [work-graph agent](26-discussion-plans-and-work-graphs.md#generate-a-work-graph). Evaluate optional triage suggestions and tags separately. Choose the intake classifier after measuring the routing use case.

## Classifying a new prompt

Use the same destination names as the composer. A **Thought** is a quick capture for later. An **Idea** is a concept the user wants to explore or shape. A **Discussion** Work Item explores an open question, a possible approach or a decision. An **Implementation** Work Item describes an actionable code change. Include an **unclear** outcome for prompts with insufficient context or conflicting intent. Auto can fall back to Discussion or accept a manual choice. Short prompts can still describe concrete work.

Assess request type and maturity independently. For example, a prompt can be a draft of a Thought, Idea or Work Item. A Work Item draft may already identify the desired outcome and still need decisions about scope or acceptance criteria. Read the actual saved-draft state from the [composer](14-input-and-chat.md#server-backed-drafts). Use the model to assess the content and the application to track whether the input was saved, submitted or authorized.

## Candidate workflow steps

| Flow | What the classifier could suggest |
| --- | --- |
| New prompt in Auto | Route to Thought, Idea, Discussion or Implementation. An explicit selection in the composer takes precedence. |
| Idea triage | Indicate whether the next step is clarification, discussion or planning. Reassess after material edits or answers when the suggestion is still relevant. |
| Work-graph generation | Assign a Work Item type to each node. The graph agent classifies each outcome while reading the full Plan and proposing dependencies. Review and correct node types when reviewing the graph. |
| Work Item organization | Suggest topic tags during creation or review so related Work Items can be found by search or filtering. |

Suggestions are reviewable and overridable. If a suggestion describes an older revision of the input, discard it. When the classifier abstains, times out, refuses or returns invalid output, preserve the input and allow the user to choose the next step manually. Converting, starting or queuing work follows the existing Svipper workflow and authorization rules.

## Work Item tagging

Explore a project-scoped vocabulary that can support several tags per Work Item. Start by testing suggestions from an approved list. Let users add or remove tags manually, accept or dismiss suggestions, and find Work Items by their accepted tags. Use existing project labels when available. Check whether the vocabulary needs user-defined additions before designing tag creation or management.

## Model evaluation

- Compare TypeSafe's Jev with OpenAI's Decisions API (`POST /v1/decisions`), which currently uses `gpt-6-luna` and returns typed choices, probabilities or rubric scores. Try a fixed choice for request type and one yes/no question per approved tag so multiple tags can match in one call. Evaluate both against a baseline that uses the entry point, the user's selection and simple rules. If a step calls for generated fields or explanations, evaluate the Responses API with Structured Outputs for that step. [TypeSafe API](https://api.typesafe.ai/redoc) · [OpenAI Decisions API](https://developers.openai.com/api/docs/guides/decisions) · [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- Label a representative set of Svipper prompts and Work Items. Include terse actionable requests, exploratory Ideas, drafts of each type, mixed intent, follow-ups that need context and items with multiple tags. Keep a held-out set for comparison.
- Compare per-class precision and recall, tag precision and recall, and the error rate at different abstention rates. Track how often a suggestion sends users to the wrong flow or asks an unnecessary question. Measure end-to-end latency and cost per usable suggestion, including failures and retries.
- Test with the same minimum relevant context for each provider. Review the effect of sending project text to a hosted service and compare a local classifier if that limits adoption. Use synthetic or approved examples for provider evaluation. Budget OpenAI Decisions usage through an API organization with API access and billing. Eligible ChatGPT Pro and Business API credit grants can fund the linked organization. [OpenAI API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform) · [API credit eligibility](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
- Set acceptable error, latency and cost targets for each proposed step before evaluating the held-out set. Record the endpoint, model and label or rubric versions, results and fallback behavior. Use the results to decide which steps warrant model assistance and whether any can share a provider.

## Acceptance

- Evaluate Auto routing against a Discussion default with manual selection. Include prompts that need a decision and short prompts ready for implementation. Verify explicit choices, fallback, correction and preservation of saved drafts and execution authorization.
- Review generated graphs with mixed Discussion and Implementation nodes. Verify that the user can correct the type of any node before adoption.
- Decide whether optional triage and tagging warrant rollout after comparing each with its baseline.
- If tagging is selected, verify that several accepted tags can be stored, edited and used to filter Work Items, and that a later suggestion preserves user edits.

## Depends on

- [Intake, backlog and scheduling](13-intake-and-scheduling.md) for Thought capture, Idea triage and admission.
- [Work Items, tasks and chats](09-work-items-and-agents.md#generic-entry-point) for the New composer and Work Item types.
- [Discussion Plans and work graphs](26-discussion-plans-and-work-graphs.md) for classifying proposed graph nodes.
- [Composer input, drafts and chat rendering](14-input-and-chat.md#server-backed-drafts) for saved-draft behavior.

## Related plan

[Complexity-based model and reasoning selection](25-complexity-based-model-and-reasoning-selection.md) evaluates classification for execution settings.
