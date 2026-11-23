export function jsonBody(value: unknown): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) };
}

export const describeError = (error: unknown) =>
  error instanceof Error ? error.message : "The request failed.";
