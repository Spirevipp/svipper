# Svipper

Local agentic project harness.

## Install with an agent

Copy this prompt into a chat with your existing coding agent.

```text
Help me set up Svipper for this project. Read INSTALL.md in the Svipper source or fetch it from https://github.com/Spirevipp/svipper/blob/main/INSTALL.md. Follow the guide and ask me to choose the layout and project folders before changing files.
```

[Read the agent install guide](INSTALL.md).

## Install manually

Clone Svipper or download and extract the source. Place it where you want it, such as inside a project, next to it, or in a separate workspace. [Svipper repository](https://github.com/Spirevipp/svipper) · [Source ZIP](https://github.com/Spirevipp/svipper/archive/refs/heads/main.zip)

With Bun installed, run these commands from the Svipper source folder. [Bun](https://bun.com)

```sh
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

Open Svipper and follow the onboarding guide. You can reopen it from **Settings → Start setup**. [Open local Svipper](http://127.0.0.1:5173/) · [Onboarding](#project-folders-and-setup)

## Run locally

In development mode, Vite serves the Foldkit task graph and proxies `/api` to the Effect HTTP server running in the same Bun process. The server exposes a SQLite status check at `GET /api/status`. To populate the vendor reference checkouts in a Git clone, run `git submodule update --init --recursive`.

To run the built UI and API from Bun at [http://127.0.0.1:3000](http://127.0.0.1:3000):

```sh
bun run build
bun run start
```

Set `PORT` to override the public port in either mode. Bun skips dependency lifecycle scripts through `bunfig.toml` and uses isolated linking for Svipper's and OpenCode's Effect runtimes. Run `bun run typecheck` to check the application entry points.

Both commands launch the web server and Improve worker. Development reloads restart the web server while the worker continues processing its current run.

Use **?** in the header for help with the current page, Settings section or setup step. Press **Escape** to close the panel.

### Share Svipper on a trusted network

Svipper listens on `127.0.0.1` by default. To share it, add `bindInterface` to the gitignored `svipper-override.json` beside `svipper.json` and restart. Svipper only reads this setting from the local override. For example, to share a read-only instance on localhost and a VPN address, use the following settings.

```json
{
  "featureProfile": "viewer",
  "bindInterface": ["127.0.0.1", "10.8.0.2"]
}
```

Replace `10.8.0.2` with an IPv4 address assigned to this machine. A single string such as `"10.8.0.2"` binds only that address. Use `"0.0.0.0"` alone to listen on every IPv4 interface, including interfaces that connect later. Startup fails if any selected address cannot be bound.

Both `bun run start` and `bun run dev` print the available IP URLs. All addresses share one instance and port. Use the IP URLs directly. Shared listeners check the destination address and port against the HTTP Host header and require a matching HTTP Origin for writes.

**Anyone who can reach the port can use all enabled features over unencrypted HTTP without a password.** Depending on the [instance profile](#instance-features), this can include project files, chat history, provider settings and running agents. Restrict access through network routing and the host firewall. Remove `bindInterface` and restart to return to localhost only.

### Foldkit inspection

Run `SVIPPER_DEVTOOLS=1 bun run dev` to enable Foldkit’s authenticated loopback relay for that instance. Open Svipper in a browser and use Codex from the Svipper checkout with Node.js 22.19 or later on PATH. The [project configuration](.codex/config.toml) enables nine inspection tools, including `foldkit_list_runtimes`. Model snapshots and message history can contain task and chat content. Restart without the flag to disable the relay.

### macOS completion notifications

When Svipper runs in your macOS login session, it posts Notification Center alerts for finished chat and Improve replies, runs that need attention, tasks marked complete, and completed external agent runs. Keep Svipper running to receive alerts with the browser closed. macOS controls whether banners appear in **System Settings → Notifications**.

Set `SVIPPER_MACOS_NOTIFICATIONS=0` when starting Svipper to turn off these alerts.

## Local state and configuration

Svipper keeps `svipper.sqlite` and `opencode.sqlite` in the gitignored `.svipper/` directory beside its source by default.

Set `stateDir` in `svipper.json` beside the source to use a different directory:

```json
{
  "stateDir": "../local-svipper-state"
}
```

An optional `svipper-override.json` beside the main config takes precedence. Keep that file and any custom state directory out of Git. The `SVIPPER_STATE_DIR` environment variable takes precedence over both files.

Use `SVIPPER_CONFIG_PATH` to select a JSON file or another config directory. A directory is searched for `svipper.json` and `svipper-override.json`. A selected file uses `svipper-override.json` from the same directory. Relative `SVIPPER_CONFIG_PATH` values are resolved from Svipper's source directory. Relative state paths, including `SVIPPER_STATE_DIR`, are resolved from the config directory.

Restart the web server and Improve worker together after changing paths. A standalone worker needs the same config and environment as the web server. The existing `SVIPPER_DB_PATH` override applies specifically to `svipper.sqlite`.

## Instance features

Use `featureProfile` in the instance configuration or set `SVIPPER_FEATURE_PROFILE`. Restart the entire instance and reload existing browser tabs after a change. Use the same configuration and environment for any standalone worker.

| Profile | Behaviour |
| --- | --- |
| `custom` (default) | Read the sparse `features` object. Omitted features are enabled. |
| `full` | Enable everything and ignore the custom list. |
| `viewer` | Browse Ideas, Tasks, Graph, Improve and project settings in read-only mode. Agents are off. |

Select the profile in the environment, then the local override, then the base file, in descending priority. In `custom`, merge individual keys from `svipper.json` and `svipper-override.json`, with local values taking precedence. **Named presets ignore both files' custom lists.** Individual environment variables override every profile. A disabled parent always disables its children.

For example, keep manual task editing, make Ideas read-only, and disable Graph, Improve and OpenCode.

```json
{
  "featureProfile": "custom",
  "features": {
    "agents": false,
    "ideas": "readonly",
    "tasks": { "graph": false },
    "improve": false
  }
}
```

| Feature | Environment override | Effect of disabling |
| --- | --- | --- |
| `agents` | `SVIPPER_FEATURE_AGENTS` | Stop OpenCode, provider setup, agent queues and workers. Keep manual editing and locally saved history. |
| `ideas` | `SVIPPER_FEATURE_IDEAS` | Remove Ideas and its API. |
| `tasks` | `SVIPPER_FEATURE_TASKS` | Remove Tasks, Graph, New and their APIs. |
| `tasks.graph` | `SVIPPER_FEATURE_TASKS_GRAPH` | Remove the graph view. |
| `tasks.new` | `SVIPPER_FEATURE_TASKS_NEW` | Remove the New composer, follow-ups and new thread submissions. |
| `improve` | `SVIPPER_FEATURE_IMPROVE` | Remove Improve and pause its worker. |
| `settings.projects` | `SVIPPER_FEATURE_SETTINGS_PROJECTS` | Hide project administration and block edits. Ideas and New can still read the project list when enabled. |

Use nested objects for dotted keys. Values are `true` or `false`. Ideas, Tasks, Improve and project settings also support `"readonly"`. Read-only Tasks includes Graph and disables New. A parent value can be set separately from child entries through another config layer. For example, use `SVIPPER_FEATURE_TASKS=readonly` with the JSON above. Invalid profiles, keys or values stop startup.

Check `GET /api/features` for the active profile and resolved modes. Disabled routes fall back to an enabled workspace. Disabled feature APIs return 404 and restricted actions return 403. Agents being off also prevents loading live transcripts from OpenCode. Pending jobs remain in storage and normal recovery resumes when enabled again.

This policy applies to the entire instance. Read-only mode protects application records and allows internal cache updates. Independently enabled agents and tools can still modify files within their own permissions. Control network access separately.

## Project folders and setup

Svipper can live in your project or in a separate checkout. Choose how to track and update its source using your project's Git workflow. Configure named folders in `svipper.json`:

```json
{
  "projects": {
    "Product": "../",
    "Hardware": "../../hardware"
  }
}
```

Each project value is a folder path. Relative paths are resolved from the config directory. Entries in `svipper-override.json` override matching names in the shared file. The `SVIPPER_PROJECTS` environment variable accepts a JSON object such as `{"Hardware":"/path/to/hardware"}` and takes precedence per name. **Settings → Projects** saves local entries in `svipper-override.json`.

Choose a project in **New**. With one configured folder, Svipper selects it automatically. With an empty project list, it uses its source directory. A task stores the resolved folder when it is created so that its chats resume in the same place, and a follow-up inherits that folder unless you choose another project. Changes to configured paths apply to new tasks. If an existing task's folder moves, restore it at the saved path or start a new task in the new folder. Improve works in the Svipper source directory.

Choose **Start setup** on Home or in Settings to connect an OpenCode provider, choose model defaults, and add project folders. Finish setup to start a task. To integrate Svipper into your project, describe the layout you want and use **Draft Improve request** to review an editable request in Improve before queueing it. The draft shows the attached project directory. Queueing the request runs Improve from the Svipper source and grants the OpenCode session access to that project folder.

### Ideas

Use **Ideas** to track proposals, assign work, and record outcomes for a project. The board uses the same project folders as **New**. When no project is configured, Svipper uses its source folder. By default, each board consists of Markdown files in that project's `ideas/` directory. Commit those files with the project to share them with others.

Set `"ideasDir": "docs/ideas"` in `svipper.json` to use another folder. The same key in `svipper-override.json` takes precedence, and `SVIPPER_IDEAS_DIR` overrides both. Relative paths start at each project's root. An absolute path is useful for a single-project instance. Distinct projects need distinct Ideas directories. To keep using the same board after changing its location, move its Markdown files to the new folder. Refresh Ideas after changing a config file. Restart Svipper to apply an environment change.

Svipper creates numbered files such as `ideas/0042.md`. Each has YAML front matter containing a title, status, creator, UTC creation and update timestamps, optional assignee, and references. The rest of the file is the Markdown description. For example:

```markdown
---
title: "Resume interrupted imports"
status: in_progress
createdBy: "Maya"
assignee: "Noah"
createdAt: "2026-11-30T13:00:00.000Z"
updatedAt: "2026-11-30T14:00:00.000Z"
related: [17]
---

Record a checkpoint before each batch so an interrupted import can resume.
```

Open status values are `proposed` and `in_progress`. Closing uses `implemented`, `rejected`, or `superseded`, adds `closedAt` and `closedBy`, and can include an `outcome` note. When editing files by hand, preserve closed files and update `updatedAt` on open edits. Keep Ideas in the folder after closing so their numbers and references stay valid. To change a closed Idea, use **Create revision** to start a new proposal with a `revises` reference. The board shows backlinks automatically. **Refresh** picks up changes from an editor or Git.

Each project allocates the next number from its own files. Two branches can allocate the same number. Before merging, renumber one of the new files and update incoming references to it. A separate checkout gives a test instance its own board when it points to that checkout. The local `ideas-index.sqlite` file is a rebuildable cache under Svipper's state directory. If an interrupted save leaves `.svipper-write-lock` in the Ideas folder, remove that directory after stopping instances using that project.

**Ideas** remembers whether you use **List** or **Kanban** in this browser. Create an Idea in either view. In Kanban, drag cards within a column to reorder them, or move an open Idea to another status column. Dropping into a closed column opens the close form for confirmation. With a card focused, Alt/Option and the Up or Down arrow reorders it within the column. Card order is local to the browser and project. Status changes are saved to the project files.

**Create Task** opens **New** with the Idea's project selected and a snapshot of the description and file path attached. Review the attachment and add instructions before queueing. The task and its agent chats stay local.

### Workspace links

Home (`/`) lists the workspaces available on this instance. Select the application name in the header to return Home. On an empty instance with onboarding enabled, Home also offers **Start setup**.

The tabs have their own paths. Use `/new`, `/tasks`, `/graph`, `/improve`, and `/settings` for their main views. Ideas uses `/ideas` for List and `/ideas/kanban` for Kanban.

- A task or Improve conversation uses `/tasks/<task-id>` or `/improve/<task-id>`. Add `/chats/<chat-id>` to open a specific chat.
- A graph tree uses `/graph/<root-task-id>`.
- Settings sections have paths such as `/settings/models` and `/settings/projects`. Onboarding begins at `/settings/setup`.
- An Idea uses `/ideas/<idea-number>` or `/ideas/kanban/<idea-number>`. Links include the configured project key where needed to distinguish Ideas with the same number.

### Add a project tab

1. Add a page ID to `Page` in `src/web/model.ts`. Its position in the list determines the tab order.
2. Write a view module with a `(model: Model, h: HtmlBuilder<Message>) => Html` function. Give its root element the `app__page workspace` classes. Reuse `searchSelect` for searchable dropdowns and `chatComposer` for agent input.
3. In `src/web/view.ts`, add the tab label to `pages` and render the new view from `pageView`. For local project operations, add an endpoint in `src/api.ts` and its implementation in `src/http-handlers.ts`.

Use Improve to make and verify these changes in your project's copy of Svipper.

## Code and references

- `src/server.ts` owns the server lifecycle through Effect. `src/api.ts` defines the shared HTTP contract used by the API implementation and Foldkit command.
- `src/db.ts` uses Drizzle's native `effect-sqlite-bun` driver with `@effect/sql-sqlite-bun`. Drizzle is pinned to a release candidate for this integration. [Drizzle release notes](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.6)
- The Improve worker runs the embedded OpenCode SDK in an Effect scope. The worker uses the SDK's Promise API so the SDK can keep its pinned Effect runtime. [OpenCode SDK](https://opencode.ai/docs/build/sdk/)
- `vendor/effect` and `vendor/foldkit` are Git submodules pinned to the installed Effect and Foldkit releases. Start with `vendor/effect/packages/platform/bun` and `vendor/foldkit/examples` for source and examples.

### Testing with Effect layers

Server handlers and the worker depend on the service contracts in `src/services.ts`. The Bun entry points provide SQLite, OpenCode, and platform services. Tests can provide a `Layer.mock` for each service they exercise. The handler tests use `HttpApiTest` without a listening server, and worker timing uses `TestClock`. The SQLite tests exercise the real store layers against temporary databases to cover migrations and transaction behavior.

Foldkit commands consume resources from `src/web/services.ts`. Tests can inject an Effect HTTP client, an API key input, in-memory storage, and deterministic randomness. The browser entry point provides the live layers. The pinned Effect examples are in `vendor/effect/ai-docs/src/01_effect/03_services`.

## Agent run queue

Workers use the queue to track runs as `queued`, `running`, or `done`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/agent-runs` | List runs in enqueue order |
| POST | `/api/agent-runs` | Enqueue a run and return its ID |
| POST | `/api/agent-runs/claim` | Claim the first queued run of the requested kind |
| POST | `/api/agent-runs/{id}/complete` | Mark a running entry done and release its slot |

Enqueue and claim both take `{"kind":"BUILD"}` or `{"kind":"DISCUSS"}`. Start work only after a successful claim. Claim returns `null` when there is no queued run of that kind or the BUILD slot is occupied. DISCUSS workers can claim and run in parallel with each other and with BUILD.

Report completion when the agent has stopped. Completion can be retried for the same ID and returns `409` for queued entries and running Improve entries, or `404` for unknown IDs. Runs persist across server restarts. If an external worker exits without reporting completion, confirm its agent has stopped before completing the entry manually.

## Tasks, chats, and graphs

**Tasks** lists work by status. Each task has its own description, status, and other metadata, and can contain multiple agent chats. **Graph** shows how tasks are related in trees, with one root task and its descendants in each tree.

Start a task and its first chat in **New**, or use **New chat** inside a task to start a separate conversation. New chats use **Default Chat model** from **Settings → Model defaults**, with the overall default as a fallback. Each chat saves its own model and reasoning level. Changes apply to the next turn in the same session. The model picker shows enabled providers, and reasoning levels appear when the model offers them.

Choose a mode before sending the first message. **Discussion** can inspect project files and runs alongside other chats. Its OpenCode session disables editing, shell commands, and other tools outside the read-only allowlist. **Build** uses the project's saved folder and runs one shared build at a time. **Build in worktree** creates a Git worktree and branch for that chat from the project's current commit, so it can run alongside other builds. Worktrees persist under `worktrees/` in the local state directory. Review and integrate their changes using the project's normal Git workflow. Start a new chat to change modes.

**Task queue** shows running chats and waiting messages. Svipper saves each input before dispatch and sends queued inputs to the same chat in order, one at a time. Under **Settings → Task execution**, choose the maximum number of simultaneous task runs (default 4). **Override for this message** lets a build run alongside shared builds. To apply it after submitting, click **Override** in the task queue. The button applies to that chat's next waiting message. Override also bypasses the total task run limit if **Let Override ignore the run limit** is enabled. Improve keeps its own queue. Metadata jobs run independently of the task limit.

In a task chat, **Queue** saves a message for the next turn and **Steer** sends it to the current OpenCode run. If the chat is idle, a steered message gets priority within that chat when it can run. Waiting messages stay above the composer. Drag a message to move it, or focus its grip and use the arrow keys. Use **Steer** to advance it, **Edit** to bring it back into the composer, or the trash button to delete it. In **Settings → Keybinds**, set the default send action and record shortcuts for the default and alternate actions. The starting shortcuts are **Ctrl/Cmd+Enter** and **Ctrl/Cmd+Shift+Enter**. These preferences are saved in the browser.

Below the task chat composer, **Context** shows the last measured input over the model's input limit, and **Tokens** shows the cumulative OpenCode session total. Expand the display for the model's full context capacity and a breakdown of uncached input, output, reasoning, and cache reads and writes. Usage refreshes during runs and after a turn ends. After compaction, the meter waits for the next measured model step.

The tracker next to the Svipper title shows seven-day token usage for the default model's provider. Beside the chat composer it follows the selected model's provider. Both dropdowns list configured providers and show subscription tokens on a separate line. In **Settings → Connections**, expand a provider to see its 30-day and all-time totals. The OpenAI and OpenCode Go cards link to their subscription usage pages.

Svipper records OpenCode's reported usage from new Task chat turns and Improve runs in its local SQLite database, using the connection selected when the run starts. The totals cover tracked runs from this instance. Earlier untracked runs, metadata jobs, and traffic from other apps are outside that window. A provider's rate limits, plan quota, and billing totals are managed by the provider.

Before a new task or chat starts, Svipper prepares its metadata. New tasks get a title and a short description saved for the Graph preview. A chat within a task gets a focused title from its first message. Use **Rename task** or **Rename chat** to set a title or request **Regenerate title**. If the model can't generate a title, Svipper can start with a title derived from the prompt. Failed regeneration preserves the existing title.

The first message opens the OpenCode session with the task description and the prior chat summaries captured when the chat was created. For chats without a saved summary, Svipper includes an excerpt from the latest agent reply. A follow-up also gets the saved summary of its source task, refreshed when there is newer history. Marking a task complete saves an updated summary. A source task can see its completed children's handoffs and receives them as context on its next turn.

Svipper saves pending metadata work in SQLite so it can resume after a restart. Metadata generation uses text-only OpenCode calls and version-controlled templates under `prompts/metadata/` and `prompts/fragments/`.

Under **Settings → Model defaults**, set a **Default pipeline model** and expand **Pipeline step overrides** to choose a model and reasoning level for an individual automatic job. A step inherits the pipeline default, which in turn inherits the overall default. Each step can use a different enabled provider. Svipper reads the selection when the job runs. If a saved model becomes unavailable, the job uses its usual metadata fallback. The work session uses the model chosen in its composer.

The web server processes messages in the background and saves replies in the chat. OpenCode stores its session history in `opencode.sqlite`, and Svipper links each chat to that session in `svipper.sqlite`. Both databases normally live in the [local state directory](#local-state-and-configuration). A queued message can run after a restart. If a running turn was interrupted, send a message to continue the same session.

## Improve Svipper

Open the **Improve** tab to queue a code change to Svipper itself. Open an improvement to see its chat history and continue the conversation. Each chat keeps its own OpenCode session across restarts. **New chat** creates another session in the same improvement and gives it the original prompt and the latest saved result from earlier chats. Use **Mark complete** when the work is done.

Svipper generates titles from the first prompt, and you can rename improvements and chats. **Default Improve model** in **Settings → Model defaults** inherits the overall default when unset. Improve remembers its last model and reasoning selection for new improvements in the browser. Each chat saves its own selection, and each queued message shows the selection captured when you sent it.

The worker uses your configured OpenCode model and credentials. It runs the build agent in the checkout containing Svipper and asks it to leave changes in the working tree for review. The tab shows the prompt, status, and final result. For a standalone worker, run `bun run improve:worker` with the same [state configuration](#local-state-and-configuration) as the server.

In **Settings → Connections**, use **Add** to browse providers and see their sign-in methods. Adding a provider saves it as **Unconfigured** until you sign in or save its API key. The OpenAI card supports both **Sign in with ChatGPT** and API key entry. OpenCode stores credentials in `opencode.sqlite`, which the web server and worker share across restarts. In **Model defaults**, choose a model and one of its supported reasoning levels. **Use OpenCode default** clears the saved default. [OpenCode providers](https://opencode.ai/docs/cli/providers/)

Use **Settings → Connections → Import** to select saved API keys and sign-ins from the local OpenCode V1 CLI or V2 Desktop and CLI credential store. Svipper copies selected accounts into its own database and keeps existing active accounts.

OpenCode uses one active account per provider. The provider card shows which method is in use. Use **Use for new runs** to switch between a subscription and an API key, or choose an account if a method has several saved accounts.

The built-in **OpenCode** card uses the models OpenCode makes available and also accepts an OpenCode Console API key for paid models. Turn off **Show models in selector** on any provider card to hide its models in the composers.

In **Improve queue**, drag a queued request by its grip or use the up and down buttons. In a chat, use **Queue** for the next turn or **Steer** to join that chat's running turn with the same model and reasoning level. Drag queued messages to reorder them, use **Edit** to return one to the composer, or delete it. Improve uses its own BUILD queue apart from Task chats. Reordering preserves external BUILD slots.

Use **Stop** to pause a running message. **Resume** queues that message again and continues its saved session. **Cancel** removes a queued or stopped request from the queue and keeps its record in the chat. Stop and Cancel preserve edits already made in the working tree.

The web server can restart while work continues. If the Improve worker crashes, the web server stays available. If a run remains **Running**, confirm the worker has stopped and run `bun run improve:worker --recover <run-id>` to mark the run interrupted and release the slot. Review the working tree before submitting the task again. Restart Svipper to resume processing queued Improve requests.

Use **Retry** beside a failed run in the chat to queue the same prompt again. The original failure stays in the conversation. Each failed run can create one retry.

## Task API

Use the OpenAPI document at `/api/openapi.json` for the request and response schemas. The task endpoints are:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/tasks` | List tasks and their prerequisite IDs |
| GET | `/api/tasks/{id}` | Read one task |
| POST | `/api/tasks` | Create a task |
| PUT | `/api/tasks/{id}` | Replace editable fields using the last read `revision` |
| DELETE | `/api/tasks/{id}?revision={revision}` | Remove a task and its links using the last read revision |

Tasks have stable UUIDs, titles, descriptions, status, priority, tags, and creation and update times in Unix milliseconds. Status values are `todo` (Not Started), `pending` (Pending), `in_progress` (In Progress), `blocked` (Blocked), `waiting_on_input` (Waiting on Input), and `done` (Complete). Priority is `low`, `normal`, or `high`. For example, POST this body to create a task without prerequisites:

```json
{
  "title": "Review findings",
  "description": "Summarize verified observations.",
  "status": "todo",
  "priority": "normal",
  "tags": ["research"],
  "prerequisiteIds": []
}
```

`prerequisiteIds` identifies the tasks that this task depends on. Self-links and cycles return `409`. Unknown prerequisite IDs return `422`. A stale revision returns `409` with reason `stale`. Read the current task before retrying a change.

Removal returns `204` on success or `404` if the task is absent. It removes the task's tags and links and increments the revision of each task that depended on it.

## Task graph

Use **New task** to create a task, or select a task in the graph to edit it. Check its prerequisites in the editor. Arrows run from a prerequisite to its dependent. A card marked **Not Started** also shows **Waiting** if any of its direct prerequisites are unfinished or **Ready** if all are complete. Status remains editable, and dependency changes leave existing statuses in place. Use **Refresh** to load changes made by a separate API client.

The graph opens in dark mode by default. The header's appearance toggle saves your choice in the browser.

To delete an existing task, choose **Remove** in its details and confirm. Any links to that task disappear from the graph.

Drag the graph to pan. Scroll over the graph to zoom around the pointer, or use **−** and **+**. On touchscreens, drag with one finger to pan and pinch with two to zoom. Select the zoom percentage to reset the view.

The graph fits to the viewport when it opens. Use **Graph root** to filter and fit a root task and all its dependents. Switching between roots briefly reveals the full graph before framing the next tree. Returning to **All trees** animates to a full fit of the graph. **Fit to view** frames the current graph with its top row near the top of the viewport.

## SQLite migrations

Both launch modes apply pending migrations from `drizzle/` before handling requests. Edit `src/schema.ts`, run `bun run db:generate --name=change_name`, inspect the generated SQL and snapshot, then run `bun run db:check`. Commit the schema and generated migration together. Restart the server to apply new migrations. Run `bun run test` for persistence, dependency, and concurrent edit checks.
