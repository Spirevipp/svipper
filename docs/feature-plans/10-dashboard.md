---
Status: in-progress
Timestamp: "2026-11-24T21:39:58+01:00"
Commit: "33d97e5"
---

# 10 — Feature Plan: Dashboard agent activity

## Description

Group agent activity under **Needs Input**, **Running Agents** and **Recent Agents**. Needs Input takes priority when an agent has a pending form, approval or decision. Open the relevant chat or work from each entry. Give each agent type a distinct color and text label, consistent across the three groups. The initial types are Work task in blue and Discussion in lavender. Add Idea agents in mint when intake is implemented, and assign distinct accents to other types as they are introduced.

The Dashboard shows each unfinished turn with an outstanding input request. The owning Work Item chat handles OpenCode form answers, dismissals and permission decisions. A confirmed wait releases the execution slot so a waiting and a running Work Item can appear at the same time.

Extend the Dashboard as intake and scheduling become available. Show requests that outlive a turn, support suggestion cards and multiple executing agents, and keep the recent history ordered and bounded.

The Svipper logo, name and Home icon form a single Dashboard control. The [generic New composer](09-work-items-and-agents.md#generic-entry-point) will replace New Work Item as the entry point. Users return through Work Items. Graph provides the overview and node detail views. Settings groups configuration, including Providers. Inbox and Ideas belong to the feature-complete intake goal.

See the [implemented Dashboard split](../work-plans/completed/20-dashboard-sections.md), [Graph views](11-candidates-and-graph.md) and [intake](13-intake-and-scheduling.md).

See the [subscription and API usage tracker](23-subscription-and-api-usage-tracker.md) for the proposed indicator beside Home.
