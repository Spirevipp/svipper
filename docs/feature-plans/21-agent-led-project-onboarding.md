---
Status: planned
Timestamp: "2026-11-24T16:25:51+01:00"
Commit: "3964828"
---

# 21 — Feature Plan: Agent-led project onboarding

## Description

Set up a project-specific Svipper fork with the help of an agent that is already available to the user. Support an existing project supplied as a local path or Git URL and a new project created from scratch. Finish with a working instance that can create a Work Item against the intended project.

## Getting Started

Link a plain Markdown setup prompt from the Getting Started guide. The user can point Codex or another agent at the Svipper repository and ask it to follow the prompt before Svipper is installed. A future skill, launcher or onboarding screen can reuse those instructions.

> Set up my website project with Svipper. Follow the onboarding instructions in the Svipper Getting Started guide. Use an in-tree instance at `svipper/`. The project is at `<local path or Git URL>`.

## Onboarding workflow

1. **Establish the project.** For an existing repository, use the supplied checkout or clone the Git URL. Read its documentation and agent instructions. Identify its structure, normal build and checks, and the working directories and Git targets Svipper should use. For a new project, establish the destination and initial structure. Ask for consequential choices that remain unclear, such as in-tree versus separate placement, the scope of an initial new project, or where a fork should be hosted. Reuse decisions already given in the user's request.
2. **Set up the project-owned fork.** Start from an identified revision of canonical Svipper. Place it according to the chosen [source layout](17-project-specialization.md#source-layouts), establish Git remotes when available, and configure how the fork resolves its own source and the project's Work Item targets. Put instance state outside source worktrees. Record how to launch the instance and which project checks it uses.
3. **Verify and hand over.** Start the instance and create a representative Work Item on the intended project branch. Verify that the agent uses the workspace for the selected [execution mode](13-intake-and-scheduling.md#implementation-modes) and can run the project's configured checks. Record the launch command, repository paths, base revision, Git changes and verification result. Once Svipper is ready for development of other projects, [Improve](17-project-specialization.md#improve-the-projects-svipper-fork) will provide the entry point for further changes to the fork.

## Acceptance

- An agent can follow the published setup prompt from an existing local checkout or Git URL. It applies the requested placement, respects the project's instructions, and reproduces the launch from the resulting setup.
- An agent can start a new project using the same prompt, obtain the missing layout and scope decisions, and create a first Work Item in the new project repository.
- The first Work Item targets the selected project and revision. When the setup uses the in-tree layout, the fork can independently create a Svipper update Work Item. Qualify this layout against the [in-tree verification criteria](17-project-specialization.md#in-tree-verification) before presenting it as the recommended embedded option.

## Depends on

- [Canonical self-development layout](08-platform-and-projects.md#canonical-self-development-layout)
- [Project source layouts and upstream exchange](17-project-specialization.md)
