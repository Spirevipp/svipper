---
Status: planned
Timestamp: "2026-11-24T16:25:51+01:00"
Commit: "3964828"
---

# 17 — Feature Plan: Source forks, project interfaces and integrations

## Description

Let each project own and modify its Svipper source. Projects can add tools, interfaces, workflows, integrations and AI capabilities, change agent behavior and execution procedures, or alter the architecture. Modular code can help organize these changes. Instances may evolve on different versions.

## Source layouts

Use a project-owned Svipper fork as the source of the instance. The [canonical Svipper instance](08-platform-and-projects.md#canonical-self-development-layout) develops its own checkout. Onboarding for another project establishes the Svipper source checkout and the repository or repositories the fork will develop. The fork owns how it selects Work Item targets.

- **Separate checkout.** Keep the fork and project in independent Git checkouts. The fork can point at an existing local checkout, a sibling checkout or several repositories in a project-defined layout.
- **In-tree checkout.** Place Svipper under `project-repo/svipper/`. Validate a Git submodule pointing at the project-owned fork as the recommended in-tree layout. The project repo pins a fork commit, and the fork has its own history and upstream remote. A project that needs an ordinary checkout to contain both codebases can use a Git subtree. With a subtree, the fork must adapt checked builds to run under `svipper/` in the project worktree and use subtree import and split operations for upstream exchange.

Resolve the Svipper source and the Work Item target as separate paths. For a submodule, project Work Items use the parent repo and Svipper update Work Items use the fork repo. Keep instance state and build artifacts outside the source worktrees.

### In-tree verification

Before recommending the submodule layout in Getting Started, verify that a fresh project checkout can initialize the pinned fork and launch Svipper. Create project and Svipper update Work Items from their respective repositories, verify each agent working directory, and exercise the checked self-update flow. Confirm that project candidate worktrees run the project's checks, including submodule initialization where the project requires it. Git documents incomplete submodule support with linked worktrees. [Git worktree documentation](https://git-scm.com/docs/git-worktree#_bugs)

## Improve the project's Svipper fork

**Improve** is the primary entry point for developing a project's Svipper fork from that project's instance. It uses the [generic New composer](09-work-items-and-agents.md#generic-entry-point) with the fork selected as the target. A request can begin as a Discussion and use the same Plan, graph and review workflow as project work. Implementation uses [Queued on main](13-intake-and-scheduling.md#implementation-modes) by default, against the fork's checkout. Show the target repository and execution mode before authorization so users can verify where a change will land.

Begin implementing Improve only after Svipper is ready for development of other projects. The [project onboarding verification](21-agent-led-project-onboarding.md#acceptance) provides an initial external-project scenario. The full readiness criteria remain open.

## Upstream changes and contributions

For a fork with its own repository, use `origin` for the project fork and `upstream` for canonical Svipper. Agents should use normal Git history, diffs and reviewable branches for user-initiated sync and contribution work. Automated upstream synchronization remains outside the [v1 foundation scope](../milestone-plans/completed/07-v1-foundation.md#scope-boundaries).

- **Import upstream changes.** Fetch the chosen upstream revision, merge or rebase on an integration branch as appropriate, resolve conflicts and run the fork's checks. Report the resulting diff and checks. For a submodule, update the parent repo's pin to the tested fork commit once that commit is fetchable from the configured remote, then run the project checks against the new pin.
- **Prepare upstream contributions.** Start a branch from the upstream base and carry over selected reusable changes using commits or patches. Review the diff for project-specific code or data and run the upstream checks before publishing an authorized contribution.

See [agent-led project onboarding](21-agent-led-project-onboarding.md) for initial setup.

## Project interfaces

The customizable web interface can include visual editors, architecture diagrams, configuration editors, dashboards and operational controls. Web development can use simultaneous embedded previews, visual and DOM-element annotations, and inspection and interaction linked to Work Items and agent sessions. For infrastructure, support project-specific Docker and container management, service monitoring and controls, server status, logs and deployment dashboards.

## External channels

Discord and other messaging platforms, webhooks, notifications, external APIs and automation systems should use the same project and development model as the web UI. They can submit tasks, expose project information, forward messages and deliver notifications.

See [previews and comparison](11-candidates-and-graph.md) and the [v1 scope boundaries](../milestone-plans/completed/07-v1-foundation.md#scope-boundaries).
