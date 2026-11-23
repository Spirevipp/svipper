import { realpath, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AbsolutePath, Location, Model, OpenCode, Provider } from "@opencode/sdk/effect";
import { Deferred, Effect, Stream } from "effect";

const [directory, model] = process.argv.slice(2);
if (!directory || !model || !model.includes("/")) {
  throw new Error("Usage: pnpm smoke:agent <git-worktree> <provider/model>");
}
const worktree = await realpath(directory);
const separator = model.indexOf("/");
const temporary = await mkdtemp(join(tmpdir(), "svipper-smoke-"));

try {
  const program = Effect.scoped(Effect.gen(function* () {
    const sdk = yield* OpenCode.create({ database: { path: join(temporary, "sessions.sqlite") } });
    const session = yield* sdk.sessions.create({ location: Location.Ref.make({ directory: AbsolutePath.make(worktree) }) });
    const connected = yield* Deferred.make<void>();
    const completed = yield* Deferred.make<string>();
    let output = "";
    yield* sdk.events.subscribe().pipe(Stream.runForEach((event) => Effect.gen(function* () {
      yield* Deferred.succeed(connected, undefined);
      if (!("sessionID" in event.data) || event.data.sessionID !== session.id) return;
      if (event.type === "session.text.delta") output += event.data.delta;
      if (event.type === "session.execution.succeeded") yield* Deferred.succeed(completed, output);
      if (event.type === "session.execution.failed") yield* Deferred.succeed(completed, `OpenCode error: ${event.data.error.type}`);
      if (event.type === "session.execution.interrupted") yield* Deferred.succeed(completed, "OpenCode interrupted the turn.");
    })), Effect.forkScoped);
    yield* Deferred.await(connected).pipe(Effect.timeout("10 seconds"));
    yield* sdk.sessions.switchModel({
      sessionID: session.id,
      model: { providerID: Provider.ID.make(model.slice(0, separator)), id: Model.ID.make(model.slice(separator + 1)) },
    });
    yield* sdk.sessions.prompt({ sessionID: session.id, text: "Reply with just SVIPPER-READY." });
    const result = yield* Deferred.await(completed).pipe(Effect.timeout("45 seconds"));
    if (result.trim() !== "SVIPPER-READY") return yield* Effect.fail(new Error(`Unexpected smoke result: ${result}`));
    console.log("Embedded OpenCode streamed the expected response.");
  }));
  await Effect.runPromise(program);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
