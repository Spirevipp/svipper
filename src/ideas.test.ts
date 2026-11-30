import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { renderIdeaMarkdown } from "./idea-markdown"
import { IdeaError, type IdeaChange } from "./ideas-contract"
import { ideaFiles } from "./ideas"

const fixture = async (run: (root: string, index: string) => Promise<void>) => {
  const root = await mkdtemp(join(tmpdir(), "svipper-ideas-"))
  try {
    await run(root, join(root, "index.sqlite"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const proposal = {
  action: "create", title: "Make imports resumable", description: "Keep the last **verified checkpoint**.",
  createdBy: "Maya", assignee: "Noah", revises: null, related: [],
} satisfies IdeaChange

test("Ideas persist in Markdown, allocate per project, and keep closed records intact when revised", () => fixture(async (root, index) => {
  const files = ideaFiles(index)
  const product = join(root, "product")
  const hardware = join(root, "hardware")
  await Promise.all([mkdir(product), mkdir(hardware)])
  expect(await files.scan(product)).toEqual({ maxId: 0, ideas: [], issues: [] })

  const first = await files.change(product, proposal)
  expect(first).toMatchObject({ id: 1, file: "ideas/0001.md", status: "proposed", assignee: "Noah", createdBy: "Maya" })
  expect(first.descriptionHtml).toContain("<strong>verified checkpoint</strong>")
  expect((await files.change(hardware, proposal)).id).toBe(1)
  await expect(files.change(product, { ...proposal, revises: first.id })).rejects.toBeInstanceOf(IdeaError)

  const edit = {
    action: "edit", id: first.id, revision: first.revision, title: "Resume a paused import", description: "    checkpoint()",
    assignee: "Priya", status: "in_progress", related: [17],
  } satisfies IdeaChange
  const working = await files.change(product, edit)
  expect(working.file).toBe(first.file)
  expect(working.createdAt).toBe(first.createdAt)
  await expect(files.change(product, edit)).rejects.toThrow("changed on disk")

  const closed = await files.change(product, {
    action: "close", id: working.id, revision: working.revision, status: "implemented", closedBy: "Priya", outcome: "Added checkpointing.",
  })
  expect(closed).toMatchObject({ status: "implemented", closedBy: "Priya", closedAt: closed.updatedAt, description: edit.description, related: [17] })
  expect(closed.descriptionHtml).toContain("<pre><code>checkpoint()")
  const original = join(product, closed.file)
  const saved = await readFile(original, "utf8")
  expect(saved).toContain('status: "implemented"')
  await expect(files.change(product, { ...edit, revision: closed.revision })).rejects.toThrow("closed")

  const revision = await files.change(product, { ...proposal, revises: closed.id, related: [17] })
  expect(revision).toMatchObject({ id: 2, revises: 1, status: "proposed", related: [17] })
  expect(await readFile(original, "utf8")).toBe(saved)
  const board = await ideaFiles(index).scan(product)
  expect(board).toEqual({ maxId: 2, ideas: [revision, closed], issues: [] })

  await rm(index, { force: true })
  expect(await ideaFiles(index).scan(product)).toEqual(board)
}))

test("the Ideas index follows external edits, disappeared files, and number collisions", () => fixture(async (root, index) => {
  const files = ideaFiles(index)
  const first = await files.change(root, proposal)
  const original = join(root, first.file)
  expect((await files.scan(root)).ideas[0]?.title).toBe(proposal.title)
  {
    using db = new Database(index, { readonly: true })
    expect(db.query("SELECT file FROM idea_files_v1").get()).toEqual({ file: first.file })
  }
  const source = await readFile(original, "utf8")
  await writeFile(original, source.replace("Make imports resumable", "Recover imports safely"))
  expect((await files.scan(root)).ideas[0]?.title).toBe("Recover imports safely")
  await expect(files.change(root, {
    action: "close", id: first.id, revision: first.revision, status: "rejected", closedBy: "Maya", outcome: "",
  })).rejects.toThrow("changed on disk")

  const collision = join(root, "ideas/01-duplicate.md")
  await copyFile(original, collision)
  await writeFile(join(root, "ideas/0007.md"), "Missing front matter")
  await symlink(original, join(root, "ideas/0008.md"))
  const broken = await files.scan(root)
  expect(broken.ideas).toEqual([])
  expect(broken.issues.map(({ message }) => message)).toEqual([
    "Multiple files use Idea #0001.", "Expected YAML front matter between --- lines.", "Expected a regular Markdown file.",
  ])
  expect((await files.change(root, proposal)).id).toBe(9)
  await Promise.all([rm(collision), rm(original)])
  expect((await files.scan(root)).ideas.map(({ id }) => id)).toEqual([9])
}))

test("Idea Markdown renders formatting and limits executable or external content", () => {
  const preview = renderIdeaMarkdown([
    "## Plan", "", "- [ ] **Test** &amp; review", "", "<img src=x onerror=alert(1)>", "",
    "[Unsafe](javascript:alert%281%29)", "", "[PR](https://example.com/pull/1)", "", "![Diagram](https://example.com/diagram.png)",
    "", "`<script>`", "", "~~~html", "<script>alert(1)</script>", "~~~",
  ].join("\n"))
  expect(preview).toContain("<h4>Plan</h4>")
  expect(preview).toContain("<strong>Test</strong> &amp; review")
  expect(preview).toContain('href="https://example.com/pull/1"')
  expect(preview).toContain("&lt;script&gt;")
  expect(preview).not.toMatch(/<(?:script|img)|href="javascript:|diagram\.png/u)
})

test("different instances cannot overwrite the same Idea revision", () => fixture(async (root, index) => {
  const files = ideaFiles(index)
  const another = ideaFiles(join(root, "another-index.sqlite"))
  const first = await files.change(root, proposal)
  const edit = {
    action: "edit", id: first.id, revision: first.revision, description: first.description, assignee: null,
    status: "in_progress", related: [],
  } as const
  const results = await Promise.allSettled([
    files.change(root, { ...edit, title: "Edit from one instance" }),
    another.change(root, { ...edit, title: "Edit from another instance" }),
  ])
  const saved = results.filter((result) => result.status === "fulfilled")
  expect(saved).toHaveLength(1)
  expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(IdeaError)
  expect((await files.scan(root)).ideas).toEqual(saved.map((result) => result.value))
}))

test("configured folders isolate numbered files and report their real file references", () => fixture(async (root, index) => {
  const files = ideaFiles(index)
  const project = join(root, "project")
  const nested = join(project, "docs", "proposals")
  const outside = join(root, "local-ideas")
  await mkdir(project)

  const original = await files.change(project, proposal)
  const custom = await files.change(project, { ...proposal, title: "Nested board" }, nested)
  const external = await files.change(project, { ...proposal, title: "External board" }, outside)

  expect(custom.file).toBe(join("docs", "proposals", "0001.md"))
  expect(external.file).toBe(join(outside, "0001.md"))
  expect(await readFile(join(project, custom.file), "utf8")).toContain("Nested board")
  expect(await readFile(external.file, "utf8")).toContain("External board")
  expect((await files.scan(project, nested)).ideas).toEqual([custom])
  expect((await files.scan(project, outside)).ideas).toEqual([external])
  expect((await files.scan(project)).ideas).toEqual([original])
}))
