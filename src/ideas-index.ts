import { Database } from "bun:sqlite"

import type { Idea, IdeaIssue } from "./ideas-contract"

export type IndexedIdea = { idea: Idea } | { issue: IdeaIssue }
export type CacheEntry = { file: string; fingerprint: string; record: IndexedIdea }

export const ideasIndex = (filename: string) => ({
  load(project: string): readonly CacheEntry[] {
    using db = new Database(filename)
    prepare(db)
    const rows = db.query<{ file: string; fingerprint: string; record: string }, [string]>(
      "SELECT file, fingerprint, record FROM idea_files_v1 WHERE project = ?",
    ).all(project)
    return rows.map((row) => ({ ...row, record: JSON.parse(row.record) as IndexedIdea }))
  },
  save(project: string, fresh: readonly CacheEntry[], removed: readonly string[]) {
    using db = new Database(filename)
    prepare(db)
    const upsert = db.query(`INSERT INTO idea_files_v1 (project, file, fingerprint, record) VALUES (?, ?, ?, ?)
      ON CONFLICT (project, file) DO UPDATE SET fingerprint = excluded.fingerprint, record = excluded.record`)
    const drop = db.query("DELETE FROM idea_files_v1 WHERE project = ? AND file = ?")
    db.transaction(() => {
      for (const file of removed) drop.run(project, file)
      for (const { file, fingerprint, record } of fresh) upsert.run(project, file, fingerprint, JSON.stringify(record))
    })()
  },
})

const prepare = (db: Database) => {
  db.run(`CREATE TABLE IF NOT EXISTS idea_files_v1 (
    project TEXT NOT NULL, file TEXT NOT NULL, fingerprint TEXT NOT NULL, record TEXT NOT NULL,
    PRIMARY KEY (project, file)
  )`)
}
