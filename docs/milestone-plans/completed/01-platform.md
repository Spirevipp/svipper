---
Status: implemented
Timestamp: "2026-11-24T19:28:47+01:00"
Commit: "185893c"
---

# 01 — Milestone Plan: M1 — Basic Self-Hosted Platform

## Description

Build the initial application in TypeScript and manage packages with pnpm. Build the browser UI with Svelte and Vite, and serve it with Fastify on Node.js.

Use Effect v4 for application logic across the backend, supervisor, agent host and browser API code. The separate agent host embeds OpenCode through `@opencode/sdk/effect`.

- Browser-based interface.
- Application backend and persistent state.
- Embedded OpenCode sessions that stay active through web backend updates.
- Provider setup in the web UI for API keys and supported subscription sign-ins, using the OpenCode SDK's connection flow.
- Chat sessions and streamed agent output.
- Basic project navigation and a Dashboard for active agents and tasks.
- Ability to manage svipper's own source repository.

## Acceptance

A user can open svipper, interact with an OpenCode agent and perform development work on the svipper project through its interface.

Use the [minimal checkpoint work plan](../../work-plans/completed/18-self-development-checkpoint.md) for the streaming self-update demonstration and follow-on work.

The regular local Svipper instance used its embedded OpenCode agent to plan and implement Work Item title search, then checked and activated the result without losing the other active chat. The checkpoint records the update, cancellation and recovery verification.

See [platform architecture](../../feature-plans/08-platform-and-projects.md) and [provider connections](../../work-plans/completed/19-provider-connections.md).
