import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { RequestError } from "../shared/protocol.ts";

const exec = promisify(execFile);
export const acceptedRef = "refs/svipper/accepted";

export const git = (directory: string, args: string[], options?: { env?: NodeJS.ProcessEnv; input?: string }) =>
  Effect.tryPromise({
    try: async (signal) => {
      const execution = exec("git", ["-C", directory, ...args], {
        signal, maxBuffer: 4_000_000, env: { ...process.env, ...options?.env },
      });
      if (options?.input !== undefined) execution.child.stdin?.end(options.input);
      return (await execution).stdout;
    },
    catch: () => new RequestError(409, "Git could not complete this operation. Check the repository and its changes."),
  });

export const repositoryRoot = (directory: string) => Effect.gen(function* () {
  if (!isAbsolute(directory)) return yield* Effect.fail(new RequestError(400, "Enter an absolute Git repository path."));
  const root = yield* git(directory, ["rev-parse", "--show-toplevel"]);
  return yield* Effect.tryPromise({
    try: () => realpath(root.trimEnd()),
    catch: () => new RequestError(400, "The Git checkout is unavailable."),
  });
});

const revision = (directory: string, ref: string) =>
  git(directory, ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).pipe(Effect.map((value) => value.trim()));

export function repositoryBranches(directory: string, ownRepository?: string) {
  return Effect.gen(function* () {
    const root = yield* repositoryRoot(directory);
    const lines = yield* git(root, ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"]);
    const branches = lines.trim().split("\n").filter(Boolean);
    const head = (yield* git(root, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    const accepted = root === ownRepository
      ? yield* revision(root, acceptedRef).pipe(Effect.orElseSucceed(() => null))
      : null;
    if (accepted) branches.unshift(acceptedRef);
    return { root, branches, defaultBranch: accepted ? acceptedRef : branches.includes(head) ? head : branches[0] ?? null, accepted };
  });
}

export function createWorktree(directory: string, branch: string, parent: string, id: string, ownRepository: string) {
  return Effect.gen(function* () {
    const { root, branches, accepted } = yield* repositoryBranches(directory, ownRepository);
    if (!branches.includes(branch)) return yield* Effect.fail(new RequestError(400, "Choose a local branch or the accepted Svipper revision."));
    const base = branch === acceptedRef && accepted ? accepted : yield* revision(root, "refs/heads/" + branch);
    yield* Effect.tryPromise({
      try: () => mkdir(parent, { recursive: true }),
      catch: () => new RequestError(500, "Could not create the worktree directory."),
    });
    const worktree = join(parent, id);
    yield* git(root, ["worktree", "add", "-b", "codex/svipper-" + id, "--", worktree, base]);
    return { repository: root, branch, base, worktree, accepted };
  });
}

export const currentHead = (directory: string) => revision(directory, "HEAD");

// An alternate index captures the entire review without changing the user's staging area.
export function reviewTree(directory: string) {
  return Effect.scoped(Effect.gen(function* () {
    const temporary = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => mkdtemp(join(tmpdir(), "svipper-index-")), catch: () => new RequestError(500, "Could not prepare Git review.") }),
      (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
    );
    const options = { env: { GIT_INDEX_FILE: join(temporary, "index") } };
    yield* git(directory, ["read-tree", "HEAD"], options);
    const status = yield* git(directory, ["status", "--short", "--untracked-files=all"]);
    yield* git(directory, ["add", "-A", "--", "."], options);
    const tree = (yield* git(directory, ["write-tree"], options)).trim();
    const diff = yield* git(directory, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "HEAD", "--"], options);
    return { status, diff, tree };
  }));
}

export const commitReview = (directory: string, tree: string, parent: string, message: string) =>
  git(directory, ["commit-tree", tree, "-p", parent], { input: message + "\n" }).pipe(Effect.map((output) => output.trim()));
