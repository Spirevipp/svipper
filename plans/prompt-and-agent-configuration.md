# Prompt and agent configuration

## Managed prompts

Keep system prompts, feature-specific prompt templates and reusable prompt fragments in editable plain-text files. The proposed structure uses `resources/` for application resources and `resources/prompts/` for prompts. Make it clear which templates and fragments each feature uses so users can edit them directly.

Add a web editor later under Settings or Configuration so users can view and edit these files from Svipper.

## Tools and integrations

Provide a way to add, configure and manage tools, skills, MCP servers and ACP integrations. Share definitions and settings across agent runtimes where they are portable, such as supported skills and MCP configurations. Represent runtime-specific capabilities and settings explicitly, and show which are available to the selected agent runtime.
