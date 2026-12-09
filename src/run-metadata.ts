import { Effect, FileSystem, Path, Schema } from "effect"

import { Database, mapStorageError } from "./db"
import { claimMetadata, finishMetadata, readMetadataInput, releaseMetadata, temporaryTitle, type MetadataInput, type MetadataOutput } from "./metadata-store"
import { hasOpenCodeModel, OpenCodeHost } from "./opencode-host"
import { OpenCodeDefaultsStore, OpenCodeError, ProviderSettingsStore } from "./services"

const line = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max), Schema.isPattern(/^[^\r\n]+$/u))
const title = { new_task: line(80), task_title: line(80), chat_title: line(48), improve_title: line(110) }
const formats = {
  new_task: Schema.Struct({ title: title.new_task, description: line(320) }),
  task_title: Schema.Struct({ title: title.task_title }),
  chat_title: Schema.Struct({ title: title.chat_title }),
  improve_title: Schema.Struct({ title: title.improve_title }),
  task_summary: Schema.Struct({ summary: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(1800)) }),
}
const titleLengths = { new_task: 80, task_title: 80, chat_title: 48, improve_title: 110 }

const fallback = (input: MetadataInput, regeneration: boolean): MetadataOutput => {
  if (input.kind === "task_summary") return { summary: input.fallbackText }
  if (regeneration || input.fallbackText === undefined) return {}
  return { title: temporaryTitle(input.fallbackText, titleLengths[input.kind]) }
}

const generate = (root: string, { kind, data }: MetadataInput) => Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const read = (name: string) => fs.readFileString(path.join(root, "prompts", name))
  const fragments = [
    "fragments/metadata-input.md",
    ...(kind === "task_summary" ? [] : ["fragments/title-style.md"]),
    `metadata/${kind.replaceAll("_", "-")}.md`,
  ]
  const instructions = yield* Effect.all(fragments.map(read), { concurrency: "unbounded" })
  const defaults = yield* OpenCodeDefaultsStore
  const providers = yield* ProviderSettingsStore
  const host = yield* OpenCodeHost
  // OpenCode starts background services on first use. Keep the host alive between metadata jobs.
  const client = yield* host.shared(root)
  yield* client.ready
  const { defaults: saved, pipelineModels } = yield* defaults.modelSettings
  const selection = pipelineModels.find(({ job }) => job === kind)?.model
  const model = selection ?? saved.pipelineModel ?? saved.model ?? (yield* client.defaultModel)
  if (model === null || (yield* providers.disabled).includes(model.providerID)
    || !hasOpenCodeModel(yield* client.models, model)) {
    return yield* new OpenCodeError({ cause: "No enabled metadata model is available" })
  }
  const raw = yield* client.generateText(
    [...instructions.map((text) => text.trim()), "Input JSON", JSON.stringify(data)].join("\n\n"), model,
  )
  const json = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, "")
  return yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(formats[kind] as Schema.Codec<MetadataOutput, unknown>),
  )(json)
}).pipe(Effect.timeout("18 seconds"))

export const processNextMetadata = (root: string, scope: "tasks" | "improve") => Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
  const db = yield* Database
  const job = yield* mapStorageError(claimMetadata(db, scope))
  if (job === undefined) return false
  const input = yield* mapStorageError(readMetadataInput(db, job))
  const output = input === undefined ? {} : yield* restore(generate(root, input)).pipe(
    Effect.catch(() => Effect.succeed(fallback(input, job.regeneration))),
    Effect.onInterrupt(() => mapStorageError(releaseMetadata(db, job)).pipe(Effect.ignore)),
  )
  yield* mapStorageError(finishMetadata(db, job, input, output))
  return true
}))

export const runMetadataWorker = (root: string, scope: "tasks" | "improve") => processNextMetadata(root, scope).pipe(
  Effect.matchEffect({
    onFailure: () => Effect.logWarning("Could not process Svipper metadata").pipe(Effect.andThen(Effect.sleep("500 millis"))),
    onSuccess: (worked) => worked ? Effect.void : Effect.sleep("500 millis"),
  }),
  Effect.forever,
)
