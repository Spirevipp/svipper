---
Status: in-progress
Timestamp: "2026-11-24T00:40:06+01:00"
Commit: "ea991fb"
---

# 12 — Feature Plan: App-wide updates and recovery

## Description

Apply compatible changes to the core UI, backend and project-specific capabilities after an accepted build passes checks. Build outside the active deployment. The stable browser entry point loads the new UI in the open tab, retaining its view and unsent drafts. The supervisor checks replacement backend readiness before switching traffic and keeps the working version active on startup failure.

The long-lived agent host keeps runs executing, uses OpenCode's saved session history and retains output the runtime cannot replay. Fastify's narrow local interface starts and interrupts turns, inspects run state and replays output. A brief reconnect resumes at the last received position without gaps or duplicates.

## Scheduled restart

Show **Restart pending** and the reason after checking the replacement build. Hold new turns, preserve queued work and let active turns finish by default. Restart affected services and resume dispatch when ready. **Restart now** or an optional deadline can interrupt remaining turns. Examples include SDK or shared server dependency upgrades, incompatible agent-host contracts or database migrations, and supervisor updates. Handle added dependencies according to the component that loads them. A browser-only library can ship with a live UI update.

Verify restart scheduling during an active turn, including dispatch recovery. The [checkpoint](../work-plans/completed/18-self-development-checkpoint.md) defines the compatible live-update test. [Current operating instructions](../running.md) describe today's activation path.
