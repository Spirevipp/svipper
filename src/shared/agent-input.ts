import { Schema } from "effect";

const FiniteNumber = Schema.Number.check(Schema.isFinite());
const Value = Schema.Union([Schema.String, FiniteNumber, Schema.Boolean, Schema.Array(Schema.String)]);
const Answer = Schema.Record(Schema.String, Value);
export type FormValue = typeof Value.Type;
export type FormAnswer = typeof Answer.Type;

const details = {
  key: Schema.String,
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
};
const field = {
  ...details,
  required: Schema.optionalKey(Schema.Boolean),
  hidden: Schema.optionalKey(Schema.Boolean),
  when: Schema.optionalKey(Schema.Array(Schema.Struct({
    key: Schema.String,
    op: Schema.Literals(["eq", "neq"]),
    value: Schema.Union([Schema.String, FiniteNumber, Schema.Boolean]),
  }))),
};
const options = Schema.Array(Schema.Struct({
  value: Schema.String, label: Schema.String, description: Schema.optionalKey(Schema.String),
}));
const Field = Schema.Union([
  Schema.Struct({
    ...field, type: Schema.Literal("string"), format: Schema.optionalKey(Schema.Literals(["email", "uri", "date", "date-time"])),
    minLength: Schema.optionalKey(Schema.Number), maxLength: Schema.optionalKey(Schema.Number),
    pattern: Schema.optionalKey(Schema.String), placeholder: Schema.optionalKey(Schema.String),
    default: Schema.optionalKey(Schema.String), options: Schema.optionalKey(options), custom: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    ...field, type: Schema.Literals(["number", "integer"]), default: Schema.optionalKey(FiniteNumber),
    minimum: Schema.optionalKey(FiniteNumber), maximum: Schema.optionalKey(FiniteNumber),
  }),
  Schema.Struct({ ...field, type: Schema.Literal("boolean"), default: Schema.optionalKey(Schema.Boolean) }),
  Schema.Struct({
    ...field, type: Schema.Literal("multiselect"), options, default: Schema.optionalKey(Schema.Array(Schema.String)),
    minItems: Schema.optionalKey(Schema.Number), maxItems: Schema.optionalKey(Schema.Number), custom: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ ...details, type: Schema.Literal("external"), url: Schema.String }),
]);
export type FormField = typeof Field.Type;

const requestFields = { id: Schema.String };
const FormRequest = Schema.Struct({ ...requestFields, kind: Schema.Literal("form"), title: Schema.String, fields: Schema.Array(Field) });
const PermissionRequest = Schema.Struct({
  ...requestFields, kind: Schema.Literal("permission"), action: Schema.String,
  resources: Schema.Array(Schema.String), message: Schema.optionalKey(Schema.String),
});
export type InputRequest = typeof FormRequest.Type | typeof PermissionRequest.Type;

const delivery = {
  state: Schema.Literals(["open", "queued", "sending"]),
  error: Schema.optionalKey(Schema.String),
};
export const AgentInputs = Schema.Array(Schema.Union([
  Schema.Struct({ ...FormRequest.fields, ...delivery }),
  Schema.Struct({ ...PermissionRequest.fields, ...delivery }),
]));
export type AgentInput = typeof AgentInputs.Type[number];

const replyFields = { id: Schema.NonEmptyString, runId: Schema.NonEmptyString };
export const InputReply = Schema.Union([
  Schema.Struct({ ...replyFields, kind: Schema.Literal("form"), answer: Answer }),
  Schema.Struct({ ...replyFields, kind: Schema.Literal("dismiss") }),
  Schema.Struct({ ...replyFields, kind: Schema.Literal("permission"), decision: Schema.Literals(["once", "reject"]) }),
]);
export type InputReply = typeof InputReply.Type;
export const ReplyAccepted = Schema.Struct({ accepted: Schema.Literal(true) });
