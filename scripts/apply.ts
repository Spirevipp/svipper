import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { Release, requestJson, runRequest } from "../src/shared/protocol.ts";

const state = process.env.SVIPPER_STATE_DIR ?? join(homedir(), ".local/state/svipper");
const control = JSON.parse(await readFile(join(state, "control.json"), "utf8"));
const result = await runRequest(requestJson(Release, control.origin + "/_svipper/apply", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${control.token}` },
  body: JSON.stringify({ directory: resolve(process.argv[2] ?? "dist") }),
}));
console.log(`Applied release ${result.id}.`);
