---
Status: planned
Timestamp: "2026-11-23T18:18:26+01:00"
Commit: "781f364"
---

# 17 — Feature Plan: Source forks, project interfaces and integrations

## Description

Let each project own and modify its Svipper source. Projects can add tools, interfaces, workflows, integrations and AI capabilities, change agent behavior and execution procedures, or alter the architecture. Modular code can help organize these changes. Instances may evolve on different versions.

Selective sharing with the reusable base or other instances remains an open design choice. Options include Git upstream synchronization, selective transfer and shared internal components.

## Project interfaces

The customizable web interface can include visual editors, architecture diagrams, configuration editors, dashboards and operational controls. Web development can use simultaneous embedded previews, visual and DOM-element annotations, and inspection and interaction linked to Work Items and agent sessions. For infrastructure, support project-specific Docker and container management, service monitoring and controls, server status, logs and deployment dashboards.

## External channels

Discord and other messaging platforms, webhooks, notifications, external APIs and automation systems should use the same project and development model as the web UI. They can submit tasks, expose project information, forward messages and deliver notifications.

See [previews and comparison](11-candidates-and-graph.md) and the [v1 scope boundaries](../milestone-plans/07-v1-foundation.md#scope-boundaries).
