import { randomBytes } from "node:crypto";
import { createServer, request as proxyRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { access, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { acceptedRef, git, repositoryRoot } from "./git-worktrees.ts";
import { requestJson, runRequest } from "../shared/protocol.ts";
import { DrainState, type RestartState } from "../shared/restart.ts";
import { browserEntry, html } from "./browser-entry.ts";
import { readManifest, stageRelease, startService, stopService, type ProcessService } from "./releases.ts";


export type Acceptance = { commit: string; previous: string | null };
export type RestartJob = {
  directory: string;
  previousDirectory: string;
  port: number;
  acceptance?: Acceptance;
};
export type RuntimeOptions = {
  directory?: string;
  port?: number;
  acceptance?: Acceptance;
  restartFailure?: string;
  replacement?: boolean;
  onReady?: () => Promise<void>;
};

export async function runSupervisor(options: RuntimeOptions = {}): Promise<RestartJob | null> {
  const source = resolve(options.directory ?? process.argv[2] ?? "dist");
  const stateDir = resolve(process.env.SVIPPER_STATE_DIR ?? join(homedir(), ".local/state/svipper"));
  const dependencies = await realpath(resolve("node_modules"));
  const releases = join(stateDir, "releases");
  const token = randomBytes(32).toString("hex");
  const agentToken = randomBytes(32).toString("hex");
  const backendToken = randomBytes(32).toString("hex");
  const control = join(stateDir, "control.json");
  const releaseMarker = join(stateDir, "active-release");

  await mkdir(releases, { recursive: true, mode: 0o700 });

  const launchManifest = await readManifest(source);
  async function savedRelease() {
    if (options.directory || process.argv[2]) return null;
    try {
      const id = (await readFile(releaseMarker, "utf8")).trim();
      if (!/^[a-f0-9-]{36}$/.test(id)) return null;
      const manifest = await readManifest(join(releases, id));
      return manifest.id === id && manifest.dependencies === launchManifest.dependencies && manifest.host === launchManifest.host ? manifest : null;
    } catch {
      return null;
    }
  }
  const initialManifest = await savedRelease() ?? launchManifest;
  const initialDirectory = join(releases, initialManifest.id);
  await access(join(initialDirectory, "manifest.json")).catch(async () => {
    await stageRelease(source, releases, dependencies);
  });

  async function rememberRelease(id: string) {
    const pending = releaseMarker + "." + process.pid;
    try {
      await writeFile(pending, id + "\n", { mode: 0o600 });
      await rename(pending, releaseMarker);
    } finally {
      await rm(pending, { force: true });
    }
  }
  const repository = await runRequest(repositoryRoot(resolve(process.env.SVIPPER_REPOSITORY ?? process.cwd())));
  const env = {
    SVIPPER_STATE_DIR: stateDir, SVIPPER_AGENT_TOKEN: agentToken,
    SVIPPER_REPOSITORY: repository, SVIPPER_DEPENDENCY_ROOT: resolve("node_modules", ".."),
    SVIPPER_PAUSE_DISPATCH: options.replacement ? "1" : "0",
  };
  const agent = await Effect.runPromise(startService(initialDirectory, "agent-host.js", env));
  let backend: ProcessService | undefined;
  let activeId = initialManifest.id;
  let applying = false;
  let origin = "";
  const staged = new Set([activeId]);
  const retired = new Set<Promise<void>>();
  let pending: { job: RestartJob; display: NonNullable<RestartState["pending"]> } | null = null;
  let failure = options.restartFailure ?? null;
  let interruptAt = 0;
  let checkingDrain = false;
  const handoff = Promise.withResolvers<RestartJob>();
  const agentCall = (path: string, body?: unknown) => runRequest(requestJson(DrainState, `http://127.0.0.1:${agent.port}${path}`, {
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    headers: { authorization: "Bearer " + agentToken, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  }));

  async function startBackend(directory: string, id: string) {
    return Effect.runPromise(startService(directory, "web-backend.js", {
      ...env,
      SVIPPER_AGENT_PORT: String(agent.port),
      SVIPPER_BACKEND_TOKEN: backendToken,
      SVIPPER_RELEASE: id,
    }));
  }

  const ApplyRequest = Schema.Struct({
    directory: Schema.NonEmptyString,
    acceptance: Schema.optionalKey(Schema.Struct({ commit: Schema.String, previous: Schema.NullOr(Schema.String) })),
    restartAt: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  });

  const commitId = /^[a-f0-9]{40}([a-f0-9]{24})?$/;

  async function updateAcceptedSource({ commit, previous }: Acceptance) {
    if (!commitId.test(commit) || (previous !== null && !commitId.test(previous))) throw new Error("Invalid accepted revision.");
    try {
      await runRequest(git(repository, ["update-ref", acceptedRef, commit, previous ?? "0".repeat(commit.length)]));
    } catch {
      throw new Error("The accepted source advanced. Create a new Work Item from the current revision.");
    }
  }

  async function publish(id: string, acceptance?: Acceptance) {
    if (acceptance) await updateAcceptedSource(acceptance);
    try {
      await rememberRelease(id);
    } catch (error) {
      if (acceptance) await undoAcceptedSource(acceptance);
      throw error;
    }
  }

  function undoAcceptedSource(acceptance: Acceptance) {
    const undo = acceptance.previous === null
      ? ["update-ref", "-d", acceptedRef, acceptance.commit]
      : ["update-ref", acceptedRef, acceptance.previous, acceptance.commit];
    return runRequest(git(repository, undo));
  }

  async function apply(directory: string, acceptance?: Acceptance, restartAt?: number) {
    if (applying || pending) throw new Error("A release is already pending or being applied.");
    applying = true;
    try {
      const manifest = await readManifest(directory);
      if (manifest.dependencies !== initialManifest.dependencies) {
        throw new Error("The checked release requires a different dependency installation.");
      }
      if (manifest.id === activeId) return { id: activeId };
      const path = join(releases, manifest.id);
      await access(join(path, "manifest.json")).catch(() => stageRelease(directory, releases, dependencies));
      if (manifest.host !== initialManifest.host) {
        await access(join(path, "server/src/server/supervisor-runtime.js"));
        await agentCall("/dispatch", { paused: true });
        interruptAt = 0;
        failure = null;
        pending = {
          job: {
            directory: path, previousDirectory: join(releases, activeId),
            port: Number(new URL(origin).port), ...(acceptance ? { acceptance } : {}),
          },
          display: {
            release: manifest.id, reason: "The checked release changes the agent host or supervisor.",
            deadline: restartAt ?? null, interrupting: false,
          },
        };
        return { id: manifest.id, restartPending: true as const };
      }
      let replacement: ProcessService | undefined;
      try {
        replacement = await startBackend(path, manifest.id);
        await publish(manifest.id, acceptance);
      } catch (error) {
        await stopService(replacement?.child);
        if (!staged.has(manifest.id)) await rm(path, { recursive: true, force: true });
        throw error;
      }
      const previous = backend;
      staged.add(manifest.id);
      backend = replacement;
      activeId = manifest.id;
      const retiring = stopService(previous?.child);
      retired.add(retiring);
      void retiring.finally(() => retired.delete(retiring));
      return { id: activeId };
    } finally {
      applying = false;
    }
  }

  async function checkDrain() {
    const current = pending;
    if (!current || checkingDrain) return;
    checkingDrain = true;
    try {
      const now = Date.now();
      if (current.display.deadline !== null && now >= current.display.deadline) {
        current.display = { ...current.display, interrupting: true };
      }
      if (current.display.interrupting && !interruptAt) {
        interruptAt = now;
        await agentCall("/drain/interrupt", {});
      }
      const { unfinished } = await agentCall("/drain");
      if (!unfinished || (interruptAt && now - interruptAt >= 6000)) handoff.resolve(current.job);
    } catch (error) {
      console.error(error);
      pending = null;
      failure = "The restart could not drain the agent host. The current release is still active.";
      await agentCall("/dispatch", { paused: false }).catch(console.error);
    } finally {
      checkingDrain = false;
    }
  }

  function json(reply: ServerResponse, status: number, data: unknown) {
    reply.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    reply.end(JSON.stringify(data));
  }

  function proxy(request: IncomingMessage, reply: ServerResponse, url: URL) {
    const upstream = proxyRequest({
      hostname: "127.0.0.1", port: backend?.port, path: url.pathname + url.search,
      method: request.method, headers: { ...request.headers, "x-svipper-supervisor": backendToken },
    }, (response) => {
      reply.writeHead(response.statusCode ?? 502, response.headers);
      response.once("error", () => reply.destroy());
      response.pipe(reply);
    });
    upstream.once("error", () => {
      if (!reply.headersSent) json(reply, 503, { message: "Svipper is reconnecting." });
      else reply.destroy();
    });
    reply.once("close", () => upstream.destroy());
    request.pipe(upstream);
  }

  const server = createServer(async (request, reply) => {
    try {
      if (!request.url?.startsWith("/") || request.url.startsWith("//") || request.headers.host !== new URL(origin).host) {
        return json(reply, 403, { message: "Use the local Svipper address." });
      }
      const url = new URL(request.url, origin);
      const path = url.pathname;
      const method = request.method;
      if (method === "POST" && path === "/_svipper/apply") {
        if (request.headers.authorization !== `Bearer ${token}`) return json(reply, 403, { message: "Apply through the local command." });
        const body = [];
        let length = 0;
        for await (const chunk of request) {
          length += chunk.length;
          if (length > 8192) return json(reply, 413, { message: "Release request too large." });
          body.push(chunk);
        }
        try {
          const { directory, acceptance, restartAt } = Schema.decodeUnknownSync(ApplyRequest)(JSON.parse(Buffer.concat(body).toString()));
          return json(reply, 200, await apply(resolve(directory), acceptance, restartAt));
        } catch (error) {
          return json(reply, 409, { message: error instanceof Error ? error.message : "Could not apply the release." });
        }
      }

      if (method === "GET" && path === "/_svipper/restart") return json(reply, 200, { pending: pending?.display ?? null, failure });
      if (method === "POST" && path === "/_svipper/restart/now") {
        if ((request.headers.origin !== origin || request.headers["sec-fetch-site"] === "cross-site") &&
            request.headers.authorization !== `Bearer ${token}`) return json(reply, 403, "Use the Svipper page.");
        if (!pending) return json(reply, 409, { message: "No restart is pending." });
        pending.display = { ...pending.display, interrupting: true };
        return json(reply, 200, { pending: pending.display, failure });
      }
      if (method === "GET" && path === "/_svipper/release") return json(reply, 200, { id: activeId });
      if (method === "GET" && path === "/_svipper/browser.js") {
        reply.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
        return reply.end(browserEntry);
      }
      const asset = /^\/_svipper\/releases\/([a-f0-9-]+)\/([\w.-]+\.js)$/.exec(path);
      if (method === "GET" && asset && staged.has(asset[1])) {
        const data = await readFile(join(releases, asset[1], "ui", asset[2])).catch(() => null);
        if (!data) return json(reply, 404, { message: "Release asset not found." });
        reply.writeHead(200, { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable" });
        return reply.end(data);
      }
      if (method === "GET" && path === "/") {
        reply.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
        return reply.end(html);
      }
      if (path.startsWith("/api/") && backend) {
        if (method === "POST" && (request.headers.origin !== origin || request.headers["sec-fetch-site"] === "cross-site")) {
          return json(reply, 403, { message: "Use the Svipper page to change Work Items or runs." });
        }
        return proxy(request, reply, url);
      }
      return json(reply, 404, { message: "Route not found." });
    } catch (error) {
      console.error(error);
      if (!reply.headersSent) json(reply, 500, { message: "Svipper could not complete the request." });
      else reply.destroy();
    }
  });

  const shutdown = Promise.withResolvers<void>();
  const stop = () => shutdown.resolve();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  let monitor: ReturnType<typeof setInterval> | undefined;
  let next: RestartJob | null = null;
  try {
    backend = await startBackend(initialDirectory, activeId);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? Number(process.env.SVIPPER_PORT ?? "7410"), "127.0.0.1", resolve);
    });
    const address = server.address();
    if (typeof address !== "object" || address === null) throw new Error("No supervisor address.");
    origin = `http://127.0.0.1:${address.port}`;
    await writeFile(control, JSON.stringify({ origin, token }), { mode: 0o600 });
    await publish(activeId, options.acceptance);
    if (options.replacement) {
      try {
        await agentCall("/dispatch", { paused: false });
      } catch (error) {
        if (options.acceptance) await undoAcceptedSource(options.acceptance);
        throw error;
      }
    }
    await options.onReady?.();
    console.log(`Svipper is ready at ${origin}`);
    monitor = setInterval(() => { void checkDrain(); }, 200);
    next = await Promise.race([shutdown.promise.then(() => null), handoff.promise]);
  } finally {
    clearInterval(monitor);
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    const closed = new Promise<void>((done) => server.close(() => done()));
    server.closeAllConnections();
    await Promise.allSettled([closed, stopService(backend?.child), stopService(agent.child), ...retired]);
    await rm(control, { force: true });
  }
  return next;
}
