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

### 2.3 Alternatives as First-Class Development Objects

svipper must inherently support developing multiple competing solutions to the same problem.

Alternatives may involve different implementations, architectures, designs, workflows or technologies.

Each alternative can be developed independently, potentially using different AI agents, tools and execution environments.

The platform must support comparing their results, continuing work on individual alternatives, and selecting or combining implementations.

Alternatives are not simply separate chat conversations. They are persistent development objects with associated source code, execution state, history and results.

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

Development should not be organized exclusively around chat history.

svipper should maintain structured information about features, alternatives, dependencies, implementation progress, execution environments and decisions.

Agent conversations are associated with these objects rather than serving as their sole source of state.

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

Both tracks use the same underlying feature and execution model.

Tasks across the two tracks may depend on each other.

For example, a task to integrate a new project feature into the svipper UI may depend on the project feature first being completed.

### 3.3 Features

A feature represents a desired change or capability.

It maintains requirements, progress, associated work and relationships to other features.

Features may have multiple competing alternatives.

A feature's completion is a separate concept from completion of an individual agent conversation or alternative implementation.

### 3.4 Alternatives

An alternative represents one candidate solution to a feature.

Each alternative may have:

- An independent Git branch and worktree.
    
- One or more associated agent sessions.
    
- Its own implementation history and iterations.
    
- Independent processes and execution resources.
    
- Tests, previews and generated artifacts.
    
- Status and evaluation results.
    

Alternatives should normally originate from the same feature baseline to support meaningful comparison.

A chosen alternative may be promoted into the main project. Other alternatives can be retained for future reference or development.

### 3.5 Iterations

Iterations represent successive refinements of an alternative.

Unlike alternatives, iterations do not necessarily compete with one another; they represent the evolution of a particular implementation.

This distinction allows svipper to represent both exploration and refinement without conflating them.

### 3.6 Agent Sessions and Runs

An agent session represents a persistent conversation or working context associated with an AI runtime.

A run represents a specific execution within that session.

A feature or alternative may have multiple sessions for implementation, review, testing, discussion or specialized tasks.

Session history and execution status should remain accessible across application restarts where supported by the runtime.

### 3.7 Workspaces and Previews

A workspace represents the source directory and execution resources used by a particular implementation.

Previews provide ways to inspect the results of development.

Examples include running web applications, generated files, test results, logs and interactive tools.

Different types of projects may expose different preview capabilities.

### 3.8 Decisions

svipper records decisions about competing alternatives.

A decision can identify the chosen implementation, rejected alternatives, relevant comparisons and reasoning.

Selection and integration are distinct operations: choosing an alternative does not necessarily mean it has already been merged or deployed.

## 4. Parallel Development and Comparison

Parallel solution development is a core capability of svipper.

When exploring a feature, the user may create multiple alternatives and develop them concurrently.

Each alternative should operate independently wherever needed.

Git worktrees provide the initial basis for independent source environments.

The platform should coordinate:

1. Creating alternatives from a shared baseline.
    
2. Assigning independent workspaces and agent sessions.
    
3. Running development work concurrently.
    
4. Collecting implementation results.
    
5. Presenting alternatives for inspection and comparison.
    
6. Supporting additional refinement.
    
7. Selecting and integrating the preferred solution.
    

### 4.1 Comparison Interfaces

The comparison interface should adapt to the type of work being performed.

For web applications, it may present multiple live running versions side by side.

For backend development, it may present code changes, architecture descriptions, test outcomes, benchmarks and runtime behavior.

The user should be able to inspect each alternative and continue working on it without abandoning the comparison.

### 4.2 Promotion

The selected alternative may be integrated into the project's primary development branch.

The integration process should preserve relevant history and handle conflicts or incompatibilities where necessary.

The system should not assume that multiple alternatives can always be merged together.

## 5. Dependencies and Execution Scheduling

Features may declare dependencies on other features or development outcomes.

For example:

- Feature B requires Feature A to be complete.
    
- A platform integration requires a corresponding project capability.
    
- A deployment task requires a successful implementation and validation.
    

svipper should support holding dependent work until its prerequisites are satisfied.

Once dependencies are satisfied, eligible work may be scheduled automatically according to the configured workflow.

The dependency model belongs to svipper rather than any individual agent runtime.

Initial scheduling can be simple, with more advanced orchestration introduced later.

Feature dependencies, readiness, completion and execution state should remain explicit and inspectable.

## 6. High-Level Architecture

svipper consists conceptually of several cooperating subsystems.

### 6.1 Web Interface

The main interface for interacting with projects, features, agents, alternatives and management tools.

Responsibilities include:

- Chat and agent interaction.
    
- Project navigation.
    
- Feature and task management.
    
- Alternative comparison and selection.
    
- Previews and inspection tools.
    
- Project-specific UI extensions.
    
- Monitoring execution and system state.
    

### 6.2 Application Backend

The main platform service.

Responsibilities include:

- Managing projects and development objects.
    
- Maintaining persistent application state.
    
- Coordinating agent execution.
    
- Managing development workspaces.
    
- Orchestrating previews and application processes.
    
- Providing APIs and live event streams.
    
- Coordinating dependencies and scheduled tasks.
    

### 6.3 Agent Runtime Layer

Integrates external AI agent runtimes with svipper.

The platform owns project-level state and orchestration, while an agent runtime is responsible for its supported agent operations.

The initial runtime is OpenCode.

A narrow internal integration boundary should be maintained, without prematurely implementing a comprehensive multi-runtime abstraction.

Future runtime support should account for different capabilities rather than enforcing an unnecessarily restrictive common feature set.

### 6.4 Workspace and Execution Management

Responsible for allocating and managing resources associated with development alternatives.

Resources may include:

- Git repositories, branches and worktrees.
    
- Application processes and development servers.
    
- Ports and temporary directories.
    
- Project-specific application state.
    
- Execution logs and generated artifacts.
    

Execution management should eventually support both local and remote workers.

### 6.5 Persistent State

svipper requires persistent storage for project metadata, features, alternatives, sessions, dependencies, decisions and execution records.

Application state must be independent from the source worktrees under development.

The specific storage technology is not yet defined.

### 6.6 Platform Lifecycle Management

Because svipper develops itself, it requires a reliable mechanism for replacing its running application.

A small external supervisor or launcher should be responsible for starting, restarting and recovering the platform.

New platform versions can be built and tested independently before being activated.

The running application should not rely on modifying its own deployed files in place.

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
    
- Linking feedback to features and agent sessions.
    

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
|Agent runtime|OpenCode|
|Source management|Git with worktrees for alternatives|
|Execution|Local, trusted machine or VM|
|Parallel development|Independent alternatives and sessions|
|Persistence|Local persistent application state|
|Self-development|svipper manages its own repository|
|Updating|External process supervision with recoverable deployment|
|Other runtimes|Deferred|
|Remote workers|Deferred|
|External integrations|Deferred|

The application language, framework, storage engine and detailed service architecture remain open decisions.

## 10. Success Criteria

The initial architectural direction is validated when svipper can:

1. Open and manage its own source repository.
    
2. Develop features through persistent AI agent sessions.
    
3. Create and execute multiple alternatives to one feature in parallel.
    
4. Present implementations for comparison.
    
5. Allow selecting and integrating a preferred implementation.
    
6. Build and activate an updated version of itself without losing development state.
    

This establishes the foundation for svipper to participate directly in its own continued development.

---

**Design status:** This document establishes the initial product model and architectural direction. Detailed APIs, schemas, scheduling algorithms, deployment mechanisms and other implementation decisions will be defined as the relevant subsystems are developed.
