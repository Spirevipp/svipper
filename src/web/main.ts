import { Effect, Schema } from "effect"
import { HttpApiClient } from "effect/http-api"
import { Command, Http, type Runtime, type Update } from "foldkit"
import type { Document, HtmlBuilder } from "foldkit/html"
import { defineMessageUnion } from "foldkit/message"

import { Api, DatabaseStatus } from "../api"

export const Model = Schema.Struct({
  status: Schema.Union([
    Schema.TaggedStruct("Checking", {}),
    Schema.TaggedStruct("Connected", { database: DatabaseStatus }),
    Schema.TaggedStruct("Unavailable", {}),
  ]),
})
type Model = typeof Model.Type

export const Message = defineMessageUnion({
  ClickedCheckAgain: {},
  ReceivedDatabaseStatus: { database: DatabaseStatus },
  FailedDatabaseCheck: {},
})
type Message = typeof Message.Type

const CheckDatabase = Command.define("CheckDatabase", {
  messages: [Message.ReceivedDatabaseStatus, Message.FailedDatabaseCheck],
  execute: Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const database = yield* client.system.status()
    return Message.ReceivedDatabaseStatus({ database })
  }).pipe(
    Effect.timeout("5 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedDatabaseCheck())),
    Effect.provide(Http.layer),
  ),
})

export const init: Runtime.ApplicationInit<Model, Message> = () => ({
  model: { status: { _tag: "Checking" } },
  commands: [CheckDatabase()],
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedCheckAgain: () => model.status._tag === "Checking"
      ? { model }
      : { model: { status: { _tag: "Checking" } }, commands: [CheckDatabase()] },
    ReceivedDatabaseStatus: ({ database }) => ({ model: { status: { _tag: "Connected", database } } }),
    FailedDatabaseCheck: () => ({ model: { status: { _tag: "Unavailable" } } }),
  })

const statusText = (status: Model["status"]) => {
  switch (status._tag) {
    case "Checking":
      return "Checking SQLite connection…"
    case "Connected":
      return `Connected to SQLite ${status.database.version}`
    case "Unavailable":
      return "Could not verify the SQLite connection."
  }
}

export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: "Svipper",
  body: h.main([], [
    h.h1([], ["Svipper"]),
    h.p([h.Role("status")], [statusText(model.status)]),
    h.button(
      [
        h.Type("button"),
        h.Disabled(model.status._tag === "Checking"),
        h.OnClick(Message.ClickedCheckAgain()),
      ],
      ["Check again"],
    ),
  ]),
})
