---
Status: implemented
Timestamp: "2026-11-23T23:43:14+01:00"
Commit: "377fffb"
---

# 19 — Work Plan: OpenCode provider connections

## Description

Connect a provider and choose a model from the web UI. Initialize the project context and discover providers and supported methods through the embedded OpenCode SDK.

The agent host handles API-key submission and delegates supported subscription sign-ins to the provider. Svipper shows instructions, progress, cancellation and errors and lets the user select an available chat model. OpenCode owns credentials and the provider protocol. Svipper stores the model preference separately. Provider-specific forms requiring additional inputs are outside this delivered scope.

## Verification

Verified a real turn with an API key and a separate turn using the ChatGPT subscription connection. See the [operating guide](../../running.md) and [verification record](../../architecture.md#verification).
