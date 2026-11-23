import Fastify from "fastify";

export function makeServer() {
  const server = Fastify({ logger: false, bodyLimit: 256 * 1024 });
  server.setErrorHandler((error, _request, reply) => {
    const issue = error instanceof Error ? error : new Error("The request failed.");
    const candidate = "statusCode" in issue && typeof issue.statusCode === "number" ? issue.statusCode : 500;
    if (candidate >= 500) console.error(issue);
    return reply.code(candidate).send({ message: candidate === 500 ? "The service failed." : issue.message });
  });
  return server;
}

export function cursor(input: string | undefined) {
  const value = Number(input ?? 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function ready(port: string) {
  process.send?.({ port: Number(new URL(port).port) });
}

export async function shutdownSignal() {
  await new Promise<void>((resolve) => {
    const done = () => {
      process.off("SIGTERM", done);
      process.off("SIGINT", done);
      resolve();
    };
    process.on("SIGTERM", done);
    process.on("SIGINT", done);
  });
}
