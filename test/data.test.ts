// Data-logic tests: the exact SQL used by the page server, exercised against
// an in-memory SQLite built from the manifest's declared tables.
import { expect, test } from "bun:test"
import { Database, type SQLQueryBindings } from "bun:sqlite"
import manifest from "../open-bot.plugin.json"
import {
  clearDismissal,
  createNote,
  createProject,
  createTodo,
  deleteNote,
  deleteProjectGuarded,
  deleteTodo,
  dismissalKey,
  listNotes,
  listProjects,
  listTodos,
  syncOpenbotProjects,
  threadNoteCount,
  updateNote,
  updateProject,
  updateTodo,
  type Db,
  type NoteRow,
} from "../server/server.ts"

type Table = { name: string; columns: { name: string; type: string; primaryKey?: boolean; notNull?: boolean; default?: unknown }[]; indexes?: { name: string; columns: string[] }[] }

function makeDb(): Db {
  const sqlite = new Database(":memory:")
  for (const table of (manifest.dashboard as { database: { tables: Table[] } }).database.tables) {
    const defs = table.columns.map((c) => {
      let def = `${c.name} ${c.type}`
      if (c.notNull) def += " NOT NULL"
      if (c.default !== undefined) def += ` DEFAULT ${typeof c.default === "string" ? `'${c.default}'` : c.default}`
      return def
    })
    const pk = table.columns.filter((c) => c.primaryKey).map((c) => c.name)
    if (pk.length) defs.push(`PRIMARY KEY (${pk.join(", ")})`)
    sqlite.run(`CREATE TABLE ${table.name} (${defs.join(", ")})`)
    for (const idx of table.indexes ?? []) sqlite.run(`CREATE INDEX ${idx.name} ON ${table.name} (${idx.columns.join(", ")})`)
  }
  const bind = (params: readonly unknown[]) => params as SQLQueryBindings[]
  return {
    async all<T>(sql: string, params: readonly (string | number | null)[] = []) {
      return sqlite.query(sql).all(...bind(params)) as T[]
    },
    async get<T>(sql: string, params: readonly (string | number | null)[] = []) {
      return (sqlite.query(sql).all(...bind(params)) as T[])[0]
    },
    async run(sql: string, params: readonly (string | number | null)[] = []) {
      const res = sqlite.run(sql, bind(params))
      return { changes: Number(res.changes), lastInsertRowid: res.lastInsertRowid }
    },
    async tx(stmts) {
      const results: { changes: number }[] = []
      for (const s of stmts) results.push(await this.run(s.sql, s.params ?? []))
      return { seq: 1, results }
    },
  }
}

test("projects: create, list with counts, archive, guarded delete", async () => {
  const db = makeDb()
  const project = await createProject(db, { name: "Site web", folder: "/home/agent/workspace/site-web" }, 1000)
  const sharedProject = await createProject(db, { name: "Projet démo A", folder: "/home/agent/workspace/shared/projet-demo-a", shared: 1 }, 1001)
  expect(project.id).toBeString()
  expect((await listProjects(db)).filter((p) => p.archived === 0)).toHaveLength(2)
  expect((await listProjects(db, true)).find((p) => p.id === sharedProject.id)?.shared).toBe(1)

  const note = await createNote(db, { title: "Décision", body: "Garder X.", projectId: project.id, threadId: "" }, "Alex", 1001)
  const todo = await createTodo(db, { title: "Corriger le formulaire", projectId: project.id, assignee: "Alex", due: "2026-02-15", status: "todo" }, 1002)
  await createTodo(db, { title: "Terminée", projectId: project.id, assignee: "", due: "", status: "done" }, 1003)

  const listed = await listProjects(db)
  expect(listed[0]!.name).toBe("Site web")
  expect(listed[0]!.noteCount).toBe(1)
  expect(listed[0]!.openTodos).toBe(1)

  expect(await updateProject(db, project.id, { archived: 1 })).toBe(true)
  expect((await listProjects(db)).filter((p) => p.archived === 0)).toHaveLength(1)
  expect(await listProjects(db, true)).toHaveLength(2)
  await updateProject(db, project.id, { archived: 0 })

  const guarded = await deleteProjectGuarded(db, project.id, false)
  expect(guarded).toEqual({ ok: false, notes: 1, todos: 2 })
  const forced = await deleteProjectGuarded(db, project.id, true)
  expect(forced).toEqual({ ok: true })
  expect(await listNotes(db, {})).toHaveLength(0)
  expect(await listTodos(db, {})).toHaveLength(0)
  void note
  void todo
})

test("notes: scoping, pinned-first ordering, search with LIKE escaping", async () => {
  const db = makeDb()
  const general = await createNote(db, { title: "Générale", body: "Pour toute l'équipe", projectId: "", threadId: "" }, "Alex", 100)
  const duFil = await createNote(db, { title: "CR du fil", body: "Notes de conversation", projectId: "", threadId: "ses_a" }, "Alex", 200)
  const projet = await createNote(db, { title: "Note projet", body: "", projectId: "p1", threadId: "" }, "Alex", 300)

  expect((await listNotes(db, {})).map((n) => n.id)).toEqual([projet.id, duFil.id, general.id])
  expect((await listNotes(db, { general: true })).map((n) => n.id)).toEqual([general.id])
  expect((await listNotes(db, { threadId: "ses_a" })).map((n) => n.id)).toEqual([duFil.id])
  expect((await listNotes(db, { projectId: "p1" })).map((n) => n.id)).toEqual([projet.id])

  await updateNote(db, general.id, { pinned: 1 }, 400)
  expect((await listNotes(db, {})).map((n) => n.id)).toEqual([general.id, projet.id, duFil.id])

  await updateNote(db, general.id, { title: "100% fait" }, 500)
  expect((await listNotes(db, { q: "100%" })).map((n) => n.id)).toEqual([general.id])
  expect(await listNotes(db, { q: "100" })).toHaveLength(1)

  expect(await updateNote(db, "unknown-id", { title: "x" }, 600)).toBe(false)
  expect(await deleteNote(db, "unknown-id")).toBe(false)
  expect(await deleteNote(db, duFil.id)).toBe(true)
  expect(await threadNoteCount(db, "ses_a")).toBe(0)
})

test("todos: status filter, transitions, delete", async () => {
  const db = makeDb()
  const first = await createTodo(db, { title: "Tâche 1", projectId: "", assignee: "Alex", due: "", status: "todo" }, 10)
  const second = await createTodo(db, { title: "Tâche 2", projectId: "p1", assignee: "", due: "2026-03-01", status: "doing" }, 20)

  expect(await listTodos(db, { status: "todo" })).toHaveLength(1)
  expect(await listTodos(db, { projectId: "p1" })).toHaveLength(1)

  expect(await updateTodo(db, first.id, { status: "doing", assignee: "Sam" }, 30)).toBe(true)
  const updated = (await listTodos(db, {})).find((x) => x.id === first.id)!
  expect(updated.status).toBe("doing")
  expect(updated.assignee).toBe("Sam")
  expect(updated.updated_at).toBe(30)
  expect(second.due).toBe("2026-03-01")

  expect(await updateTodo(db, "unknown", { status: "done" }, 40)).toBe(false)
  expect(await deleteTodo(db, "unknown")).toBe(false)
  expect(await deleteTodo(db, first.id)).toBe(true)
  expect(await listTodos(db, {})).toHaveLength(1)
})

test("dismissal key: folder wins, name fallback, trailing slashes and blanks handled", () => {
  expect(dismissalKey("/tmp/proj/", "X")).toBe("/tmp/proj")
  expect(dismissalKey("", "Mon Projet")).toBe("name:mon projet")
  expect(dismissalKey("   ", "  ")).toBe("")
})

test("sync: imports shared projects only, dedups, refreshes flags, dismissed stay deleted", async () => {
  const db = makeDb()

  // First sync imports every shared dashboard project; personal ones stay out.
  const first = await syncOpenbotProjects(db, [
    { id: "shared-a", name: "Clinique", folder: "/home/agent/workspace/shared/clinique", shared: true },
    { id: "shared-b", name: "Atelier", folder: "/home/agent/workspace/shared/atelier", shared: true },
    { id: "local-x", name: "Scratch", folder: "/home/agent/workspace/scratch", shared: false },
  ])
  expect(first).toEqual({ created: 2, flagged: 0, skipped: 0, total: 3, ignoredPersonal: 1 })
  const afterFirst = await listProjects(db, true)
  expect(afterFirst).toHaveLength(2)
  expect(afterFirst.find((p) => p.name === "Scratch")).toBeUndefined()

  // Re-sync adds nothing new, never duplicates, refreshes the shared flag on
  // an existing row matched by folder (trailing slash ignored), and skips a
  // second shared project that only repeats an already-known name.
  await createProject(db, { name: "Studio", folder: "/home/agent/workspace/shared/studio", shared: 0 }, 1000)
  const second = await syncOpenbotProjects(db, [
    { id: "shared-a", name: "Clinique", folder: "/home/agent/workspace/shared/clinique/", shared: true },
    { id: "shared-s", name: "Studio", folder: "/home/agent/workspace/shared/studio", shared: true },
    { id: "shared-d", name: "Studio", folder: "/home/agent/workspace/shared/studio-bis", shared: true },
  ])
  expect(second.created).toBe(0) // Studio already exists → folder match, no create; the name-repeat is deduped
  expect(second.flagged).toBe(1) // Studio is upgraded to shared by folder match
  expect(second.ignoredPersonal).toBe(0)
  const rows = await listProjects(db, true)
  expect(rows.filter((p) => p.name === "Studio")).toHaveLength(1)
  expect(rows.find((p) => p.name === "Studio")?.shared).toBe(1)

  // A workspace project whose dashboard counterpart lost its shared status is
  // downgraded to local (flag refreshed both ways); a personal project with
  // no folder match is simply ignored.
  const third = await syncOpenbotProjects(db, [
    { id: "shared-a", name: "Clinique", folder: "/home/agent/workspace/shared/clinique", shared: true },
    { id: "shared-s", name: "Studio", folder: "/home/agent/workspace/shared/studio", shared: false },
    { id: "local-y", name: "Brouillon", folder: "/home/agent/workspace/brouillon", shared: false },
  ])
  expect(third.created).toBe(0)
  expect(third.flagged).toBe(1)
  expect(third.ignoredPersonal).toBe(1)
  expect((await listProjects(db, true)).find((p) => p.name === "Studio")?.shared).toBe(0)

  // Deleting a project tombstones it: the sync skips it instead of re-importing.
  const clinique = (await listProjects(db, true)).find((p) => p.name === "Clinique")!
  expect(await deleteProjectGuarded(db, clinique.id, true)).toEqual({ ok: true })
  const fourth = await syncOpenbotProjects(db, [
    { id: "shared-a", name: "Clinique", folder: "/home/agent/workspace/shared/clinique", shared: true },
  ])
  expect(fourth).toEqual({ created: 0, flagged: 0, skipped: 1, total: 1, ignoredPersonal: 0 })

  // Re-creating with the same folder and clearing the dismissal relinks it
  // without duplicating.
  await createProject(db, { name: "Clinique", folder: "/home/agent/workspace/shared/clinique" }, 1001)
  await clearDismissal(db, "/home/agent/workspace/shared/clinique", "Clinique")
  const fifth = await syncOpenbotProjects(db, [
    { id: "shared-a", name: "Clinique", folder: "/home/agent/workspace/shared/clinique", shared: true },
  ])
  expect(fifth.created).toBe(0)
  const finalRows = await listProjects(db, true)
  expect(finalRows.filter((p) => p.name === "Clinique")).toHaveLength(1)
  expect(finalRows).toHaveLength(3) // Atelier, Studio, Clinique
})
