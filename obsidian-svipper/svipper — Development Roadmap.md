# svipper — Development Roadmap

**Status:** Initial roadmap / Draft  
**Planning approach:** Capability-based milestones, without fixed dates

See the [feature plans](../plans/README.md) for the work breakdown and [implementation documentation](../docs/README.md) for the current checkout.

## 1. Development Strategy

svipper will be developed incrementally, with the initial priority being the creation of a platform capable of managing its own development.

The first checkpoint is to use svipper to make, test and apply a live update to itself. The broader v1 target is a self-hosted version that can develop competing candidates, compare their results and incorporate the selected implementation into itself.

Once the first checkpoint works, further development should increasingly happen through svipper itself.

The roadmap describes intended capabilities rather than a fixed implementation sequence for all future features. Priorities may evolve as svipper becomes capable of contributing to its own development.

## 2. Version 1 — Self-Developing Foundation

**Primary objective:** Establish the core development loop using OpenCode as the initial AI runtime.

### Milestone 1 — Basic Self-Hosted Platform

Build the initial application in TypeScript and manage packages with pnpm. Build the browser UI with Svelte and Vite, and serve it with Fastify on Node.js.

Use Effect v4 for application logic across the backend, supervisor, agent host and browser API code. The separate agent host embeds OpenCode through `@opencode/sdk/effect`.

Initial capabilities:

- Browser-based interface.
    
- Application backend and persistent state.
    
- Embedded OpenCode sessions that stay active through web backend updates.

- Provider setup in the web UI for API keys and supported subscription sign-ins, using the OpenCode SDK's connection flow.
    
- Chat sessions and streamed agent output.
    
- Basic project navigation and a Dashboard for active agents and tasks.
    
- Ability to manage svipper's own source repository.
    

**Completion target:** A user can open svipper, interact with an OpenCode agent and perform development work on the svipper project through its interface.

#### Minimal Self-Development Checkpoint

- Save a draft Work Item with one persistent OpenCode chat and attach it to a dedicated Git worktree. Start and stop one active run at a time and preserve its chat and partial work.
- Use svipper to implement and check an update to its own Work Item page and a core API handler. Apply the build while an OpenCode run is streaming and make the browser stream reconnect during the handoff.
- Verify that the updated page and API behavior are usable in the same tab without a refresh or manual restart. The tab keeps its view and draft, the same run continues, and all output arrives without gaps or duplicates.

The browser self-development workflow adds provider setup, managed Git worktree creation, planning and implementation turns, and explicit review and application of a checked build.

A basic queue for ready tasks is a first candidate to build through this loop. The same workflow can grow into dependency-aware scheduling, configurable agent capacity, structured planning, branching and Graph views. The [initial feature-complete goal](#4-initial-feature-complete-goal) describes the fuller intake and backlog workflow.

### Milestone 2 — Work Items, Task Splitting and Parallel Candidates

Turn a request into a Work Item and support independent approaches to its tasks.

- Submit a request through **New Work Item** and revisit it through **Work Items**.
- Offer optional discussion, planning and guided task splitting. Let the user review the draft graph before implementation and take a direct route for simple requests.
- Record task dependencies so shared work can be done once before candidates branch.
- Associate chats with tasks and candidates and preserve their history.
- Develop candidates concurrently in independent Git worktrees. Support starting from a common baseline or forking partial work at a specific revision with a chat handoff.

**Completion target:** A user can turn a request into a Work Item and review its proposed tasks and dependencies. They can branch from an in-progress implementation and continue both candidates independently, with the new chat receiving the context needed to proceed.

### Milestone 3 — Graph, Previews and Comparison

Make work visible across open Work Items and provide tools to inspect and compare candidates.

- Show all open Work Items in a top-down Graph overview, with the full task and candidate graph of each.
- Open the corresponding Work Item in a dedicated graph detail view when the user clicks a node. Preselect that node and show its status, chat, outputs and available actions in an information block.
- Inspect changes and results, launch live previews and compare candidates in the browser.
- Continue refining candidates independently.

**Completion target:** The user can see how open work fits together, drill into a specific node, and inspect competing implementations to decide which to use.

### Milestone 4 — Selection, Integration and Self-Update

Complete the initial self-development workflow.

Initial capabilities:

- Record the selected candidate and the decision behind it.
    
- Integrate the selected implementation into the project.
    
- Validate and build the integrated version.
    
- Activate compatible updates across the running UI and backend, including core changes and project-specific features.
- Schedule restarts for changes such as SDK upgrades, incompatible agent host interface changes or incompatible migrations. Show the pending restart, let active turns finish, and hold new turns until the replacement is ready. Support **Restart now** and an optional deadline to interrupt remaining turns.
    
- Preserve application state through updates.
    
- Recover from unsuccessful updates.
    

**Completion target:** svipper can use its own development workflow to implement, compare, select and deploy an improvement to itself.

Verify scheduled restart separately by requesting one during an active turn. The turn finishes before the affected services restart, and dispatch resumes after recovery.

### Milestone 5 — Dependencies and Task Queues

Introduce basic coordination of related development work.

Initial capabilities:

- Use task and Work Item dependencies to determine readiness.
    
- Track readiness and completion.
    
- Queue work until its prerequisites are satisfied.
    
- Dispatch eligible agent tasks.
    
- Display execution and dependency states.
    

**Completion target:** A development task can be defined in advance and automatically become eligible for execution after its prerequisites are completed.

## 3. Version 1 Acceptance Scenario

The primary demonstration of v1 should be a self-development Work Item.

1. The user requests an improvement to the svipper interface and reviews a proposed plan with shared and candidate-specific work.
2. The shared work is completed once. The user forks an in-progress implementation, then continues both candidates in independent worktrees and OpenCode chats.
3. With more than one Work Item open, the user sees each full graph in the overview and opens a candidate's detail view directly from its node.
4. The user previews both versions, compares the results and records a selection. The open Work Item's graph still shows the completed shared task and the candidate that was passed over.
5. The selected implementation is integrated and validated, then activated. Existing Work Items, decisions and chats remain available after the update.

A secondary demonstration should verify that a dependent task remains queued until its prerequisite is satisfied.

Together, these demonstrate the essential v1 capabilities.

## 4. Initial Feature-Complete Goal

Build on the self-development foundation with a workflow for capturing, shaping, prioritizing and executing work. Delivery order remains open.

- **Intake.** Capture Thoughts in the Inbox, check them off as to-dos or convert them to Ideas. Agent triage moves an Idea toward clarification, suggestions or a draft plan. A shaped Idea can become a Work Item, with execution starting when the user authorizes it.
- **Scheduling.** Start, queue and stop tasks. Dispatch ready work within the configured maximum number of running agents, taking prerequisites and available capacity into account. Free slots while chats wait for user input.
- **Suggestion cards.** Select proposals with optional notes or request revisions to one card or the whole set. Carry the resulting decisions into planning and execution.
- **Deferral.** Move unfinished Ideas, discussions, plans or Work Items to the backlog while preserving context and dependencies. Use the Ideas tab to find and prioritize blocking, stale and deferred Ideas and those awaiting input.

## 5. Longer-Term Development Directions

The following are intended capability areas rather than committed release assignments.

### Advanced Development Orchestration

Expand dependency handling, scheduling, background execution, agent coordination, review workflows and automation.

### Multiple Agent Runtimes

Introduce additional runtimes, initially considering Pi and OpenAI Codex.

Provide runtime selection and capability-aware task dispatch while retaining access to runtime-specific features.

### Remote Execution

Support worker nodes on different machines and operating systems.

Allow agent sessions and development tasks to be assigned to appropriate execution environments.

### Project-Specific Interface Capabilities

Expand the platform's ability to provide rich, specialized project management interfaces.

Potential areas include visual website inspection and annotation, deployment dashboards, Docker management and server administration.

### External Interfaces and Integrations

Introduce Discord and other messaging interfaces, webhooks, notifications and external service integrations.

These should be able to interact with the same underlying project and development model as the web interface.

### Platform Fork Management

Develop procedures for creating project-specific svipper source forks and selectively sharing improvements between instances.

Each instance must remain independently customizable.

### Advanced Candidate Evaluation

Expand candidate comparison to include automated testing, benchmarks, agent-generated evaluations, visual comparison and synthesis of multiple implementations.

## 6. Scope Boundaries for V1

The initial version should avoid unnecessary infrastructure and abstractions.

In particular, v1 does not require:

- Multiple agent runtimes.
    
- Distributed execution.
    
- External messaging integrations.
    
- A general-purpose plugin marketplace or framework.
    
- Sophisticated security sandboxing.
    
- Multi-user collaboration.
    
- Automated upstream synchronization between svipper forks.
    
- A comprehensive autonomous project-management system.
    

The architecture should leave room for these capabilities without implementing them prematurely.

The priority is a complete, usable core workflow rather than broad but incomplete functionality.

## 7. Guiding Development Principle

**Build the minimum platform necessary to use svipper to develop svipper.**

Once achieved, future features should be developed through the platform whenever practical, progressively replacing manual external development workflows.

The platform is not expected to reach a final, fixed feature set. Continuous development and project-specific evolution are fundamental to its purpose.
