import { Integration, OpenCode } from "@opencode/sdk/effect";
import { Effect } from "effect";
import type { FastifyInstance } from "fastify";
import { parse, RequestError, runRequest } from "../shared/protocol.ts";
import { AttemptInput, ConnectInput, KeyInput, ModelChoice } from "../shared/providers.ts";

const usableMethod = (method: Integration.Method) =>
  (method.type === "key" || method.type === "oauth") && !method.form?.some((field) => field.type === "external" || field.required);

function safeAuthorizationUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new RequestError(502, "The provider returned an unsupported authorization link.");
  }
  return url.toString();
}

export function registerProviderConnections(server: FastifyInstance, sdk: OpenCode.Interface, directory: string) {
  const location = { directory };
  const tools = sdk.integration;
  let initialized = false;
  const providerFailure = (message: string) => Effect.mapError(() => new RequestError(502, message));
  const discover = tools.list({ location }).pipe(providerFailure("OpenCode could not load the provider catalog."));
  function findProvider(id: string) {
    return Effect.gen(function* () {
      const { data } = yield* discover;
      const provider = data.find((candidate) => candidate.id === id);
      if (!provider) return yield* Effect.fail(new RequestError(404, "Provider is unavailable."));
      return provider;
    });
  }

  server.get("/providers", () => runRequest(Effect.gen(function* () {
    yield* sdk.location.get({ location }).pipe(providerFailure("OpenCode could not initialize the repository."));
    let catalog = yield* discover;
    if (!initialized) {
      // The model catalog can advertise key entry before the built-in sign-in plugin is ready.
      for (let attempt = 0; attempt < 15; attempt++) {
        const openai = catalog.data.find((provider) => provider.id === "openai");
        if (catalog.data.length && (!openai || openai.methods.some((method) => method.type === "oauth"))) break;
        yield* Effect.sleep("200 millis");
        catalog = yield* discover;
      }
      initialized = true;
    }
    return catalog.data.flatMap((provider) => {
      const methods = provider.methods.flatMap((method) => {
        if (!usableMethod(method)) return [];
        if (method.type === "key") return [{ kind: "key", id: "key", label: method.label ?? "API key" }];
        if (method.type === "oauth") return [{ kind: "oauth", id: method.id, label: method.label }];
        return [];
      });
      const connected = provider.connections.some((connection) => !connection.status);
      return connected || methods.length ? [{ id: provider.id, name: provider.name, connected, methods }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name));
  })));

  server.get<{ Querystring: { provider?: string } }>("/providers/models", ({ query }) =>
    runRequest(Effect.gen(function* () {
      if (!query.provider) return yield* Effect.fail(new RequestError(400, "Select a provider."));
      const integration = yield* findProvider(query.provider);
      const providers = yield* sdk.provider.list({ location }).pipe(providerFailure("OpenCode could not load providers."));
      const available = new Set(providers.data.filter((provider) =>
        (provider.integrationID ?? provider.id) === integration.id && provider.activation !== "disabled").map((provider) => provider.id));
      const models = yield* sdk.model.list({ location, types: ["chat"] }).pipe(providerFailure("OpenCode could not load models."));
      return models.data.filter((model) => available.has(model.providerID) && model.enabled)
        .map((model) => ({ provider: model.providerID, model: model.id, name: model.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    })));

  server.post("/providers/model/check", ({ body }) => runRequest(Effect.gen(function* () {
    const choice = yield* parse(ModelChoice, body);
    const models = yield* sdk.model.list({ location, types: ["chat"] }).pipe(providerFailure("OpenCode could not verify the model."));
    if (!models.data.some((model) => model.providerID === choice.provider && model.id === choice.model && model.enabled)) {
      return yield* Effect.fail(new RequestError(400, "This model is unavailable."));
    }
    return choice;
  })));

  server.post("/providers/key", ({ body }) => runRequest(Effect.gen(function* () {
    const input = yield* parse(KeyInput, body);
    const provider = yield* findProvider(input.provider);
    if (!provider.methods.some((method) => method.type === "key" && usableMethod(method))) {
      return yield* Effect.fail(new RequestError(400, "This provider requires a different connection method."));
    }
    yield* tools.connect.key({ location, integrationID: provider.id, key: input.key })
      .pipe(providerFailure("OpenCode could not save the API key."));
    return { connected: true };
  })));

  server.post("/providers/oauth", ({ body }) => runRequest(Effect.gen(function* () {
    const input = yield* parse(ConnectInput, body);
    const provider = yield* findProvider(input.provider);
    const method = provider.methods.find((method) => method.type === "oauth" && method.id === input.method && usableMethod(method));
    if (!method || method.type !== "oauth") return yield* Effect.fail(new RequestError(400, "This sign-in method is unavailable."));
    const { data } = yield* tools.oauth.connect({ location, integrationID: provider.id, methodID: method.id })
      .pipe(providerFailure("OpenCode could not start provider sign-in."));
    return {
      id: data.attemptID,
      url: safeAuthorizationUrl(data.url),
      instructions: data.instructions,
      mode: data.mode,
      paste: data.paste === true,
    };
  })));

  const attempt = (body: unknown) => parse(AttemptInput, body).pipe(Effect.map((input) => ({
    location, integrationID: Integration.ID.make(input.provider),
    attemptID: Integration.AttemptID.make(input.attempt), code: input.code,
  })));
  server.post("/providers/oauth/status", ({ body }) => runRequest(Effect.gen(function* () {
    const input = yield* attempt(body);
    const { data } = yield* tools.oauth.status(input).pipe(providerFailure("OpenCode could not read the sign-in status."));
    return { status: data.status };
  })));
  server.post("/providers/oauth/complete", ({ body }) => runRequest(Effect.gen(function* () {
    const input = yield* attempt(body);
    yield* tools.oauth.complete(input).pipe(providerFailure("OpenCode could not complete sign-in."));
    const { data } = yield* tools.oauth.status(input).pipe(providerFailure("OpenCode could not verify sign-in."));
    return { status: data.status };
  })));
  server.post("/providers/oauth/cancel", ({ body }) => runRequest(Effect.gen(function* () {
    const input = yield* attempt(body);
    yield* tools.oauth.cancel(input).pipe(providerFailure("OpenCode could not cancel sign-in."));
    return { status: "cancelled" };
  })));
}
