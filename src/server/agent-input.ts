import { type OpenCode, type OpenCodeEvent, Permission, Session } from "@opencode/sdk/effect";
import { Effect, Queue } from "effect";
import { type AgentInput, type InputReply, type InputRequest } from "../shared/agent-input.ts";
import { RequestError, type Run } from "../shared/protocol.ts";
import type { agentStore } from "./agent-store.ts";

type FormID = Parameters<OpenCode.Interface["sessions"]["form"]["reply"]>[0]["formID"];
type Pending = {
  request: Extract<InputRequest, { kind: "permission" }> | (Extract<InputRequest, { kind: "form" }> & { id: FormID });
  tool: string | undefined;
  error?: string;
};
type Turn = {
  streamed: boolean;
  tools: Map<string, string | undefined>;
  inputs: Map<string, Pending>;
  stopping: boolean;
};
type Delivery = { run: Run; reply: InputReply; sending: boolean };

function toolKey(message: string, call: string) {
  return JSON.stringify([message, call]);
}

function formTool(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || !("tool" in metadata)) return;
  const { tool } = metadata;
  if (tool && typeof tool === "object" && "id" in tool && typeof tool.id === "string"
      && "messageID" in tool && typeof tool.messageID === "string") {
    return toolKey(tool.messageID, tool.id);
  }
}

export const agentInputs = Effect.fn("Svipper.agentInputs")(function* (
  database: ReturnType<typeof agentStore>,
  sdk: OpenCode.Interface,
  slotChanged: () => void,
) {
  // Requests and their replies belong to the lifetime of the embedded SDK instance.
  const turns = new Map<string, Turn>();
  const deliveries = new Map<string, Delivery>();
  const wake = yield* Queue.sliding<void>(1);
  const signal = () => { Queue.offerUnsafe(wake, undefined); };
  let closing = false;

  function reconsider(run: Run, turn: Turn) {
    if (run.status !== "running" || !turn.streamed || !turn.tools.size || turn.stopping || deliveries.get(run.id)?.sending) return;
    const blocked = new Set([...turn.inputs.values()].map((input) => input.tool));
    // The provider can stream while tools run. Code Mode can also run several
    // nested tools under one call ID, so one nested request cannot park that call.
    if ([...turn.tools].every(([key, name]) => name !== undefined && name !== "execute" && blocked.has(key))) {
      database.status(run, "waiting");
      signal();
      slotChanged();
    }
  }

  function settle(run: Run, turn: Turn, id: string) {
    turn.inputs.delete(id);
    const delivery = deliveries.get(run.id);
    if (delivery?.reply.id === id && !delivery.sending) {
      deliveries.delete(run.id);
      slotChanged();
    }
  }

  function observe(run: Run, event: OpenCodeEvent) {
    let turn = turns.get(run.id);
    if (!turn) {
      turn = { streamed: false, tools: new Map(), inputs: new Map(), stopping: false };
      turns.set(run.id, turn);
    }
    switch (event.type) {
      case "session.step.started":
        turn.streamed = false;
        break;
      case "session.step.streamed":
        turn.streamed = true;
        break;
      case "session.tool.input.started":
        turn.tools.set(toolKey(event.data.assistantMessageID, event.data.id), event.data.name);
        break;
      case "session.tool.called": {
        const key = toolKey(event.data.assistantMessageID, event.data.id);
        if (event.data.executed) turn.tools.delete(key);
        else if (!turn.tools.has(key)) turn.tools.set(key, undefined);
        break;
      }
      case "session.tool.success":
      case "session.tool.failed":
        turn.tools.delete(toolKey(event.data.assistantMessageID, event.data.id));
        break;
      case "form.created": {
        const { id, title, fields, metadata } = event.data.form;
        turn.inputs.set(id, { request: { id, kind: "form", title, fields }, tool: formTool(metadata) });
        break;
      }
      case "permission.asked": {
        const { id, action, resources, message, source } = event.data;
        turn.inputs.set(id, {
          request: { id, kind: "permission", action, resources, ...(message === undefined ? {} : { message }) },
          tool: source && toolKey(source.messageID, source.id),
        });
        break;
      }
      case "form.replied":
      case "form.cancelled":
        settle(run, turn, event.data.id);
        break;
      case "permission.replied":
        settle(run, turn, event.data.requestID);
        break;
    }
    reconsider(run, turn);
  }

  function deliveryReady() {
    if (closing) return;
    for (const delivery of deliveries.values()) {
      const { run, reply } = delivery;
      const turn = turns.get(run.id);
      const current = database.current(run.workItemId);
      if (!delivery.sending && turn && !turn.stopping && turn.inputs.has(reply.id)
          && current?.id === run.id
          && (current.status === "running" || current.status === "waiting" && database.hasCapacity())) return delivery;
    }
  }

  function send(sessionID: Session.ID, request: Pending["request"], reply: InputReply): Effect.Effect<void, unknown> {
    if (reply.kind === "permission") {
      return sdk.permission.reply({ sessionID, requestID: Permission.ID.make(reply.id), decision: reply.decision });
    }
    if (request.kind !== "form") return Effect.die(new Error("A form reply must match a form request."));
    if (reply.kind === "dismiss") return sdk.sessions.form.cancel({ sessionID, formID: request.id });
    return sdk.sessions.form.reply({ sessionID, formID: request.id, answer: reply.answer });
  }

  const dispatch = Effect.gen(function* () {
    const delivery = deliveryReady();
    if (!delivery) return;
    const { run, reply } = delivery;
    const turn = turns.get(run.id)!;
    const current = database.current(run.workItemId);
    const session = database.session(run.workItemId);
    if (!current || current.id !== run.id || !session) {
      deliveries.delete(run.id);
      signal();
      return;
    }
    if (current.status === "waiting" && !database.resume(current)) return;
    delivery.sending = true;
    const sessionID = Session.ID.make(session);
    const pending = turn.inputs.get(reply.id)!;
    const result = yield* Effect.result(send(sessionID, pending.request, reply));
    if (result._tag === "Success") turn.inputs.delete(reply.id);
    else if (turn.inputs.has(reply.id)) {
      const reason = result.failure;
      pending.error = reason && typeof reason === "object" && "_tag" in reason && reason._tag === "FormInvalidAnswerError"
        && "message" in reason && typeof reason.message === "string"
        ? reason.message
        : "OpenCode could not accept the reply. Check your answer and try again.";
    }
    deliveries.delete(run.id);
    const after = database.current(run.workItemId);
    if (after?.id === run.id) reconsider(after, turn);
    signal();
    slotChanged();
  });
  const worker = yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(dispatch))));

  return {
    observe,
    worker,
    close: () => { closing = true; },
    capacityChanged: signal,
    hasReadyReply: () => !!deliveryReady(),
    snapshot(run: Run | null): AgentInput[] {
      if (!run) return [];
      const turn = turns.get(run.id);
      if (!turn || turn.stopping) return [];
      const delivery = deliveries.get(run.id);
      return [...turn.inputs.values()].map(({ request, error }) => ({
        ...request,
        state: delivery?.reply.id === request.id ? delivery.sending ? "sending" : "queued" : "open",
        ...(error === undefined ? {} : { error }),
      }));
    },
    enqueue(item: string, reply: InputReply) {
      const run = database.current(item);
      const turn = turns.get(reply.runId);
      const pending = turn?.inputs.get(reply.id);
      if (!run || run.id !== reply.runId || !turn || turn.stopping || !pending
          || (reply.kind === "permission") !== (pending.request.kind === "permission")) {
        throw new RequestError(409, "This input request is no longer available in this Work Item.");
      }
      if (deliveries.has(run.id)) throw new RequestError(409, "A reply for this Work Item is already pending.");
      delete pending.error;
      deliveries.set(run.id, { run, reply, sending: false });
      signal();
    },
    stopping(run: Run) {
      return turns.get(run.id)?.stopping ?? false;
    },
    stop(run: Run, stopping: boolean) {
      const turn = turns.get(run.id);
      if (!turn) return;
      turn.stopping = stopping;
      if (!stopping) {
        reconsider(run, turn);
        signal();
      }
    },
    finish(run: Run) {
      turns.delete(run.id);
      deliveries.delete(run.id);
      signal();
    },
  };
});
