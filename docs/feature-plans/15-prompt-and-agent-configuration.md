---
Status: planned
Timestamp: "2026-11-23T23:59:00+01:00"
Commit: "38b301a"
---

# 15 — Feature Plan: Prompt resources and agent configuration

## Description

Make the prompts and capabilities used by each workflow inspectable and editable.

## Managed prompts

Keep system prompts, feature-specific prompt templates and reusable prompt fragments in editable plain-text files. The proposed structure uses `resources/` for application resources and `resources/prompts/` for prompts. Make it clear which templates and fragments each feature uses so users can edit them directly.

Add a web editor later under Settings or Configuration so users can view and edit these files from Svipper.

## Tools and integrations

Provide a way to add, configure and manage tools, skills, MCP servers and ACP integrations. Share definitions and settings across agent runtimes where they are portable, such as supported skills and MCP configurations. Represent runtime-specific capabilities and settings explicitly, and show which are available to the selected agent runtime.
