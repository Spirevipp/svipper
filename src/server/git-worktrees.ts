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

export const revision = (directory: string, ref: string) =>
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
    const worktree = yield* addWorktree(root, parent, id, base);
    return { repository: root, branch, base, worktree, accepted };
  });
}

export function addWorktree(repository: string, parent: string, id: string, base: string) {
  return Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => mkdir(parent, { recursive: true }),
      catch: () => new RequestError(500, "Could not create the worktree directory."),
    });
    const worktree = join(parent, id);
    yield* git(repository, ["worktree", "add", "-b", "codex/svipper-" + id, "--", worktree, base]);
    return worktree;
  });
}

export const currentHead = (directory: string) => revision(directory, "HEAD");

// An alternate index captures the entire review without changing the user's staging area.
const alternateIndex = Effect.gen(function* () {
  const temporary = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => mkdtemp(join(tmpdir(), "svipper-index-")), catch: () => new RequestError(500, "Could not prepare Git review.") }),
      (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  );
  return { env: { GIT_INDEX_FILE: join(temporary, "index"), GIT_LITERAL_PATHSPECS: "1" } };
});

export function reviewTree(directory: string) {
  return Effect.scoped(Effect.gen(function* () {
    const options = yield* alternateIndex;
    const head = yield* currentHead(directory);
    yield* git(directory, ["read-tree", head], options);
    const status = yield* git(directory, ["status", "--short", "--untracked-files=all"]);
    yield* git(directory, ["add", "-A", "--", "."], options);
    const tree = (yield* git(directory, ["write-tree"], options)).trim();
    const diff = yield* git(directory, ["diff", "--cached", "--no-ext-diff", "--no-textconv", head, "--"], options);
    const names = yield* git(directory, ["diff", "--cached", "--name-only", "--no-renames", "-z", head, "--"], options);
    return { status, diff, tree, head, files: names.split("\0").filter(Boolean) };
  }));
}

export function forkRevision(directory: string, reviewed: { head: string; tree: string; paths: readonly string[] }, title: string) {
  return Effect.scoped(Effect.gen(function* () {
    const snapshot = yield* reviewTree(directory);
    const paths = [...new Set(reviewed.paths)];
    if (snapshot.head !== reviewed.head || snapshot.tree !== reviewed.tree ||
        paths.some((path) => !snapshot.files.includes(path))) {
      return yield* Effect.fail(new RequestError(409, "The fork source changed. Review the changes again."));
    }
    if (!paths.length) return snapshot.head;
    if (paths.length === snapshot.files.length) return yield* commitReview(directory, snapshot.tree, snapshot.head, title);
    const options = yield* alternateIndex;
    yield* git(directory, ["read-tree", snapshot.head], options);
    yield* git(directory, ["restore", "--staged", "--source=" + snapshot.tree, "--pathspec-from-file=-", "--pathspec-file-nul"], {
      ...options, input: paths.join("\0") + "\0",
    });
    const tree = (yield* git(directory, ["write-tree"], options)).trim();
    return yield* commitReview(directory, tree, snapshot.head, title);
  }));
}

export const commitReview = (directory: string, tree: string, parent: string, message: string) =>
  git(directory, ["commit-tree", tree, "-p", parent], { input: message + "\n" }).pipe(Effect.map((output) => output.trim()));

export function advanceBranch(repository: string, ref: string, expected: string, commit: string) {
  return Effect.gen(function* () {
    const head = yield* revision(repository, ref);
    if (head === commit) return;
    if (head !== expected) return yield* Effect.fail(new RequestError(409, "The target branch changed. Check the integration again."));
    const worktrees = yield* git(repository, ["worktree", "list", "--porcelain", "-z"]);
    let checkout: string | undefined;
    for (const field of worktrees.split("\0")) {
      if (field.startsWith("worktree ")) checkout = field.slice(9);
      if (checkout && field === "branch " + ref) {
        const changes = yield* git(checkout, ["status", "--porcelain"]);
        if (changes || (yield* git(checkout, ["symbolic-ref", "HEAD"])).trim() !== ref || (yield* currentHead(checkout)) !== expected) {
          return yield* Effect.fail(new RequestError(409, "The target checkout changed. Check it before integrating."));
        }
        yield* git(checkout, ["merge", "--ff-only", "--no-edit", commit]);
        return;
      }
    }
    yield* git(repository, ["update-ref", ref, commit, expected]);
  });
}
