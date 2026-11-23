# Architecture and checks

## Processes and state

The supervisor owns the stable loopback URL and active release. It copies checked build artifacts into the state directory, serves the browser entry point and release assets, and proxies API requests to Fastify. A replacement backend reports readiness before traffic switches.

Fastify owns Work Item metadata and the browser API. A separate agent host embeds OpenCode through `@opencode/sdk/effect`. It tracks the single active turn and records assistant text, tool output and run status. Compatible releases replace Fastify and the Svelte bundle while the agent host stays active.

`svipper.sqlite` stores Work Items. `agent.sqlite` stores session associations, run status and sequenced user-visible output. `opencode.sqlite` is the embedded SDK's session database. All three live outside source worktrees. The supervisor's initial dependency installation is used by compatible releases. Release builds use the same lockfile as the running instance.

## Reconnection

Fastify delivers ordered output batches over server-sent events. The browser retains its current Work Item, unsent text and output position in the page across a UI replacement. On reconnect, Fastify reads the next batch from the agent host's SQLite journal. The browser appends only entries beyond the last position it rendered.

## Verification

- `pnpm build` type-checks server and Svelte code and produces the release artifacts.
- `pnpm test` checks a live Fastify handoff with deterministic agent output. It verifies same-run replay and keeps the working release active when a replacement fails.
- `pnpm smoke:agent <worktree> <provider/model>` runs a real streaming turn through the SDK. This needs working provider credentials.

On macOS ARM64, a real embedded OpenAI turn edited Svipper’s Work Item UI and health endpoint in an isolated Git checkout. A second turn stayed active while that build was applied. The same Chrome tab retained its Work Item and draft, loaded both changes and showed all 140 expected output markers in order and exactly once. A separate real turn stopped through the Svipper API and retained its stopped status.

The embedded SDK advertised API-key and **Sign in with ChatGPT** methods for OpenAI after initializing the worktree context. The connection screen and OAuth completion still need implementation and verification.

The lockfile uses pinned transitive fixes for known Zod, glob and minimatch advisories in the SDK dependency tree. Package installs use lifecycle scripts disabled.
