# svipper — Initial Design Document

**Status:** Initial design / Draft  
**Scope:** Product vision, core concepts and high-level architecture

## 1. Overview

**svipper** is a self-extensible, AI-powered project development and management platform.

Its purpose is to provide a unified environment for developing, experimenting with, managing and operating software projects using AI agents alongside traditional development tools.

Unlike generic coding assistants or project management applications, svipper is intended to become an integral part of the project it manages. Each project may contain its own source-level fork of svipper, allowing the platform itself to be customized and extended specifically for that project.

A defining feature of svipper is its ability to develop itself. The platform's own source code can be managed through svipper, allowing new features, interfaces and integrations to be designed, implemented, tested and incorporated using its existing development workflows.

svipper is intended to evolve continuously, both as a reusable foundation and independently within individual projects.

## 2. Design Principles

### 2.1 Self-Development

svipper must be capable of managing its own development.

Its own repository is treated as a project, using the same development features that are available to other projects.

The platform should support modifying, testing and updating itself without requiring an entirely separate development workflow.

The running application must remain independent from source workspaces being modified, allowing new implementations to be tested before replacing the active version.

### 2.2 Source-Level Project Specialization

svipper is not intended to be a generic application that only adapts to a project through configuration files.

Instead, projects may contain their own source-level fork of svipper, providing the freedom to modify any part of the platform to suit the project's requirements.

Customizations may include:

- New interface components and views.
    
- Project-specific development and management tools.
    
- New integrations and external services.
    
- Additional AI capabilities and workflows.
    
- Modified agent behavior and execution procedures.
    
- Changes to svipper's own architecture.
    

The reusable foundation should provide a useful starting point, without limiting the capabilities of project-specific forks.

Shared improvements may eventually be transferred between different instances, but independent evolution must remain possible.

### 2.3 Candidates as First-Class Development Objects

svipper must inherently support developing multiple competing solutions to the same problem.

Candidates may involve different implementations, architectures, designs, workflows or technologies.

Each candidate can be developed independently, potentially using different AI agents, tools and execution environments.

The platform must support comparing their results, continuing work on individual candidates, and selecting or combining implementations.

Candidates are persistent development objects with associated source code, execution state, history and results.

### 2.4 AI Runtime Independence

svipper should eventually support multiple interchangeable or complementary AI agent runtimes.

Different runtimes may provide different capabilities, and the platform should not assume that all runtimes expose identical functionality.

The long-term architecture should allow:

- Selecting a runtime for a particular task or conversation.
    
- Using multiple runtimes within the same project.
    
- Selecting runtimes based on supported capabilities.
    
- Combining runtime-specific functionality with svipper's own features.
    
- Supporting new runtimes without redesigning the project management system.
    

The initial implementation will use **OpenCode** exclusively.

Potential future runtimes include Pi and OpenAI Codex.

### 2.5 Persistent, Structured Development

svipper maintains Work Items, tasks, candidates, dependencies, implementation progress, execution environments and decisions. Agent chats are linked to the work they support.

This structure enables long-running work, resumable development, automated scheduling and meaningful comparison of results.

### 2.6 Extensible User Interface

The primary interface is a web application.

Traditional chat is one interaction method, but the platform should support additional interfaces appropriate to the current project and task.

Examples include visual editors, application previews, annotations, architecture diagrams, dashboards, configuration editors and management controls.

The UI is itself part of the customizable platform source.

### 2.7 Local-First, Trusted Execution

svipper is intended for private use on trusted infrastructure, such as a dedicated VM or machine.

Agent execution should generally have the permissions necessary to perform development and management tasks without artificial limitations.

Security sandboxing is not a primary design objective.

However, separate implementations must have independent working directories, processes and other resources where necessary to prevent accidental interference.

**Execution isolation for correctness is distinct from security sandboxing.**

## 3. Core Development Model

### 3.1 Projects

A project represents the software or system being developed or managed.

Projects are associated with source repositories, development environments and other relevant resources.

A project may include its own customized svipper source and application.

The initial managed project will be svipper itself.

### 3.2 Development Tracks

svipper distinguishes two primary development tracks:

**Project Development**

Work targeting the actual software or system being developed.

**Platform Development**

Work targeting the project's svipper instance, such as implementing new development tools, UI views or integrations.

Both tracks use the same Work Item and execution model.

Tasks across the two tracks may depend on each other.

For example, a task to expose a new project capability in the svipper UI may depend on the Work Item that delivers that capability.

### 3.3 Work Items and Tasks

A Work Item begins with a user request and tracks its goal, requirements, progress and decisions. It can start with a single task and grow into a graph of tasks, dependencies, candidates and selection decisions. A task represents a distinct result needed to complete the Work Item. Work Item completion is assessed against its requirements independently of individual chat runs.

The user can choose guided discussion, planning and task splitting when submitting a request. Discussion clarifies the goal, planning identifies the approach and open decisions, and task splitting proposes smaller pieces when useful. Shared work can be done once as a prerequisite for competing candidates.

The default guided flow drafts the graph for review before implementation starts. The stages can be skipped for a direct request or used later to refine an existing Work Item. Downstream tasks can use the agreed requirements, decisions and relevant outputs from earlier work, with the source chats available for reference.

### 3.4 Candidates

A candidate is one approach to satisfying a task. Competing candidates normally share a starting revision and acceptance criteria. Each can have its own worktree, agent sessions, execution resources, implementation history and results. Candidates that are passed over can be retained for later inspection or development.

### 3.5 Iterations

Iterations represent successive refinements of a candidate. A user can explore a different direction by creating another candidate from the original baseline or from a point in the existing implementation.

### 3.6 Agent Sessions and Runs

An agent session represents a persistent conversation or working context associated with an AI runtime.

A run represents a specific execution within that session.

A task or candidate may have multiple chats for implementation, review and testing. The user can continue a chat or start a fresh one with the same task or candidate as context.

Session history and execution status should remain accessible across application restarts where supported by the runtime.

### 3.7 Workspaces and Previews

A workspace represents the source directory and execution resources used by a particular implementation.

Sequential tasks can share a workspace while using separate chats. Candidates developed concurrently use independent worktrees and execution resources as needed.

Previews provide ways to inspect the results of development.

Examples include running web applications, generated files, test results, logs and interactive tools.

Different types of projects may expose different preview capabilities.

### 3.8 Decisions

svipper records the selected candidate, the candidates passed over and the reasoning. Selection records the preferred result. Integration applies the selected revision and validates it in the target project.

## 4. Parallel Development and Comparison

Parallel solution development is a core capability of svipper.

The user may develop multiple candidates for a task concurrently, inspect their results and continue refining each before making a selection. Git worktrees provide independent source directories.

### 4.1 Branching from Partial Work

**Branch from here** starts a new candidate from an in-progress task or candidate. The new branch and worktree start at a specific Git revision. When the fork needs uncommitted edits, the user can review which changes go into a local checkpoint commit.

The new candidate starts with a fresh chat in its worktree. A handoff carries the relevant requirements, decisions, current implementation state and remaining work, plus the instruction for the new approach. The user can open the source chat at the fork point. Both lines of work can then continue independently.

### 4.2 Comparison Interfaces

The comparison interface should adapt to the type of work being performed.

For web applications, it may present multiple live running versions side by side.

For backend development, it may present code changes, architecture descriptions, test outcomes, benchmarks and runtime behavior.

The user should be able to inspect each candidate and continue working on it without abandoning the comparison.

### 4.3 Promotion

The selected candidate may be integrated into the project's primary development branch.

The integration process should preserve relevant history and handle conflicts or incompatibilities where necessary.

Combining compatible work from multiple candidates is a separate integration decision.

## 5. Dependencies and Execution Scheduling

Work Items and tasks may depend on other Work Items, tasks or development outcomes.

For example:

- An integration task waits for the shared implementation it depends on.
    
- A platform integration starts from a revision that contains the corresponding project capability.
    
- A deployment task requires a successful implementation and validation.
    

svipper should support holding dependent work until its prerequisites are satisfied.

Once dependencies are satisfied, eligible work may be scheduled automatically according to the configured workflow.

The dependency model belongs to svipper rather than any individual agent runtime.

Initial scheduling can be simple, with more advanced orchestration introduced later.

Dependencies, readiness, completion and execution state should remain explicit and inspectable.

## 6. High-Level Architecture

Effect v4 provides a common model for application logic across the Fastify backend, supervisor, agent host and browser API code. It handles asynchronous operations, resource lifetimes and expected failures.

### 6.1 Web Interface

The browser UI uses Svelte and builds with Vite. Svelte manages rendering and view state. Effect handles API requests, validates shared messages and manages stream reconnections in the browser.

The self-development foundation uses top-level navigation for **Home**, **New Work Item**, **Work Items**, **Graph** and **Settings**. The [initial feature-complete goal](#11-initial-feature-complete-goal) adds **Inbox** and **Ideas**.

- **Home** groups the Svipper logo, name and house icon into a single control that opens the Dashboard. The Dashboard groups agents by input needed, running and recent activity, with a consistent color and label for each agent type.
- **New Work Item** is the direct entry point for a work request. Discussion, planning and task splitting are selected by default and can be toggled individually above the prompt.
- **Work Items** provides a searchable list of requests.
- **Graph** opens a top-down overview of all Work Items that are still open. Each appears with its full graph, including completed tasks and candidates passed over. Clicking a node opens that Work Item's graph in a dedicated detail view with the clicked node selected. An information block shows that node's status, chat, outputs and available actions. Selecting another node updates the block in place.
- **Settings** groups app configuration, including the **Providers** screen for connections and model selection.

The interface also supports candidate comparison, previews, inspection and project-specific extensions.

### 6.2 Application Backend

The main platform service uses Fastify on Node.js for the API and live event streams. The supervisor serves the browser entry point and built UI assets at the same address.

Responsibilities include:

- Managing projects and development objects.
    
- Maintaining persistent application state.
    
- Coordinating agent execution.
    
- Managing development workspaces.
    
- Orchestrating previews and application processes.
    
- Providing APIs and live event streams.
    
- Coordinating dependencies and scheduled tasks.
    

### 6.3 Agent Runtime Layer

Hosts and integrates AI agent runtimes for svipper.

svipper owns project state and decides when to start a run. A separate, long-lived agent host embeds OpenCode through `@opencode/sdk/effect` and owns sessions, transcripts and tool execution. Fastify uses a narrow local interface to start and interrupt turns, inspect their state and replay output. The agent host stays active while Fastify is replaced.

The agent host preserves the output shown to the user across a backend handoff. It uses OpenCode's saved session data and retains any output that OpenCode cannot replay. A reconnect resumes from the last received position so the user sees complete output without duplicates.

The initial interface covers the operations needed for OpenCode. Future runtime support can expose additional capabilities as needed.

### 6.4 Workspace and Execution Management

Responsible for allocating and managing resources associated with tasks and candidates.

Resources may include:

- Git repositories, branches and worktrees.
    
- Application processes and development servers.
    
- Ports and temporary directories.
    
- Project-specific application state.
    
- Execution logs and generated artifacts.
    

Execution management should eventually support both local and remote workers.

### 6.5 Persistent State

svipper requires persistent storage for project metadata, Work Items, tasks, candidates, sessions, dependencies, decisions and execution records.

Application state must be independent from the source worktrees under development.

The initial implementation uses local SQLite databases for Svipper state and the embedded OpenCode session store.

### 6.6 Platform Lifecycle Management

App-wide hot reload covers the running application's core UI, backend behavior and project-specific features. A compatible update takes effect automatically after the accepted build passes its checks. The open tab picks up the new UI without a refresh and keeps its current view and unsent drafts. Active agent runs continue, and a brief automatic reconnect can recover all output produced during the handoff.

A small external supervisor manages startup, recovery and backend handoffs. svipper builds and checks new versions separately from the active deployment. When a backend handoff is needed, the supervisor switches to the replacement only after it is ready, keeping the working version active if startup fails.

Changes that require restarting a service use a scheduled restart. Examples include incompatible changes to the agent host interface, SDK or shared server dependency upgrades, incompatible database migrations and updates to the supervisor itself. An added dependency follows the needs of the code that loads it. A browser-only addition can ship with a live UI update.

After the replacement build passes its checks, svipper shows **Restart pending** and the reason. It holds new turns and preserves queued work while active turns finish. The supervisor restarts the affected services, and dispatch resumes when they are ready. **Restart now** interrupts any remaining turns and proceeds. An optional deadline can trigger the same behavior. The default is to wait for active turns to finish.

## 7. Project-Specific Capabilities

Project-specific specialization is a central design goal.

These capabilities can be implemented directly in a project's customized svipper source.

A modular internal architecture may help organize these additions, but it is not intended to replace source-level customization.

### 7.1 Web Development

Potential capabilities include:

- Embedded live website previews.
    
- Multiple simultaneous previews.
    
- Visual and DOM-element annotations.
    
- UI inspection and interaction.
    
- Linking feedback to Work Items and agent sessions.
    

### 7.2 Server and Infrastructure Management

Potential capabilities include:

- Docker and container management.
    
- Service monitoring and controls.
    
- Server status dashboards.
    
- Logs and deployment management.
    
- Project-specific operational tools.
    

### 7.3 External Integrations

Potential integration channels include:

- Discord and other messaging platforms.
    
- Webhooks.
    
- Notification services.
    
- External APIs and automation systems.
    

Integrations may submit tasks, expose project information, forward messages and deliver notifications.

### 7.4 Distributed Execution

Future versions should support executing agent sessions and tasks on different machines.

Workers may have different operating systems, tools, resources or capabilities.

The platform should eventually allow selecting execution nodes independently of agent runtimes, where supported.

## 8. Source Forks and Shared Evolution

Each project-specific svipper instance may evolve independently from the reusable base project.

The architecture should not require all instances to use the same platform version or customizations.

Useful improvements from one instance may be incorporated into the common base or other project instances.

The exact mechanism for maintaining this relationship is intentionally undecided.

Possible approaches include Git-based upstream synchronization, selective change transfer and shared internal components.

The primary requirement is that project-specific source ownership and modification remain unrestricted.

## 9. Initial Technical Direction

The first implementation should prioritize building a functional development platform rather than establishing every eventual architectural abstraction.

Initial choices:

|Area|Initial direction|
|---|---|
|Product|Browser-first, self-hosted application|
|Package manager|pnpm|
|Language|TypeScript|
|Web UI|Svelte with Vite|
|HTTP server|Fastify on Node.js|
|Application logic|Effect v4|
|Agent runtime|OpenCode via the Effect SDK in a separate agent host|
|Source management|Git with worktrees for parallel candidates|
|Execution|Local, trusted machine or VM|
|Parallel development|Independent candidates and sessions|
|Persistence|Local persistent application state|
|Self-development|svipper manages its own repository|
|Updating|App-wide hot reload with lossless reconnect and scheduled restarts|
|Other runtimes|Deferred|
|Remote workers|Deferred|
|External integrations|Deferred|

See the [implementation documentation](../docs/README.md) for the current service layout and operating instructions.

## 10. Success Criteria

### 10.1 Minimal Self-Development Checkpoint

The first checkpoint is to use svipper to make, review and test a change to itself, then use the update in the already-open app.

- **Intake.** Save a Work Item as a prompt with one persistent OpenCode chat. Discussion, planning and implementation can happen in that chat, with a single implicit task. Saving the Work Item and starting a run are separate actions, so other requests can wait as drafts.
- **Scheduling.** Allow one active agent run at a time. The user starts runs explicitly and can request cancellation while keeping the chat and partial changes. A run waiting for a reply frees the slot.
- **Source and results.** Attach the Work Item to a dedicated Git worktree. Show agent output, make source changes easy to inspect and let the agent run the project's existing checks. Worktree creation and merging can use the existing Git workflow.
- **Continuity.** Keep the running app and its persistent state outside the worktree. A browser reload can reconnect to an active run. After an app restart, the user can reopen the Work Item and see whether its run finished or was interrupted.

**Live-update test.** Change svipper's own Work Item page and a core API handler. Apply the checked build while an OpenCode run streams in an open Work Item tab and make the stream reconnect during the handoff. The updated page and API behavior are usable in the same tab without a browser refresh or manual restart. The tab keeps its view and draft, the same run continues, and all output arrives without gaps or duplicates.

Use this loop to build a basic queue that starts ready tasks when a slot opens, using the same start action. Prerequisite-aware dispatch and configurable agent capacity can follow as concurrent candidate work becomes useful. Structured planning, task graphs and branching from partial work can also be built through this loop. The Inbox, Ideas, suggestion cards and deferral are part of the [initial feature-complete goal](#11-initial-feature-complete-goal).

### 10.2 Version 1 Foundation

The broader foundation is validated when svipper can do the following.

1. Open and manage its own source repository.
    
2. Turn a request into a Work Item, with guided planning and task splitting when useful.
    
3. Develop candidates in parallel using persistent agent sessions, including branching from partial work with the relevant chat context.
    
4. Show the full graphs of open Work Items, open a selected node in its detail view and present candidates for comparison.
    
5. Allow selecting and integrating a preferred implementation.
    
6. Build and activate an updated version of itself without losing development state.
    

This establishes the foundation for svipper to participate directly in its own continued development.

## 11. Initial Feature-Complete Goal

### 11.1 Inbox, Ideas and Work Items

The **Inbox** is a quick-capture and to-do list for **Thoughts**. The user can check off a Thought or use **Convert to Idea** to start shaping it, preserving the original text. Users can also create Ideas directly.

An **Idea** holds a request while its requirements, decisions and completion goals are being shaped. An agent assesses how developed and complex it is, then starts the next useful step. It can ask a focused question, offer suggestions or draft a plan with Tasks and Candidates where useful.

A developed Idea can become a **Work Item** with its discussion and decisions available. The user authorizes execution explicitly. A Work Item can start with a discovery task when its solution or outcome still needs exploration.

### 11.2 Scheduling and Agent Capacity

The user can **Start**, **Queue** or **Stop** a task. Start gives a ready task priority for the next available slot. Queue lets a task wait for prerequisites or capacity. The scheduler dispatches ready work in queue order and skips blocked tasks so unrelated work can proceed. Stop removes a queued task from dispatch or requests cancellation of an active run, preserving its chat, workspace and partial work for an explicit restart.

**Max running agents** limits active runs across Idea triage, planning and implementation. A chat awaiting user input frees its slot. Task readiness and the reason a task is waiting are visible to the user.

### 11.3 Suggestion Cards

In discussion or planning, the agent can present proposals as suggestion cards. The user can select a suggestion with or without a note, or ask the agent to try again on one card or the whole set with optional feedback. A selected suggestion and its notes become a recorded decision that later planning and tasks can use.

### 11.4 Deferral and the Ideas View

The user can **Defer** an Idea, a discussion or plan, or a Work Item. Deferred work stays in the backlog with its progress preserved until the user resumes it. Unresolved work can still block dependents. Where possible, a dependency identifies the specific decision or outcome it needs, so resolving it makes dependent tasks eligible once their other prerequisites are satisfied.

The **Ideas** tab prioritizes Ideas that block other work and supports manual pinning. Filters surface blocking, stale and deferred Ideas and those awaiting user input. Opening a blocking Idea shows the unresolved decision and the work waiting on it.

---

**Design status:** This document establishes the initial product model and architectural direction. Detailed APIs, schemas, scheduling algorithms, deployment mechanisms and other implementation decisions will be defined as the relevant subsystems are developed.
