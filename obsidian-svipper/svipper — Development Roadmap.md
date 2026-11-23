# svipper — Development Roadmap

**Status:** Initial roadmap / Draft  
**Planning approach:** Capability-based milestones, without fixed dates

## 1. Development Strategy

svipper will be developed incrementally, with the initial priority being the creation of a platform capable of managing its own development.

The first major target is a functional, self-hosted version that can develop competing implementations of a feature, compare their results and incorporate a selected implementation into itself.

Once this workflow is operational, further development should increasingly happen through svipper itself.

The roadmap describes intended capabilities rather than a fixed implementation sequence for all future features. Priorities may evolve as svipper becomes capable of contributing to its own development.

## 2. Version 1 — Self-Developing Foundation

**Primary objective:** Establish the core development loop using OpenCode as the initial AI runtime.

### Milestone 1 — Basic Self-Hosted Platform

Create the initial application and connect it to OpenCode.

Initial capabilities:

- Browser-based interface.
    
- Application backend and persistent state.
    
- OpenCode integration.
    
- Chat sessions and streamed agent output.
    
- Basic project navigation.
    
- Ability to manage svipper's own source repository.
    

**Completion target:** A user can open svipper, interact with an OpenCode agent and perform development work on the svipper project through its interface.

### Milestone 2 — Features and Parallel Alternatives

Introduce structured feature management and independent implementations.

Initial capabilities:

- Create and manage features.
    
- Create multiple alternatives for a feature.
    
- Allocate independent Git worktrees.
    
- Associate agent sessions with alternatives.
    
- Execute alternative implementations concurrently.
    
- Preserve alternative state and development history.
    

**Completion target:** A feature can be implemented in two or more independent alternatives without the implementations interfering with one another.

### Milestone 3 — Previews and Comparison

Introduce tools for examining and comparing alternative implementations.

Initial capabilities:

- Inspect source changes and implementation results.
    
- Launch and monitor alternative application instances.
    
- Display running web application previews.
    
- Compare alternatives in the browser interface.
    
- Continue refining alternatives independently.
    

**Completion target:** The user can inspect and interact with multiple implementations of the same feature and decide which to use.

### Milestone 4 — Selection, Integration and Self-Update

Complete the initial self-development workflow.

Initial capabilities:

- Select a preferred alternative.
    
- Integrate the selected implementation into the project.
    
- Validate and build the integrated version.
    
- Activate a new svipper version.
    
- Preserve application state through updates.
    
- Recover from unsuccessful updates.
    

**Completion target:** svipper can use its own development workflow to implement, compare, select and deploy an improvement to itself.

### Milestone 5 — Dependencies and Task Queues

Introduce basic coordination of related development work.

Initial capabilities:

- Define dependencies between features.
    
- Track readiness and completion.
    
- Queue work pending prerequisite features.
    
- Dispatch eligible agent tasks.
    
- Display execution and dependency states.
    

**Completion target:** A development task can be defined in advance and automatically become eligible for execution after its prerequisites are completed.

## 3. Version 1 Acceptance Scenario

The primary demonstration of v1 should be a self-development task.

1. The user creates a feature requesting an improvement to the svipper interface.
    
2. Two alternatives are created, each using an independent worktree and OpenCode session.
    
3. Both alternatives are implemented in parallel.
    
4. Both versions of the interface are launched.
    
5. The user compares the results and selects one.
    
6. The selected implementation is integrated and validated.
    
7. The running svipper instance is updated to the selected implementation.
    
8. Existing project and session state remains available.
    

A secondary demonstration should verify that a dependent task remains queued until its prerequisite feature is marked complete.

Together, these demonstrate the essential v1 capabilities.

## 4. Longer-Term Development Directions

The following are intended capability areas rather than committed release assignments.

### Advanced Development Orchestration

Expand feature dependencies, scheduling, background execution, agent coordination, review workflows and automation.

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

### Advanced Alternative Evaluation

Expand alternative comparison to include automated testing, benchmarks, agent-generated evaluations, visual comparison and synthesis of multiple implementations.

## 5. Scope Boundaries for V1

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

## 6. Guiding Development Principle

**Build the minimum platform necessary to use svipper to develop svipper.**

Once achieved, future features should be developed through the platform whenever practical, progressively replacing manual external development workflows.

The platform is not expected to reach a final, fixed feature set. Continuous development and project-specific evolution are fundamental to its purpose.
