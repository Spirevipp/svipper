# Run Svipper

Svipper runs locally. The initial implementation uses Node.js 26, pnpm, Git and a provider supported by OpenCode. The local supervisor listens on `http://127.0.0.1:7410` by default.

## Build and start

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
SVIPPER_MODEL=openai/gpt-5.4-mini pnpm start
```

Configure credentials for your selected provider in the environment or through OpenCode project configuration before starting. For an OpenAI API model, set `OPENAI_API_KEY` in the launching shell. `SVIPPER_MODEL` takes a `provider/model` value. With no value, the SDK selects its configured default. [Browser-based provider setup](../plans/work-items-and-agents.md#provider-connections) is planned.

`SVIPPER_PORT` overrides the local port. `SVIPPER_STATE_DIR` overrides the state directory, which defaults to `~/.local/state/svipper`. Keep the state directory and the checkout used to launch Svipper separate from the worktrees assigned to agents. Each running instance needs its own state directory.

## Work Items

Create a Git worktree for the repository you want an agent to work on. In **New Work Item**, enter its absolute path, a title and a prompt. Save the draft, then click **Start**. A finished turn leaves the chat available for follow-ups. **Stop** requests interruption of a running turn. **Inspect Git changes** shows Git status and the tracked diff from HEAD.

## Apply a live update

In the development worktree, install the checked lockfile with lifecycle scripts disabled and build the change with `pnpm build`. Keep each checkout’s own `node_modules` directory. From the launch checkout, run:

```sh
pnpm apply /absolute/path/to/worktree/dist
```

The existing browser tab loads the new UI. The agent host keeps running, and the new backend reconnects to its recorded output. A build that changes the agent host, supervisor, shared protocol or lockfile needs a restart with the active turn finished. The automated [scheduled restart flow](../plans/live-updates.md#scheduled-restart) is planned.
