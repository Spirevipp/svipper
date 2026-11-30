import { createHash } from "node:crypto"
import { constants, type BigIntStats } from "node:fs"
import { link, lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises"
import { basename, join, relative, sep } from "node:path"
import { Schema } from "effect"

import { IdeaDescriptionLimit, IdeaError, IdeaMetadata, defaultIdeasDir, ideaNumber, isClosedIdea, type Idea, type IdeaChange, type IdeaIssue } from "./ideas-contract"
import { renderIdeaMarkdown } from "./idea-markdown"
import { ideasIndex, type CacheEntry, type IndexedIdea } from "./ideas-index"

const fileSizeLimit = 120_000
const decodeMetadata = Schema.decodeUnknownSync(IdeaMetadata)
const lockName = ".svipper-write-lock"
const numberedFile = /^(\d+)(?:[-_][^/]+)?\.md$/iu

const isFsError = (error: unknown, code: string) => error instanceof Error && "code" in error && error.code === code

const directoryExists = async (directory: string) => {
  const info = await lstat(directory).catch((error: unknown) => {
    if (!isFsError(error, "ENOENT")) throw error
    return null
  })
  if (info === null) return false
  if (!info.isDirectory()) throw new IdeaError({ message: "Choose a regular directory for the Ideas folder." })
  return true
}

const metadataOf = ({ title, status, createdAt, updatedAt, createdBy, assignee, closedAt, closedBy, outcome, revises, related }: IdeaMetadata): IdeaMetadata =>
  ({ title, status, createdAt, updatedAt, createdBy, assignee, closedAt, closedBy, outcome, revises, related })

const ideaRecord = (id: number, file: string, metadata: IdeaMetadata, description: string, raw: string): Idea => ({
  ...metadata, id, file, description, descriptionHtml: renderIdeaMarkdown(description),
  revision: createHash("sha256").update(raw).digest("hex"),
})

const markdownBody = (text: string) => text.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/gu, "")

const parseIdea = (id: number, file: string, source: string): IndexedIdea => {
  const parts = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)/u.exec(source)
  if (parts === null) return { issue: { file, message: "Expected YAML front matter between --- lines." } }
  try {
    const raw = Bun.YAML.parse(parts[1]!)
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("Invalid front matter")
    const metadata = decodeMetadata({
      assignee: null, closedAt: null, closedBy: null, outcome: "", revises: null, related: [], ...raw,
    })
    const description = markdownBody(parts[2]!)
    if (description.length > IdeaDescriptionLimit || metadata.revises === id || metadata.related.includes(id)
        || new Set(metadata.related).size !== metadata.related.length
        || Date.parse(metadata.updatedAt) < Date.parse(metadata.createdAt)
        || (isClosedIdea(metadata.status)
          ? metadata.closedAt === null || metadata.closedBy === null || Date.parse(metadata.closedAt) !== Date.parse(metadata.updatedAt)
          : metadata.closedAt !== null || metadata.closedBy !== null || metadata.outcome !== "")) {
      return { issue: { file, message: "The description, dates, status, or Idea references are inconsistent." } }
    }
    return { idea: ideaRecord(id, file, metadata, description, source) }
  } catch {
    return { issue: { file, message: "Invalid Idea metadata. Check the YAML fields and field values." } }
  }
}

const serializeIdea = (metadata: IdeaMetadata, description: string) => {
  const fields = Object.entries(metadata).filter(([, value]) =>
    value !== null && value !== "" && !(Array.isArray(value) && value.length === 0))
  return ["---", ...fields.map(([key, value]) => `${key}: ${JSON.stringify(value)}`), "---", "", description, ""].join("\n")
}

const fileFingerprint = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats) => [dev, ino, size, mtimeNs, ctimeNs].join(":")

const readIdea = async (id: number, file: string, entry: string, initial: BigIntStats): Promise<IndexedIdea> => {
  if (!initial.isFile()) return { issue: { file, message: "Expected a regular Markdown file." } }
  if (initial.size > fileSizeLimit) return { issue: { file, message: "This Idea file is too large." } }
  // Never follow a link from a project's Ideas folder into another location.
  const input = await open(entry, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await input.stat({ bigint: true })
    if (!info.isFile() || info.size > fileSizeLimit || fileFingerprint(info) !== fileFingerprint(initial)) {
      throw new IdeaError({ message: "An Idea file changed during refresh. Try refreshing again." })
    }
    const buffer = Buffer.alloc(Number(info.size) + 1)
    const { bytesRead } = await input.read(buffer, 0, buffer.length, 0)
    if (bytesRead !== Number(info.size) || fileFingerprint(await input.stat({ bigint: true })) !== fileFingerprint(info)) {
      throw new IdeaError({ message: "An Idea file changed during refresh. Try refreshing again." })
    }
    try {
      const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, bytesRead))
      return parseIdea(id, file, source)
    } catch {
      return { issue: { file, message: "Expected a UTF-8 Markdown file." } }
    }
  } finally {
    await input.close()
  }
}

const ideaFilePath = (projectDirectory: string, directory: string, name: string) => {
  const file = join(directory, name)
  const reference = relative(projectDirectory, file)
  return reference.startsWith(`..${sep}`) ? file : reference
}

type Scan = { maxId: number; ideas: readonly Idea[]; issues: readonly IdeaIssue[] }

export const ideaFiles = (cacheFile: string) => {
  const index = ideasIndex(cacheFile)

  const scan = async (projectDirectory: string, directory = join(projectDirectory, defaultIdeasDir)): Promise<Scan> => {
    const indexKey = directory === join(projectDirectory, defaultIdeasDir) ? projectDirectory : JSON.stringify([projectDirectory, directory])
    const fileReference = (name: string) => ideaFilePath(projectDirectory, directory, name)
    const files = await directoryExists(directory) ? await readdir(directory) : []
    let cached: readonly CacheEntry[] = []
    try { cached = index.load(indexKey) } catch { /* The files are sufficient to rebuild the board. */ }
    const old = new Map(cached.map((entry) => [entry.file, entry]))
    const changed: CacheEntry[] = []
    const grouped = new Map<number, string[]>()
    const issues: IdeaIssue[] = []
    const ideas: Idea[] = []
    let maxId = 0

    for (const name of files.sort()) {
      const match = numberedFile.exec(name)
      if (match === null) continue
      const id = Number(match[1])
      const file = fileReference(name)
      if (!Number.isSafeInteger(id) || id < 1) {
        issues.push({ file, message: "Expected a positive, safely representable Idea number." })
        continue
      }
      maxId = Math.max(maxId, id)
      const group = grouped.get(id)
      if (group === undefined) grouped.set(id, [name])
      else group.push(name)
    }

    for (const [id, names] of grouped) {
      if (names.length > 1) {
        issues.push({ file: names.map(fileReference).join(", "), message: `Multiple files use Idea #${ideaNumber(id)}.` })
        continue
      }
      const name = names[0]!
      const file = fileReference(name)
      const entry = join(directory, name)
      const stat = await lstat(entry, { bigint: true })
      const fingerprint = fileFingerprint(stat)
      const previous = old.get(file)
      old.delete(file)
      const record = previous?.fingerprint === fingerprint ? previous.record : await readIdea(id, file, entry, stat)
      if (previous?.fingerprint !== fingerprint) changed.push({ file, fingerprint, record })
      if ("idea" in record) ideas.push(record.idea)
      else issues.push(record.issue)
    }

    if (changed.length > 0 || old.size > 0) {
      try { index.save(indexKey, changed, [...old.keys()]) } catch { /* Try rebuilding the index on the next refresh. */ }
    }
    return { maxId, ideas: ideas.sort((a, b) => b.id - a.id), issues }
  }

  const change = async (projectDirectory: string, request: IdeaChange, directory = join(projectDirectory, defaultIdeasDir)) => {
    if (!(await directoryExists(directory))) {
      if (request.action !== "create") throw new IdeaError({ message: "This Idea file is no longer available." })
      await mkdir(directory, { recursive: true })
      await directoryExists(directory)
    }
    const lock = join(directory, lockName)
    await mkdir(lock).catch((error: unknown) => {
      if (!isFsError(error, "EEXIST")) throw error
      throw new IdeaError({ message: "Another Ideas write is in progress. Try saving again." })
    })
    try {
      const { ideas, maxId } = await scan(projectDirectory, directory)
      const time = new Date().toISOString()
      let id: number
      let file: string
      let metadata: IdeaMetadata
      let description: string

      if (request.action === "create") {
        id = maxId + 1
        if (!Number.isSafeInteger(id)) throw new IdeaError({ message: "The project has exhausted its Idea numbers." })
        file = ideaFilePath(projectDirectory, directory, `${ideaNumber(id)}.md`)
        if (request.revises !== null && !ideas.some((idea) => idea.id === request.revises && isClosedIdea(idea.status))) {
          throw new IdeaError({ message: "A revision must refer to an existing closed Idea." })
        }
        const { title, createdBy, assignee, revises, related } = request
        metadata = { title, status: "proposed", createdBy, createdAt: time, updatedAt: time, assignee, revises, related, closedAt: null, closedBy: null, outcome: "" }
        description = markdownBody(request.description)
      } else {
        const current = ideas.find((idea) => idea.id === request.id)
        if (current === undefined) throw new IdeaError({ message: "This Idea file is unavailable. Refresh the board and check its files." })
        if (isClosedIdea(current.status)) throw new IdeaError({ message: "This Idea is closed. Create a revision to propose changes." })
        if (current.revision !== request.revision) throw new IdeaError({ message: "This Idea changed on disk. Refresh before saving." })
        id = current.id
        file = current.file
        const updatedAt = Date.parse(time) >= Date.parse(current.updatedAt) ? time : current.updatedAt
        if (request.action === "close") {
          metadata = { ...metadataOf(current), status: request.status, updatedAt, closedAt: updatedAt, closedBy: request.closedBy, outcome: request.outcome }
          description = current.description
        } else {
          const { title, assignee, related, status } = request
          metadata = { ...metadataOf(current), title, assignee, related, status, updatedAt }
          description = markdownBody(request.description)
        }
      }

      if (metadata.related.includes(id)) throw new IdeaError({ message: "An Idea cannot refer to itself." })
      metadata = { ...metadata, related: [...new Set(metadata.related)] }
      const source = serializeIdea(metadata, description)
      const idea = ideaRecord(id, file, metadata, description, source)
      const target = join(directory, basename(file))
      const draft = join(lock, "draft")
      await writeFile(draft, source)
      if (request.action === "create") {
        await link(draft, target).catch((error: unknown) => {
          if (!isFsError(error, "EEXIST")) throw error
          throw new IdeaError({ message: "That Idea number was just taken. Try saving again." })
        })
      } else {
        const current = await readIdea(id, file, target, await lstat(target, { bigint: true }))
        if (!("idea" in current) || current.idea.revision !== request.revision) {
          throw new IdeaError({ message: "This Idea changed on disk. Refresh before saving." })
        }
        await rename(draft, target)
      }
      return idea
    } finally {
      await rm(lock, { recursive: true, force: true }).catch(() => {})
    }
  }
  return { scan, change }
}
