---
Status: planned
Timestamp: "2026-11-23T23:59:00+01:00"
Commit: "38b301a"
---

# 14 — Feature Plan: Composer input, drafts and chat rendering

## Description

Use the same input and transcript capabilities across Svipper’s text-entry and chat screens.

## Attachments and clipboard input

Support uploading and pasting files, folders and images wherever users compose content. This includes chats, Work Item prompts, Thoughts, Ideas and feedback. Preserve attachments with the input, including the relative paths within attached folders. Pass each attachment in a form the selected chat or coding model can use, and show any unsupported attachments before the user starts a turn.

## Server-backed drafts

Let users save any in-progress input as a draft on the backend, including its attachments and context. Make drafts discoverable and editable from a new session, window, client or device connected to the same Svipper instance. Saving a draft and starting a turn are separate actions.

See [request classification](22-request-classification.md#classifying-a-new-prompt) for the proposed assessment of a draft's content.

## Chat rendering

Render full Markdown on every chat screen, including syntax highlighting for fenced code blocks and diagrams rendered from Mermaid blocks. Use the same rendering across live turns and reopened transcripts.
