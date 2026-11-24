# Architecture and checks

## Processes and state

The supervisor owns the stable loopback URL and active release. It stages checked artifacts, serves the browser entry point and release assets, and proxies API requests to Fastify. A replacement backend reports readiness before traffic switches. The launcher selects the last accepted staged runtime on a normal restart.

A checked host or supervisor change pauses new admissions and waits for the agent journal's unfinished turns to drain. The launcher keeps the loopback port fixed across supervisor replacement, snapshots SQLite state with the old services stopped, and starts the staged runtime. A failed replacement restores the snapshots and previous runtime. An optional deadline or explicit restart interrupts remaining turns before handoff.

Fastify owns Work Items, Git worktrees, model preference and the browser API. A separate agent host embeds OpenCode through `@opencode/sdk/effect`. It handles provider authorization and credential storage through the SDK, enforces the configured execution limit and records user-visible output. Compatible releases replace Fastify and the Svelte bundle while the agent host stays active.

`svipper.sqlite` stores Work Items, worktree associations and model preference. `agent.sqlite` stores session associations, run status and sequenced user-visible output. `opencode.sqlite` keeps the embedded SDK's sessions and credentials. `reviews.sqlite` records the status and output of checked builds. The databases and release artifacts live outside source worktrees.

For the Dashboard, the agent host combines recent turns and their recorded modes from `agent.sqlite` with pending requests from OpenCode's event stream. Fastify adds Work Item titles. Turns already in the journal before modes were recorded retain their history with an unknown mode.

## Agent input and execution capacity

The agent host associates each request with its OpenCode session and Svipper run. It releases the execution slot when the provider stream has ended and every outstanding tool call is known to be blocked on a request. Requests without a correlated tool call and requests nested in Code Mode keep the turn's slot. Their controls remain available in the owning chat.

SQLite admissions enforce the configured execution limit and one unfinished turn per Work Item. They use canonical worktree paths to keep one turn in control of each worktree, including while that turn waits for input. A reply to a waiting turn queues in the agent host, then claims a slot before the host calls the SDK's reply or cancellation API. Ready replies take precedence over new turns, preserving the original run and its output. The host accepts one outstanding reply per Work Item. Svipper exposes **Allow once** and **Deny** for permission requests and OpenCode applies the decision. When OpenCode rejects an answer, the form reopens with the error.

Compatible web replacements and browser reconnects retain pending requests and queued replies in the same agent host. An agent-host restart interrupts a waiting turn and preserves its journaled transcript.

The agent journal also stores explicit queued turns. The host records the prompt and queue entry together, then claims the oldest ready entry when a slot opens. Claiming a turn reserves the slot and preserves its run ID. A restart retains unclaimed turns and reconciles claimed turns with the SDK. Removing a queued turn retains its journal without dispatching it.

Work Item prerequisites and completion decisions are stored in the same journal. Direct starts and queued claims check readiness inside their admission transaction. An older blocked entry leaves later ready work eligible. When a dependent turn starts, OpenCode receives a bounded excerpt from completed prerequisite chats as context. The event stream reports each prerequisite's completion and changes when an upstream Work Item is completed or reopened.

## Review and release

An alternate Git index captures tracked edits and new files without modifying the Work Item's index. The checked build comes from a separate checkout of that captured Git tree. The browser review can apply the artifact only while its tree still matches the visible worktree. The supervisor advances the local accepted revision when it activates the build. Subsequent Work Items can branch from that revision.

Tasks and candidates are linked Work Items with their own worktrees and sessions. A reviewed fork verifies the source commit and tree again at creation. Selected files are restored into an alternate index from the verified tree before the fork commit is created. The source branch, files and index stay intact. Candidate handoff includes a bounded excerpt of chat messages alongside the source request and new instructions.

The agent host registers a typed OpenCode tool for task proposals. It records drafts only for explicitly requested planning turns and checks task keys and acyclic prerequisites. Adoption creates task worktrees and registers their prerequisites before enabling execution. It records each assigned task so repeating the same adoption after an interruption reuses the worktrees already created.

Candidate comparison uses the common root baseline and includes changes inherited from a fork. Checked Svipper previews run on their own loopback ports with separate checkouts and state. The preview uses the checked revision and can be stopped independently. Candidate decisions retain the selected and passed-over IDs and the operator's reason.

Integration builds for the selected candidate start from the target's current commit. The merge and full checks run in a separate checkout. Activation verifies the reviewed candidate tree and recorded target before advancing it. Svipper fast-forwards a clean checked-out branch through Git and uses a compare-and-swap update for other local branch refs. The accepted revision remains the activation record.

## Reconnection

Fastify delivers ordered output batches over server-sent events. The browser retains its current Work Item, unsent text and output position across a UI replacement. On reconnect, Fastify reads the next batch from the agent host's SQLite journal. The browser appends only entries beyond the last position it rendered.

Each Svelte bundle uses content-based component style IDs. On replacement, the browser removes the outgoing bundle’s theme and component styles so CSS edits take effect in the open tab.

## Verification

- `pnpm build` type-checks the server and Svelte code and produces the release artifacts.
- `pnpm test` checks automatic worktree creation, review of untracked files, rejection of a stale review, same-run output replay and startup failure recovery. It also drives real OpenCode form and permission tools against a local deterministic provider to verify slot release, queued replies, same-turn continuation and cancellation while another Work Item runs.
- `pnpm smoke:agent <worktree> <provider/model>` verifies a streaming turn through the SDK with a working provider.

On macOS ARM64, Svipper used a saved OpenAI API key to plan and implement a change in a managed worktree, verify it, apply the build and create a follow-up from the accepted revision. The release, OpenAI connection and model choice survived a restart. Sign in with ChatGPT also completed in the internal browser, and a GPT-6 Luna test turn succeeded with the subscription connection active.

On 2026-11-24, an isolated Svipper instance used **Check and build** and **Accept and apply** to activate a Work Item composer label change and a response header on `GET /api/work-items`. In a second Chromium tab, the embedded OpenCode SDK streamed from a local deterministic provider. During activation, that tab kept its Work Item, unsent draft and run ID, displayed the new composer label without navigating, and reopened its event stream from a recorded cursor. The API returned the new header and all 140 output markers appeared once in order. A subsequent replacement that failed to start left the accepted release and open Work Item usable. The accepted release, run ID and transcript were recovered after a browser reload and supervisor restart.

The [v1 foundation walkthrough](milestone-plans/completed/07-v1-foundation.md#verification) exercised task planning, prerequisite dispatch, parallel candidates, both checked browser previews, selection, integration and planned restart on the regular running instance.

The lockfile uses pinned transitive fixes for Zod, glob and minimatch advisories in the SDK dependency tree. Package installs run with lifecycle scripts disabled.
