---
Status: planned
Timestamp: "2026-11-23T18:18:26+01:00"
Commit: "781f364"
---

# 16 — Feature Plan: Runtime selection and remote workers

## Description

The foundation uses OpenCode exclusively. Extend the agent layer to support interchangeable or complementary runtimes, initially considering Pi and OpenAI Codex. Select a runtime per task or conversation, allow several in one project and dispatch according to capabilities. Preserve runtime-specific features alongside Svipper's features. Adding a runtime should not require redesigning the project model.

Execution nodes are a separate choice. Support remote workers on different machines and operating systems, each with its own tools, resources and capabilities. Where supported, choose the worker independently of the agent runtime and assign the task or session to the appropriate environment.

See [platform ownership](08-platform-and-projects.md) and [agent configuration](15-prompt-and-agent-configuration.md).
