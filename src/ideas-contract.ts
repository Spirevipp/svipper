import { Schema } from "effect"

export const defaultIdeasDir = "ideas"

export const IdeaId = Schema.Int.check(Schema.isGreaterThan(0))
export const IdeaOpenStatus = Schema.Literals(["proposed", "in_progress"])
export const IdeaClosedStatus = Schema.Literals(["implemented", "rejected", "superseded"])
export const IdeaStatus = Schema.Literals([...IdeaOpenStatus.literals, ...IdeaClosedStatus.literals])
export type IdeaStatus = typeof IdeaStatus.Type
export const isClosedIdea = (status: IdeaStatus) => Schema.is(IdeaClosedStatus)(status)

const IdeaPerson = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(100), Schema.isPattern(/^[^\r\n]+$/u))
const IdeaTitle = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(160), Schema.isPattern(/^[^\r\n]+$/u))
export const IdeaDescriptionLimit = 10_000
export const IdeaOutcomeLimit = 2_000
const IdeaDescription = Schema.String.check(Schema.isMaxLength(IdeaDescriptionLimit))
const IdeaOutcome = Schema.Trim.check(Schema.isMaxLength(IdeaOutcomeLimit))
const IdeaDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u),
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value))),
)
const IdeaRevision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u))
const ideaEditableFields = {
  title: IdeaTitle, description: IdeaDescription, assignee: Schema.NullOr(IdeaPerson),
  related: Schema.Array(IdeaId).check(Schema.isMaxLength(100)),
}
export const IdeaDetails = Schema.Struct(ideaEditableFields)
export const IdeaMetadata = Schema.Struct({
  title: IdeaTitle, assignee: ideaEditableFields.assignee, related: ideaEditableFields.related,
  status: IdeaStatus, createdBy: IdeaPerson, createdAt: IdeaDate, updatedAt: IdeaDate,
  closedAt: Schema.NullOr(IdeaDate), closedBy: Schema.NullOr(IdeaPerson), outcome: IdeaOutcome,
  revises: Schema.NullOr(IdeaId),
})
export type IdeaMetadata = typeof IdeaMetadata.Type

export const Idea = Schema.Struct({
  ...IdeaMetadata.fields, id: IdeaId, description: IdeaDescription, descriptionHtml: Schema.String,
  file: Schema.String, revision: IdeaRevision,
})
export type Idea = typeof Idea.Type

export const IdeaIssue = Schema.Struct({ file: Schema.String, message: Schema.String })
export type IdeaIssue = typeof IdeaIssue.Type

const currentIdeaFields = { id: IdeaId, revision: IdeaRevision }
export const IdeaChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("create"), ...ideaEditableFields,
    createdBy: IdeaPerson, revises: Schema.NullOr(IdeaId),
  }),
  Schema.Struct({ action: Schema.Literal("edit"), ...currentIdeaFields, ...ideaEditableFields, status: IdeaOpenStatus }),
  Schema.Struct({
    action: Schema.Literal("close"), ...currentIdeaFields, status: IdeaClosedStatus, closedBy: IdeaPerson, outcome: IdeaOutcome,
  }),
])
export type IdeaChange = typeof IdeaChange.Type

export class IdeaError extends Schema.TaggedError<IdeaError>()("IdeaError", {
  message: Schema.String,
}, { httpApiStatus: 409 }) {}

export const ideaNumber = (id: number) => String(id).padStart(4, "0")
