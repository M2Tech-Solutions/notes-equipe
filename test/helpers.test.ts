// Pure input-validation helpers used by the server routes.
import { expect, test } from "bun:test"
import {
  checkDue,
  escapeLike,
  authorFromConfig,
  parseNoteCreate,
  parseNotePatch,
  parseProjectCreate,
  parseProjectPatch,
  parseTodoCreate,
  parseTodoPatch,
} from "../server/server.ts"

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    return ((error as { code?: string }).code ?? "")
  }
  return "no-throw"
}

test("note create requires title or body and caps lengths", () => {
  expect(codeOf(() => parseNoteCreate({ title: "", body: "" }))).toBe("bad_input")
  expect(parseNoteCreate({ title: "  Titre ", body: "" })).toEqual({ title: "Titre", body: "", projectId: "", threadId: "" })
  expect(parseNoteCreate({ title: "", body: "x", projectId: "p-1", threadId: "ses_a" }).projectId).toBe("p-1")
  expect(codeOf(() => parseNoteCreate({ title: "x".repeat(201) }))).toBe("bad_input")
  expect(codeOf(() => parseNoteCreate({ title: "ok", threadId: "bad id with spaces" }))).toBe("bad_input")
})

test("note patch refuses empty everything and empty title+body pair", () => {
  expect(codeOf(() => parseNotePatch({}))).toBe("bad_input")
  expect(codeOf(() => parseNotePatch({ title: "", body: "" }))).toBe("bad_input")
  expect(parseNotePatch({ pinned: "1" })).toEqual({ pinned: 1 })
  expect(parseNotePatch({ projectId: "" })).toEqual({ projectId: "" })
})

test("todo create validates title, status and due", () => {
  expect(codeOf(() => parseTodoCreate({ title: "  " }))).toBe("bad_input")
  expect(codeOf(() => parseTodoCreate({ title: "Tâche", status: "weird" }))).toBe("bad_input")
  expect(codeOf(() => parseTodoCreate({ title: "Tâche", due: "2026-02-30" }))).toBe("bad_input")
  expect(codeOf(() => parseTodoCreate({ title: "x", due: "bientôt" }))).toBe("bad_input")
  expect(parseTodoCreate({ title: "x" })).toEqual({ title: "x", projectId: "", assignee: "", due: "", status: "todo" })
})

test("todo patch validates enum and keeps title non-empty", () => {
  expect(codeOf(() => parseTodoPatch({}))).toBe("bad_input")
  expect(codeOf(() => parseTodoPatch({ status: "cancelled" }))).toBe("bad_input")
  expect(codeOf(() => parseTodoPatch({ title: "  " }))).toBe("bad_input")
  expect(parseTodoPatch({ due: "2026-12-31" })).toEqual({ due: "2026-12-31" })
  expect(codeOf(() => parseTodoPatch({ due: "31/12/2026" }))).toBe("bad_input")
})

test("project create/patch validate name and folder", () => {
  expect(codeOf(() => parseProjectCreate({ name: "" }))).toBe("bad_input")
  expect(parseProjectCreate({ name: "Site", folder: "/home/agent/workspace/site" })).toEqual({
    name: "Site",
    folder: "/home/agent/workspace/site",
    shared: 0,
  })
  expect(parseProjectCreate({ name: "Site", folder: "/x", shared: 1 }).shared).toBe(1)
  expect(codeOf(() => parseProjectPatch({}))).toBe("bad_input")
  expect(codeOf(() => parseProjectPatch({ name: "" }))).toBe("bad_input")
  expect(parseProjectPatch({ archived: 0 })).toEqual({ archived: 0 })
  expect(codeOf(() => parseProjectPatch({ archived: "yes" }))).toBe("bad_input")
})

test("checkDue and escapeLike behave", () => {
  expect(checkDue("")).toBe("")
  expect(checkDue("2026-01-31")).toBe("2026-01-31")
  expect(codeOf(() => checkDue("2026-1-31"))).toBe("bad_input")
  expect(escapeLike("100%_fait\\x")).toBe("100\\%\\_fait\\\\x")
})

test("author keeps the raw value; the UI localizes the empty fallback", () => {
  expect(authorFromConfig({ author_name: "  Alex  " })).toBe("Alex")
  expect(authorFromConfig({ author_name: "" })).toBe("")
  expect(authorFromConfig({})).toBe("")
  expect(authorFromConfig(undefined)).toBe("")
})

test("open-bot project lines parse into sorted entries with shared first", async () => {
  const { parseOpenbotProjects } = await import("../server/server.ts")
  const text = [
    "- Projet démo A [shared-00000000-0000-4000-8000-000000000001] /home/agent/workspace/shared/projet-demo-a",
    "- Projet démo B [shared-00000000-0000-4000-8000-000000000002] /home/agent/workspace/shared/projet-demo-b",
    "- exemple-interne [aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee] /home/agent/workspace/exemple-interne",
    "noise line without brackets",
    "",
  ].join("\n")
  const rows = parseOpenbotProjects(text)
  expect(rows).toHaveLength(3)
  expect(rows.every((r) => r.shared || !r.id.startsWith("shared-"))).toBe(true)
  expect(rows[0]!.shared).toBe(true)
  expect(rows[0]!.name).toBe("Projet démo A")
  expect(rows[0]!.folder).toBe("/home/agent/workspace/shared/projet-demo-a")
  expect(rows[2]!.name).toBe("exemple-interne")
  expect(rows[2]!.shared).toBe(false)
  expect(parseOpenbotProjects("garbage")).toEqual([])
})
