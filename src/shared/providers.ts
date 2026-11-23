import { Schema } from "effect";

export const ModelChoice = Schema.Struct({ provider: Schema.NonEmptyString, model: Schema.NonEmptyString });
export type ModelChoice = typeof ModelChoice.Type;
const Method = Schema.Struct({
  kind: Schema.Literals(["key", "oauth"]),
  id: Schema.String,
  label: Schema.String,
});
export const ProviderCatalog = Schema.Array(Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  connected: Schema.Boolean,
  methods: Schema.Array(Method),
}));
export type ProviderCatalog = typeof ProviderCatalog.Type;
export const Models = Schema.Array(Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  name: Schema.String,
}));
export type Models = typeof Models.Type;
export const Connection = Schema.Struct({ connected: Schema.Literal(true) });
export const KeyInput = Schema.Struct({ provider: Schema.NonEmptyString, key: Schema.NonEmptyString });
export const ConnectInput = Schema.Struct({ provider: Schema.NonEmptyString, method: Schema.NonEmptyString });
export const AttemptInput = Schema.Struct({
  provider: Schema.NonEmptyString,
  attempt: Schema.NonEmptyString,
  code: Schema.optionalKey(Schema.NonEmptyString),
});
export const Attempt = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  instructions: Schema.String,
  mode: Schema.Literals(["auto", "code"]),
  paste: Schema.Boolean,
});
export type Attempt = typeof Attempt.Type;
export const AttemptState = Schema.Struct({
  status: Schema.Literals(["pending", "complete", "failed", "expired", "cancelled"]),
});
export const ModelPreference = Schema.Struct({ selected: Schema.NullOr(ModelChoice) });
