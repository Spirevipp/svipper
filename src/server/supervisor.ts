import { randomBytes } from "node:crypto";
import { createServer, request as proxyRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { access, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { acceptedRef, git, repositoryRoot } from "./git-worktrees.ts";
import { runRequest } from "../shared/protocol.ts";
import { browserEntry, html } from "./browser-entry.ts";
import { readManifest, stageRelease, startService, stopService, type ProcessService } from "./releases.ts";
import { shutdownSignal } from "./server.ts";

const source = resolve(process.argv[2] ?? "dist");
const stateDir = resolve(process.env.SVIPPER_STATE_DIR ?? join(homedir(), ".local/state/svipper"));
const dependencies = await realpath(resolve("node_modules"));
const releases = join(stateDir, "releases");
const token = randomBytes(32).toString("hex");
const agentToken = randomBytes(32).toString("hex");
const backendToken = randomBytes(32).toString("hex");
const control = join(stateDir, "control.json");
const releaseMarker = join(stateDir, "active-release");
const shutdown = shutdownSignal();
await mkdir(releases, { recursive: true, mode: 0o700 });

const launchManifest = await readManifest(source);
async function savedRelease() {
  if (process.argv[2]) return null;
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
};
const agent = await Effect.runPromise(startService(initialDirectory, "agent-host.js", env));
let backend: ProcessService | undefined;
let activeId = initialManifest.id;
let applying = false;
let origin = "";
const staged = new Set([activeId]);
const retired = new Set<Promise<void>>();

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
});
type Acceptance = NonNullable<typeof ApplyRequest.Type.acceptance>;
const commitId = /^[a-f0-9]{40}([a-f0-9]{24})?$/;

async function updateAcceptedSource({ commit, previous }: Acceptance) {
  if (!commitId.test(commit) || (previous !== null && !commitId.test(previous))) throw new Error("Invalid accepted revision.");
  try {
    await runRequest(git(repository, ["update-ref", acceptedRef, commit, previous ?? "0".repeat(commit.length)]));
  } catch {
    throw new Error("The accepted source advanced. Create a new Work Item from the current revision.");
  }
}

async function apply(directory: string, acceptance?: Acceptance) {
  if (applying) throw new Error("A release is already being applied.");
  applying = true;
  try {
    const manifest = await readManifest(directory);
    if (manifest.dependencies !== initialManifest.dependencies || manifest.host !== initialManifest.host) {
      throw new Error("This release changes shared dependencies, the agent host or the supervisor. Start it after active turns finish.");
    }
    if (manifest.id === activeId) return { id: activeId };
    const path = staged.has(manifest.id)
      ? join(releases, manifest.id)
      : (await stageRelease(directory, releases, dependencies)).directory;
    let replacement: ProcessService | undefined;
    try {
      replacement = await startBackend(path, manifest.id);
      if (acceptance) await updateAcceptedSource(acceptance);
      try {
        await rememberRelease(manifest.id);
      } catch (error) {
        if (acceptance) {
          const undo = acceptance.previous === null
            ? ["update-ref", "-d", acceptedRef, acceptance.commit]
            : ["update-ref", acceptedRef, acceptance.previous, acceptance.commit];
          await runRequest(git(repository, undo));
        }
        throw error;
      }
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
        const { directory, acceptance } = Schema.decodeUnknownSync(ApplyRequest)(JSON.parse(Buffer.concat(body).toString()));
        return json(reply, 200, await apply(resolve(directory), acceptance));
      } catch (error) {
        return json(reply, 409, { message: error instanceof Error ? error.message : "Could not apply the release." });
      }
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

try {
  backend = await startBackend(initialDirectory, activeId);
  await rememberRelease(activeId);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(process.env.SVIPPER_PORT ?? "7410"), "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("No supervisor address.");
  origin = `http://127.0.0.1:${address.port}`;
  await writeFile(control, JSON.stringify({ origin, token }), { mode: 0o600 });
  console.log(`Svipper is ready at ${origin}`);
  await Effect.runPromise(Effect.promise(() => shutdown));
} finally {
  server.close();
  server.closeAllConnections();
  await Promise.allSettled([stopService(backend?.child), stopService(agent.child), ...retired]);
  await rm(control, { force: true });
}
