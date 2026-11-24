# Svipper

Local agentic project harness.

## Run locally

With [Bun](https://bun.com) installed:

```sh
git submodule update --init
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite serves the Foldkit UI and proxies `/api` to the Effect HTTP server running in the same Bun process. The status page calls `GET /api/status` and displays the SQLite version returned by a Drizzle query.

To run the built UI and API from Bun at [http://127.0.0.1:3000](http://127.0.0.1:3000):

```sh
bun run build
bun run start
```

Set `PORT` to override the public port in either mode. SQLite defaults to `.data/svipper.sqlite`. Set `SVIPPER_DB_PATH` to use a different file. Bun skips dependency lifecycle scripts through `bunfig.toml`. Run `bun run typecheck` to check both application entry points.

## Code and references

- `src/server.ts` owns the server lifecycle through Effect. `src/api.ts` defines the shared HTTP contract used by the API implementation and Foldkit command.
- `src/db.ts` uses Drizzle's native `effect-sqlite-bun` driver with `@effect/sql-sqlite-bun`. Drizzle is pinned to a release candidate for this integration. [Drizzle release notes](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.6)
- `vendor/effect` and `vendor/foldkit` are Git submodules pinned to the installed Effect and Foldkit releases. Start with `vendor/effect/packages/platform/bun` and `vendor/foldkit/examples` for source and examples.

## Task API

Use the OpenAPI document at `/api/openapi.json` for the request and response schemas. The task endpoints are:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/tasks` | List tasks and their prerequisite IDs |
| GET | `/api/tasks/{id}` | Read one task |
| POST | `/api/tasks` | Create a task |
| PUT | `/api/tasks/{id}` | Replace editable fields using the last read `revision` |

Tasks have stable UUIDs, titles, descriptions, status, priority, tags, and creation and update times in Unix milliseconds. Status is `todo`, `in_progress`, or `done`. Priority is `low`, `normal`, or `high`. For example, POST this body to create a task without prerequisites:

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

`prerequisiteIds` identifies the tasks that this task depends on. Self-links and cycles return `409`. Unknown prerequisite IDs return `422`. A stale revision returns `409` with reason `stale`. Read the current task before deciding whether to retry an update.

## SQLite migrations

Both launch modes apply pending migrations from `drizzle/` before handling requests. Edit `src/schema.ts`, run `bun run db:generate --name=change_name`, inspect the generated SQL and snapshot, then run `bun run db:check`. Commit the schema and generated migration together. Restart the server to apply new migrations. Run `bun run test` for persistence, dependency, and concurrent edit checks.
