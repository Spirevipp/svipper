import { Schema } from "effect";

export const CandidateDecisionInput = Schema.Struct({
  chosen: Schema.NonEmptyString,
  passedOver: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
});
export type CandidateDecisionInput = typeof CandidateDecisionInput.Type;
export const CandidateDecision = Schema.Struct({
  ...CandidateDecisionInput.fields,
  recordedAt: Schema.String,
});
export type CandidateDecision = typeof CandidateDecision.Type;
export const Selection = Schema.Struct({ decision: Schema.NullOr(CandidateDecision) });

export const CandidatePreview = Schema.Struct({ url: Schema.String, revision: Schema.String });
export type CandidatePreview = typeof CandidatePreview.Type;
export const PreviewState = Schema.Struct({ preview: Schema.NullOr(CandidatePreview) });
