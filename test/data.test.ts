// Data-logic tests: the exact SQL used by the page server, exercised against
// an in-memory SQLite built from the manifest's declared tables.
import { expect, test } from "bun:test"
import { Database, type SQLQueryBindings } from "bun:sqlite"
import manifest from "../open-bot.plugin.json"
import {
  createNote,
  createProject,
  createTodo,
  deleteNote,
  deleteProjectGuarded,
  deleteTodo,
  listNotes,
  listProjects,
  listTodos,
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
