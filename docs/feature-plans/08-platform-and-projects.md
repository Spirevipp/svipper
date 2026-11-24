---
Status: in-progress
Timestamp: "2026-11-24T16:25:51+01:00"
Commit: "3964828"
---

# 08 — Feature Plan: Self-hosted platform and project model

## Description

Svipper is a browser-first environment for developing, experimenting with, managing and operating software using agents and conventional development tools. Each project can customize its Svipper source and define where its Work Items run. Project development changes the managed software. Platform development changes that project's Svipper instance. Both tracks use the same Work Items and can depend on one another. For example, a new management view can depend on the project capability it exposes.

## Canonical self-development layout

For Svipper itself, the launch checkout is both the Svipper source and the project it develops. The supervisor resolves that Git root at startup and honors `SVIPPER_REPOSITORY` for an explicit source checkout. New Work Items start from a branch or the accepted Svipper revision in that repository. The instance keeps its runtime state, releases and dedicated agent worktrees in its state directory, outside the source checkout. See the [running instructions](../running.md#develop-svipper-in-the-browser) and [self-development checkpoint](../work-plans/completed/18-self-development-checkpoint.md).

Use this layout as the reference for other forks. The [planned execution modes](13-intake-and-scheduling.md#implementation-modes) select the implementation workspace at dispatch, with queued work on the target repository's main checkout by default. Each fork defines its repository selection and development setup. For example, a fork may offer a repository picker for a project spanning several repositories. See [source fork layouts](17-project-specialization.md#source-layouts) and [project onboarding](21-agent-led-project-onboarding.md).

## Implementation details

- Let the fork associate its project with source repositories, development environments and other resources. Keep the installed application and durable development records outside editable source worktrees so competing versions can be tested before activation.
- Run locally on a trusted private machine or VM with the permissions needed for the work. Isolate simultaneous candidates' working directories, processes, ports, temporary directories and application state for correctness. Retain execution logs and generated artifacts.
- Use pnpm and TypeScript, Svelte and Vite for the browser, and Fastify on Node.js for the API and live streams. Effect v4 handles application logic, typed failures, asynchronous work and resource lifetimes across browser API code, backend, supervisor and agent host.
- The supervisor owns the stable address, startup, recovery and handoff. Fastify owns development objects, scheduling, workspace allocation and orchestration of previews. The agent host owns sessions, transcripts and tools. Start with local SQLite for application state and the embedded OpenCode store.
- Persist tasks, candidates, dependencies, implementation progress, execution environments, decisions and run records as those features arrive. A project should be resumable across restarts.

Keep both the reusable base and each project's fork independently extensible. The roadmap prioritizes the working self-development loop. Design detailed APIs, schemas, scheduling algorithms and deployment mechanisms as their subsystems are developed.

See [current architecture](../architecture.md), [project specialization](17-project-specialization.md) and the [foundation milestone](../milestone-plans/completed/01-platform.md).
