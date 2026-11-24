---
Status: planned
Timestamp: "2026-11-24T18:35:21.752Z"
Commit: "e27fcf6"
---

# 23 — Feature Plan: Subscription and API usage tracker

## Description

Add a subscription and API usage indicator immediately beside **Home** in Svipper's top navigation. Show the provider connection in use and its usage reading in the compact indicator. Hover to see usage for every active or registered subscription and API connection. Make the same list available by keyboard and tap.

## Usage display

- Identify each subscription or API connection by provider and account or plan label so several connections from the same provider can be distinguished.
- Show the subscription's reported usage as a percentage of its limit. Label whether the percentage represents usage or remaining capacity. For an API connection with a provider-reported token balance or token quota, show tokens remaining. Identify the applicable period and reset time when available.
- Mark unavailable usage explicitly. If a refresh fails and a previous reading exists, show its age and mark it stale. Keep active and registered connections visible even when their usage cannot be read.

## Usage sources

Start with the provider connections exposed through the existing [OpenCode provider setup](../work-plans/completed/19-provider-connections.md). Check which providers expose authenticated subscription limits or API token balances through supported interfaces. Distinguish a plan or token balance from temporary rate limits and Svipper's own token counts. Only derive remaining tokens when the provider reports a matching usage and limit for the same period and scope.

Associate the compact indicator with the connection that actually serves the foreground Svipper work. A saved default or an automatic model suggestion may differ from the connection that runs a turn.

Decide which connection takes the compact position when no turn is running or several connections are in use. Also decide how to register a subscription or API connection that the current provider setup cannot represent. Verify source coverage and account scope before choosing the first supported providers.

## Acceptance

- With multiple registered connections, the connection serving the foreground work is prominent beside **Home**. Hover, keyboard and tap reveal all active or registered connections. Changing the foreground connection updates the compact display.
- A supported subscription shows a labeled limit percentage and a supported API connection shows remaining tokens. Missing and stale readings are distinguishable from zero usage or an exhausted quota.

## Depends on

- [Dashboard agent activity](10-dashboard.md) for the top navigation.
- [OpenCode provider connections](../work-plans/completed/19-provider-connections.md) for provider discovery and connection status.
