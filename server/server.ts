// Page server for notes-equipe — @open-bot/plugin-server (auth, CORS, /healthz,
// frozen vs live UI, WS bounds and shutdown are handled by the host).
// All writes (dashboard UI + agent CLIs) go through these routes so the author
// stamp and timestamps are applied in one place, against the synced
// dashboard.database (projects, notes, todos).
import { definePluginServer, HttpError, PluginDbError, servePlugin } from "@open-bot/plugin-server"

// ── Types ──────────────────────────────────────────────────────────────────
export type ProjectRow = {
  id: string
  name: string
  folder: string
  shared: number
  archived: number
  created_at: number
  noteCount?: number
  openTodos?: number
}
export type NoteRow = {
  id: string
  project_id: string
  thread_id: string
  title: string
  body: string
  author: string
  pinned: number
  created_at: number
  updated_at: number
}
export type TodoRow = {
  id: string
  project_id: string
  title: string
  status: string
  assignee: string
  due: string
  created_at: number
  updated_at: number
}

export type Db = {
  all<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly (string | number | null)[],
  ): Promise<Row[]>
  get<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly (string | number | null)[],
  ): Promise<Row | undefined>
  run(sql: string, params?: readonly (string | number | null)[]): Promise<{ changes: number; lastInsertRowid: unknown }>
  tx(stmts: readonly { sql: string; params?: readonly (string | number | null)[] }[]): Promise<{
    seq: number
    results: readonly { changes: number }[]
  }>
}

export const STATUSES = ["todo", "doing", "done"] as const
export const RE_DUE = /^\d{4}-\d{2}-\d{2}$/
export const RE_THREAD_ID = /^[A-Za-z0-9_:\-.]{1,160}$/

// ── Pure input validation (unit-tested) ────────────────────────────────────
export function text(v: unknown, max: number): string {
  if (v === undefined || v === null) return ""
  if (typeof v !== "string") throw new HttpError(400, "text expected", "bad_input")
  const t = v.trim()
  if (t.length > max) throw new HttpError(400, `too long (max ${max})`, "bad_input")
  return t
}
export function oneOf(v: unknown, allowed: readonly string[], fallback: string): string {
  const s = typeof v === "string" ? v : fallback
  if (!allowed.includes(s)) throw new HttpError(400, `must be one of: ${allowed.join(", ")}`, "bad_input")
  return s
}
export function boolInt(v: unknown): number | undefined {
  if (v === undefined) return undefined
  if (v === true || v === 1 || v === "1") return 1
  if (v === false || v === 0 || v === "0") return 0
  throw new HttpError(400, "expected 0/1", "bad_input")
}
export function optionalId(v: unknown, label: string): string {
  const s = text(v, 160)
  if (s && !/^[A-Za-z0-9_:\-.]{1,160}$/.test(s)) throw new HttpError(400, `invalid ${label}`, "bad_input")
  return s
}
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (m) => `\\${m}`)
}

export type NoteCreate = { title: string; body: string; projectId: string; threadId: string }
export function parseNoteCreate(body: Record<string, unknown>): NoteCreate {
  const title = text(body.title, 200)
  const parsedBody = text(body.body, 100_000)
  if (!title && !parsedBody) throw new HttpError(400, "title or body is required", "bad_input")
  return { title, body: parsedBody, projectId: optionalId(body.projectId, "projectId"), threadId: optionalId(body.threadId, "threadId") }
}
export type NotePatch = { title?: string; body?: string; pinned?: number; projectId?: string }
export function parseNotePatch(body: Record<string, unknown>): NotePatch {
  const patch: NotePatch = {}
  if (body.title !== undefined) patch.title = text(body.title, 200)
  if (body.body !== undefined) patch.body = text(body.body, 100_000)
  if (body.pinned !== undefined) patch.pinned = boolInt(body.pinned)!
  if (body.projectId !== undefined) patch.projectId = optionalId(body.projectId, "projectId")
  if (!Object.keys(patch).length) throw new HttpError(400, "nothing to update", "bad_input")
  if (patch.title === "" && patch.body === "") throw new HttpError(400, "title or body must stay non-empty", "bad_input")
  return patch
}
export type TodoCreate = { title: string; projectId: string; assignee: string; due: string; status: string }
export function parseTodoCreate(body: Record<string, unknown>): TodoCreate {
  const title = text(body.title, 200)
  if (!title) throw new HttpError(400, "title is required", "bad_input")
  return {
    title,
    projectId: optionalId(body.projectId, "projectId"),
    assignee: text(body.assignee, 120),
    due: checkDue(body.due),
    status: oneOf(body.status ?? "todo", STATUSES, "todo"),
  }
}
export type TodoPatch = { title?: string; status?: string; assignee?: string; due?: string; projectId?: string }
export function parseTodoPatch(body: Record<string, unknown>): TodoPatch {
  const patch: TodoPatch = {}
  if (body.title !== undefined) {
    patch.title = text(body.title, 200)
    if (!patch.title) throw new HttpError(400, "title must stay non-empty", "bad_input")
  }
  if (body.status !== undefined) patch.status = oneOf(body.status, STATUSES, "todo")
  if (body.assignee !== undefined) patch.assignee = text(body.assignee, 120)
  if (body.due !== undefined) patch.due = checkDue(body.due)
  if (body.projectId !== undefined) patch.projectId = optionalId(body.projectId, "projectId")
  if (!Object.keys(patch).length) throw new HttpError(400, "nothing to update", "bad_input")
  return patch
}
export function checkDue(v: unknown): string {
  const s = text(v, 10)
  if (!s) return ""
  if (!RE_DUE.test(s)) throw new HttpError(400, "due must be YYYY-MM-DD or empty", "bad_input")
  const parsed = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, "due must be a real calendar date (YYYY-MM-DD)", "bad_input")
  }
  return s
}
export type ProjectCreate = { name: string; folder: string; shared?: number }
export function parseProjectCreate(body: Record<string, unknown>): ProjectCreate {
  const name = text(body.name, 120)
  if (!name) throw new HttpError(400, "name is required", "bad_input")
  return { name, folder: text(body.folder, 400), shared: boolInt(body.shared ?? 0) }
}
export type ProjectPatch = { name?: string; folder?: string; archived?: number }
export function parseProjectPatch(body: Record<string, unknown>): ProjectPatch {
  const patch: ProjectPatch = {}
  if (body.name !== undefined) {
    patch.name = text(body.name, 120)
    if (!patch.name) throw new HttpError(400, "name must stay non-empty", "bad_input")
  }
  if (body.folder !== undefined) patch.folder = text(body.folder, 400)
  if (body.archived !== undefined) patch.archived = boolInt(body.archived)!
  if (!Object.keys(patch).length) throw new HttpError(400, "nothing to update", "bad_input")
  return patch
}

// ── Data access (unit-tested against an in-memory SQLite) ──────────────────
export type NoteFilter = {
  projectId?: string
  threadId?: string
  general?: boolean
  q?: string
  pinned?: boolean
  limit?: number
}

export async function listNotes(db: Db, f: NoteFilter): Promise<NoteRow[]> {
  const where: string[] = ["1=1"]
  const params: (string | number)[] = []
  if (f.projectId) {
    where.push("project_id = ?")
    params.push(f.projectId)
  }
  if (f.threadId) {
    where.push("thread_id = ?")
    params.push(f.threadId)
  }
  if (f.general) {
    where.push("thread_id = ''")
    where.push("project_id = ''")
  }
  if (f.pinned) {
    where.push("pinned = 1")
  }
  if (f.q) {
    where.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')")
    const like = `%${escapeLike(f.q)}%`
    params.push(like, like)
  }
  const limit = Math.min(Math.max(Math.floor(f.limit ?? 100) || 100, 1), 200)
  params.push(limit)
  return db.all<NoteRow>(
    `SELECT id, project_id, thread_id, title, body, author, pinned, created_at, updated_at
     FROM notes WHERE ${where.join(" AND ")} ORDER BY pinned DESC, updated_at DESC LIMIT ?`,
    params,
  )
}

export async function createNote(db: Db, input: NoteCreate, author: string, now = Date.now()): Promise<NoteRow> {
  const row: NoteRow = {
    id: crypto.randomUUID(),
    project_id: input.projectId,
    thread_id: input.threadId,
    title: input.title,
    body: input.body,
    author,
    pinned: 0,
    created_at: now,
    updated_at: now,
  }
  await db.run(
    "INSERT INTO notes (id, project_id, thread_id, title, body, author, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [row.id, row.project_id, row.thread_id, row.title, row.body, row.author, row.pinned, row.created_at, row.updated_at],
  )
  return row
}

export async function updateNote(db: Db, id: string, patch: NotePatch, now = Date.now()): Promise<boolean> {
  const sets: string[] = ["updated_at = ?"]
  const params: (string | number)[] = [now]
  if (patch.title !== undefined) {
    sets.push("title = ?")
    params.push(patch.title)
  }
  if (patch.body !== undefined) {
    sets.push("body = ?")
    params.push(patch.body)
  }
  if (patch.pinned !== undefined) {
    sets.push("pinned = ?")
    params.push(patch.pinned)
  }
  if (patch.projectId !== undefined) {
    sets.push("project_id = ?")
    params.push(patch.projectId)
  }
  params.push(id)
  const res = await db.run(`UPDATE notes SET ${sets.join(", ")} WHERE id = ?`, params)
  return res.changes > 0
}

export async function deleteNote(db: Db, id: string): Promise<boolean> {
  const res = await db.run("DELETE FROM notes WHERE id = ?", [id])
  return res.changes > 0
}

export type TodoFilter = { projectId?: string; status?: string; limit?: number }
export async function listTodos(db: Db, f: TodoFilter): Promise<TodoRow[]> {
  const where: string[] = ["1=1"]
  const params: (string | number)[] = []
  if (f.projectId) {
    where.push("project_id = ?")
    params.push(f.projectId)
  }
  if (f.status) {
    where.push("status = ?")
    params.push(oneOf(f.status, STATUSES, "todo"))
  }
  const limit = Math.min(Math.max(Math.floor(f.limit ?? 200) || 200, 1), 500)
  params.push(limit)
  return db.all<TodoRow>(
    `SELECT id, project_id, title, status, assignee, due, created_at, updated_at
     FROM todos WHERE ${where.join(" AND ")} ORDER BY created_at ASC LIMIT ?`,
    params,
  )
}

export async function createTodo(db: Db, input: TodoCreate, now = Date.now()): Promise<TodoRow> {
  const row: TodoRow = {
    id: crypto.randomUUID(),
    project_id: input.projectId,
    title: input.title,
    status: input.status,
    assignee: input.assignee,
    due: input.due,
    created_at: now,
    updated_at: now,
  }
  await db.run(
    "INSERT INTO todos (id, project_id, title, status, assignee, due, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [row.id, row.project_id, row.title, row.status, row.assignee, row.due, row.created_at, row.updated_at],
  )
  return row
}

export async function updateTodo(db: Db, id: string, patch: TodoPatch, now = Date.now()): Promise<boolean> {
  const sets: string[] = ["updated_at = ?"]
  const params: (string | number)[] = [now]
  if (patch.title !== undefined) {
    sets.push("title = ?")
    params.push(patch.title)
  }
  if (patch.status !== undefined) {
    sets.push("status = ?")
    params.push(patch.status)
  }
  if (patch.assignee !== undefined) {
    sets.push("assignee = ?")
    params.push(patch.assignee)
  }
  if (patch.due !== undefined) {
    sets.push("due = ?")
    params.push(patch.due)
  }
  if (patch.projectId !== undefined) {
    sets.push("project_id = ?")
    params.push(patch.projectId)
  }
  params.push(id)
  const res = await db.run(`UPDATE todos SET ${sets.join(", ")} WHERE id = ?`, params)
  return res.changes > 0
}

export async function deleteTodo(db: Db, id: string): Promise<boolean> {
  const res = await db.run("DELETE FROM todos WHERE id = ?", [id])
  return res.changes > 0
}

export async function listProjects(db: Db, includeArchived = false): Promise<ProjectRow[]> {
  return db.all<ProjectRow>(
    `SELECT p.id, p.name, p.folder, p.shared, p.archived, p.created_at,
       (SELECT COUNT(*) FROM notes n WHERE n.project_id = p.id) AS noteCount,
       (SELECT COUNT(*) FROM todos t WHERE t.project_id = p.id AND t.status <> 'done') AS openTodos
     FROM projects p ${includeArchived ? "" : "WHERE p.archived = 0"} ORDER BY p.created_at ASC`,
  )
}

export async function createProject(db: Db, input: ProjectCreate, now = Date.now()): Promise<ProjectRow> {
  const row: ProjectRow = {
    id: crypto.randomUUID(),
    name: input.name,
    folder: input.folder,
    shared: input.shared ? 1 : 0,
    archived: 0,
    created_at: now,
  }
  await db.run("INSERT INTO projects (id, name, folder, shared, archived, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
    row.id,
    row.name,
    row.folder,
    row.shared,
    row.archived,
    row.created_at,
  ])
  return row
}

export async function projectExists(db: Db, id: string): Promise<boolean> {
  const row = await db.get<{ id: string }>("SELECT id FROM projects WHERE id = ?", [id])
  return row !== undefined
}

export async function updateProject(db: Db, id: string, patch: ProjectPatch): Promise<boolean> {
  const sets: string[] = []
  const params: (string | number)[] = []
  if (patch.name !== undefined) {
    sets.push("name = ?")
    params.push(patch.name)
  }
  if (patch.folder !== undefined) {
    sets.push("folder = ?")
    params.push(patch.folder)
  }
  if (patch.archived !== undefined) {
    sets.push("archived = ?")
    params.push(patch.archived)
  }
  if (!sets.length) return true
  params.push(id)
  const res = await db.run(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, params)
  return res.changes > 0
}

export type DeleteGuard = { ok: true } | { ok: false; notes: number; todos: number }
export async function deleteProjectGuarded(db: Db, id: string, force: boolean, now = Date.now()): Promise<DeleteGuard> {
  const row = await db.get<{ name?: unknown; folder?: unknown }>("SELECT name, folder FROM projects WHERE id = ?", [id])
  const counts = await db.get<{ notes: number; todos: number }>(
    "SELECT (SELECT COUNT(*) FROM notes WHERE project_id = ?) AS notes, (SELECT COUNT(*) FROM todos WHERE project_id = ?) AS todos",
    [id, id],
  )
  const notes = Number(counts?.notes ?? 0)
  const todos = Number(counts?.todos ?? 0)
  if (!force && (notes > 0 || todos > 0)) return { ok: false, notes, todos }
  const stmts: { sql: string; params?: readonly (string | number | null)[] }[] = [
    { sql: "DELETE FROM notes WHERE project_id = ?", params: [id] },
    { sql: "DELETE FROM todos WHERE project_id = ?", params: [id] },
    { sql: "DELETE FROM projects WHERE id = ?", params: [id] },
  ]
  // Deleted projects stay deleted: tombstone the folder/name so the
  // automatic sync never re-imports them.
  const key = dismissalKey(String(row?.folder ?? ""), String(row?.name ?? ""))
  if (key) stmts.push({ sql: "INSERT OR REPLACE INTO dismissed (key, created_at) VALUES (?, ?)", params: [key, now] })
  await db.tx(stmts)
  return { ok: true }
}

export async function requireProject(db: Db, id: string): Promise<void> {
  if (id && !(await projectExists(db, id))) throw new HttpError(404, "unknown project — run GET /api/projects", "not_found")
}

export async function threadNoteCount(db: Db, threadId: string): Promise<number> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notes WHERE thread_id = ?", [threadId])
  return Number(row?.n ?? 0)
}

// ── Dashboard (open-bot) projects ──────────────────────────────────────────
export type ExternalProject = { id: string; name: string; folder: string; shared: boolean }
export function parseOpenbotProjects(text: string): ExternalProject[] {
  const rows: ExternalProject[] = []
  for (const line of text.split("\n")) {
    const m = /^-\s+(.+?)\s+\[([^\]]+)\]\s+(.+)$/.exec(line.trim())
    if (!m) continue
    const id = m[2]!
    rows.push({ id, name: m[1]!, folder: m[3]!.trim(), shared: id.startsWith("shared-") })
  }
  rows.sort((a, b) => Number(b.shared) - Number(a.shared) || a.name.localeCompare(b.name))
  return rows
}

// Brief cache so repeated view renders never re-run the subprocess back to back.
let openbotProjectsCache: { at: number; rows: ExternalProject[] } | null = null
const OPENBOT_CACHE_MS = 30_000

// Async on purpose: a slow ob-project call must never block concurrent
// routes or the WebSocket while views render.
async function listOpenbotProjects(): Promise<ExternalProject[]> {
  if (openbotProjectsCache && Date.now() - openbotProjectsCache.at < OPENBOT_CACHE_MS) {
    return openbotProjectsCache.rows
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const proc = Bun.spawn(["ob-project", "list"], { stdout: "pipe", stderr: "pipe" })
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), 5000)
    })
    const outcome = await Promise.race([proc.exited.then(() => "exit" as const), timeout])
    if (timer) clearTimeout(timer)
    if (outcome === "timeout") {
      proc.kill()
      return openbotProjectsCache?.rows ?? []
    }
    const raw = await new Response(proc.stdout).text()
    const rows = parseOpenbotProjects(raw)
    if (raw.trim() && !rows.length) {
      // A format change would otherwise silently empty the picker and the sync.
      console.error("notes-equipe: ob-project list output did not parse — is the format different?")
    }
    openbotProjectsCache = { at: Date.now(), rows }
    return rows
  } catch {
    if (timer) clearTimeout(timer)
    // ob-project unavailable on this desktop: the picker stays empty and the
    // project form remains fully manual.
    return openbotProjectsCache?.rows ?? []
  }
}

// Injectable dashboard fetcher so selfTest and tests stay hermetic (no subprocess).
export type ExternalFetcher = () => Promise<ExternalProject[]> | ExternalProject[]
let fetchExternal: ExternalFetcher = listOpenbotProjects
export function setExternalFetcher(fetch: ExternalFetcher | null): void {
  fetchExternal = fetch ?? listOpenbotProjects
}

// ── Dismissals (deleted dashboard projects stay deleted) ───────────────────
// Key is the normalized folder path when the project has one, else a
// `name:`-prefixed lowercase name.
export function dismissalKey(folder: string, name: string): string {
  const f = folder.replace(/\/+$/, "").trim()
  if (f) return f
  const n = name.trim().toLowerCase()
  return n ? `name:${n}` : ""
}

export async function dismissedKeys(db: Db): Promise<Set<string>> {
  const rows = await db.all<{ key: string }>("SELECT key FROM dismissed")
  return new Set(rows.map((r) => String(r.key)))
}

export async function recordDismissal(db: Db, folder: string, name: string, now = Date.now()): Promise<void> {
  const key = dismissalKey(folder, name)
  if (!key) return
  await db.run("INSERT OR REPLACE INTO dismissed (key, created_at) VALUES (?, ?)", [key, now])
}

export async function clearDismissal(db: Db, folder: string, name: string): Promise<void> {
  const key = dismissalKey(folder, name)
  if (!key) return
  await db.run("DELETE FROM dismissed WHERE key = ?", [key])
}

// ── Sync (manual import + automatic import share this logic) ───────────────
export type SyncResult = { created: number; flagged: number; skipped: number; total: number; ignoredPersonal: number }
export async function syncOpenbotProjects(db: Db, external: ExternalProject[]): Promise<SyncResult> {
  const dismissed = await dismissedKeys(db)
  const existing = await listProjects(db, true)
  const knownFolders = new Set(existing.map((p) => p.folder.replace(/\/+$/, "")))
  const knownNames = new Set(existing.map((p) => p.name.toLowerCase()))
  let created = 0
  let flagged = 0
  let skipped = 0
  let ignoredPersonal = 0
  for (const ext of external) {
    const folder = ext.folder.replace(/\/+$/, "")
    const match = existing.find((p) => p.folder.replace(/\/+$/, "") === folder)
    if (!ext.shared) {
      // Decision 7: personal dashboard projects never enter the synced
      // workspace — they stay on the desktop that owns them. If a project
      // already in the workspace lost its shared status, reflect that.
      if (match && match.shared) {
        await db.run("UPDATE projects SET shared = 0 WHERE id = ?", [match.id])
        flagged++
      } else {
        ignoredPersonal++
      }
      continue
    }
    if (dismissed.has(folder) || dismissed.has(`name:${ext.name.toLowerCase()}`)) {
      skipped++
      continue
    }
    if (match) {
      // Already imported: just refresh the shared flag for team projects.
      if (!match.shared) {
        await db.run("UPDATE projects SET shared = 1 WHERE id = ?", [match.id])
        flagged++
      }
      continue
    }
    if (knownNames.has(ext.name.toLowerCase())) continue
    // Clamp to the same caps manual creation enforces (defense in depth —
    // ob-project output is external data).
    await createProject(db, {
      name: ext.name.slice(0, 120),
      folder: ext.folder.slice(0, 400),
      shared: ext.shared ? 1 : 0,
    })
    knownFolders.add(folder)
    knownNames.add(ext.name.toLowerCase())
    created++
  }
  return { created, flagged, skipped, total: external.length, ignoredPersonal }
}

// Automatic import: every project listing first brings the dashboard projects
// in (at most once per TTL, one sync at a time). Failures (ob-project missing,
// sandboxed self-test, transient db errors) never break the listing.
const SYNC_TTL_MS = 30_000
let lastSyncAt = 0
let syncInFlight: Promise<void> | null = null
export function resetSyncThrottle(): void {
  lastSyncAt = 0
}

async function maybeSyncProjects(db: Db): Promise<void> {
  if (Date.now() - lastSyncAt < SYNC_TTL_MS) return
  if (syncInFlight) return syncInFlight
  lastSyncAt = Date.now()
  syncInFlight = (async () => {
    try {
      // The fetcher is async (bounded subprocess) — it must be awaited.
      await syncOpenbotProjects(db, await fetchExternal())
    } catch {
      // Dashboard list unavailable: keep serving the stored projects.
    } finally {
      syncInFlight = null
    }
  })()
  return syncInFlight
}

// ── Route plumbing ─────────────────────────────────────────────────────────
function guard<T>(fn: () => Promise<T>): Promise<T> {
  return fn().catch((error) => {
    if (error instanceof PluginDbError) throw new HttpError(error.status, error.message, error.code)
    throw error
  })
}

function num(v: string | null, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function authorFromConfig(settings: unknown): string {
  const name =
    settings && typeof settings === "object" && "author_name" in settings
      ? (settings as { author_name?: unknown }).author_name
      : undefined
  // The raw value is stored; the localized "member" fallback happens in the UI.
  return typeof name === "string" ? name.trim().slice(0, 120) : ""
}

// ── Server ─────────────────────────────────────────────────────────────────
export const app = definePluginServer({
  ui: {
    routes: ["/"],
    html: () => import("./index.html"),
  },

  routes: {
    "GET /api/me": async (ctx) =>
      guard(async () => {
        const cfg = await ctx.config.read<{ settings?: Record<string, unknown> }>()
        return Response.json({ author: authorFromConfig(cfg.settings) })
      }),

    "GET /api/projects": async (ctx) =>
      guard(async () => {
        await maybeSyncProjects(ctx.db)
        const includeArchived = ctx.url.searchParams.get("archived") === "1"
        return Response.json({ projects: await listProjects(ctx.db, includeArchived) })
      }),

    "POST /api/projects": async (ctx) =>
      guard(async () => {
        const input = parseProjectCreate(await ctx.json<Record<string, unknown>>())
        const row = await createProject(ctx.db, input)
        // An explicitly (re)created project is wanted again: un-dismiss it so
        // the sync keeps it in sync from now on.
        await clearDismissal(ctx.db, input.folder, input.name)
        ctx.hub.broadcast("data", { type: "changed", tables: ["projects"] })
        return Response.json({ id: row.id }, { status: 201 })
      }),

    "PATCH /api/projects/:id": async (ctx) =>
      guard(async () => {
        const patch = parseProjectPatch(await ctx.json<Record<string, unknown>>())
        if (!(await updateProject(ctx.db, ctx.params.id!, patch)))
          throw new HttpError(404, "unknown project", "not_found")
        if (patch.folder !== undefined || patch.name !== undefined) {
          const row = await ctx.db.get<{ folder: string; name: string }>("SELECT folder, name FROM projects WHERE id = ?", [
            ctx.params.id!,
          ])
          if (row) await clearDismissal(ctx.db, String(row.folder ?? ""), String(row.name ?? ""))
        }
        ctx.hub.broadcast("data", { type: "changed", tables: ["projects"] })
        return Response.json({ ok: true })
      }),

    "DELETE /api/projects/:id": async (ctx) =>
      guard(async () => {
        const force = ctx.url.searchParams.get("force") === "1"
        const result = await deleteProjectGuarded(ctx.db, ctx.params.id!, force)
        if (!result.ok) {
          throw new HttpError(409, `project still has ${result.notes} note(s) and ${result.todos} task(s); delete them first or pass ?force=1`, "not_empty")
        }
        ctx.hub.broadcast("data", { type: "changed", tables: ["projects", "notes", "todos"] })
        return Response.json({ ok: true })
      }),

    "GET /api/openbot-projects": async () =>
      guard(async () => Response.json({ projects: await fetchExternal() })),

    "POST /api/projects/import": async (ctx) =>
      guard(async () => {
        const result = await syncOpenbotProjects(ctx.db, await fetchExternal())
        lastSyncAt = Date.now()
        ctx.hub.broadcast("data", { type: "changed", tables: ["projects"] })
        return Response.json({
          ok: true,
          created: result.created,
          flagged: result.flagged,
          skipped: result.skipped,
          total: result.total,
          ignoredPersonal: result.ignoredPersonal,
        })
      }),

    "GET /api/notes": async (ctx) =>
      guard(async () => {
        const q = ctx.url.searchParams
        const projectId = q.get("project") ?? undefined
        if (projectId) await requireProject(ctx.db, projectId)
        const scope = q.get("scope")
        const notes = await listNotes(ctx.db, {
          projectId,
          threadId: q.get("thread") ?? (scope === "thread" ? (ctx.thread?.id ?? undefined) : undefined),
          general: scope === "general",
          q: q.get("q") ?? undefined,
          pinned: q.get("pinned") === "1",
          limit: num(q.get("limit"), 100),
        })
        return Response.json({ notes })
      }),

    "POST /api/notes": async (ctx) =>
      guard(async () => {
        const input = parseNoteCreate(await ctx.json<Record<string, unknown>>())
        await requireProject(ctx.db, input.projectId)
        const cfg = await ctx.config.read<{ settings?: Record<string, unknown> }>()
        const row = await createNote(ctx.db, input, authorFromConfig(cfg.settings))
        ctx.hub.broadcast("data", { type: "changed", tables: ["notes"] })
        return Response.json({ id: row.id }, { status: 201 })
      }),

    "PATCH /api/notes/:id": async (ctx) =>
      guard(async () => {
        const patch = parseNotePatch(await ctx.json<Record<string, unknown>>())
        if (patch.projectId) await requireProject(ctx.db, patch.projectId)
        if (!(await updateNote(ctx.db, ctx.params.id!, patch))) throw new HttpError(404, "unknown note", "not_found")
        ctx.hub.broadcast("data", { type: "changed", tables: ["notes"] })
        return Response.json({ ok: true })
      }),

    "DELETE /api/notes/:id": async (ctx) =>
      guard(async () => {
        if (!(await deleteNote(ctx.db, ctx.params.id!))) throw new HttpError(404, "unknown note", "not_found")
        ctx.hub.broadcast("data", { type: "changed", tables: ["notes"] })
        return Response.json({ ok: true })
      }),

    "GET /api/todos": async (ctx) =>
      guard(async () => {
        const q = ctx.url.searchParams
        const projectId = q.get("project") ?? undefined
        if (projectId) await requireProject(ctx.db, projectId)
        const todos = await listTodos(ctx.db, {
          projectId,
          status: q.get("status") ?? undefined,
          limit: num(q.get("limit"), 200),
        })
        return Response.json({ todos })
      }),

    "POST /api/todos": async (ctx) =>
      guard(async () => {
        const input = parseTodoCreate(await ctx.json<Record<string, unknown>>())
        await requireProject(ctx.db, input.projectId)
        const row = await createTodo(ctx.db, input)
        ctx.hub.broadcast("data", { type: "changed", tables: ["todos"] })
        return Response.json({ id: row.id }, { status: 201 })
      }),

    "PATCH /api/todos/:id": async (ctx) =>
      guard(async () => {
        const patch = parseTodoPatch(await ctx.json<Record<string, unknown>>())
        if (patch.projectId) await requireProject(ctx.db, patch.projectId)
        if (!(await updateTodo(ctx.db, ctx.params.id!, patch))) throw new HttpError(404, "unknown task", "not_found")
        ctx.hub.broadcast("data", { type: "changed", tables: ["todos"] })
        return Response.json({ ok: true })
      }),

    "DELETE /api/todos/:id": async (ctx) =>
      guard(async () => {
        if (!(await deleteTodo(ctx.db, ctx.params.id!))) throw new HttpError(404, "unknown task", "not_found")
        ctx.hub.broadcast("data", { type: "changed", tables: ["todos"] })
        return Response.json({ ok: true })
      }),
  },

  ws: {
    "/api/ws": {
      auth: "owner",
      maxPayloadLength: 16_384,
      open(ws, rt) {
        rt.hub.add("data", ws)
        ws.send(JSON.stringify({ type: "ready" }))
      },
      message(ws, message) {
        if (typeof message !== "string" || message.length > 16_384) {
          ws.close(1009, "message too large")
          return
        }
        // Clients are read-only on this socket; ignore anything they send.
      },
    },
  },

  actionBadges: {
    "note-fil": async (ctx) => {
      const threadId = ctx.thread?.id
      if (!threadId) return 0
      try {
        return await threadNoteCount(ctx.db, threadId)
      } catch {
        return 0
      }
    },
  },

  // Runs inside ob-sandbox during doctor / compat-test / framework sweeps.
  async selfTest(t) {
    const seenSql: string[] = []
    const seenStmts: { sql: string; params: unknown[] }[] = []
    let dismissedMock: { columns: string[]; rows: unknown[][] } = { columns: ["key"], rows: [] }
    // Hermetic by design: the dashboard project fetcher is stubbed so no
    // subprocess ever runs during self-test.
    setExternalFetcher(() => [])
    t.mockDb((route, body) => {
      const doc = body as { sql?: string; stmts?: { sql: string; params?: unknown[] }[]; params?: unknown[] }
      const sql = String(doc.sql ?? doc.stmts?.[0]?.sql ?? "")
      seenSql.push(sql)
      const paramsText = JSON.stringify(doc.params ?? doc.stmts?.[0]?.params ?? [])
      if (doc.stmts) for (const s of doc.stmts) seenStmts.push({ sql: String(s.sql), params: (s.params ?? []) as unknown[] })
      if (route === "query") {
        if (sql.includes("COUNT(*) AS n FROM notes")) return { columns: ["n"], rows: [[3]] }
        if (sql.includes("(SELECT COUNT(*) FROM notes WHERE project_id")) {
          return paramsText.includes("p-guard")
            ? { columns: ["notes", "todos"], rows: [[2, 1]] }
            : { columns: ["notes", "todos"], rows: [[0, 0]] }
        }
        if (sql.includes("SELECT p.id")) {
          return {
            columns: ["id", "name", "folder", "archived", "created_at", "noteCount", "openTodos"],
            rows: [["p1", "Site web", "/home/agent/workspace/site-web", 0, 1, 2, 1]],
          }
        }
        if (sql.includes("FROM dismissed")) return dismissedMock
        if (sql.includes("SELECT name, folder FROM projects")) {
          return { columns: ["name", "folder"], rows: [["Clinique", "/home/agent/workspace/shared/clinique"]] }
        }
        return { columns: ["id"], rows: [["n1"]] }
      }
      if (sql.startsWith("UPDATE notes")) {
        return { seq: 1, results: [{ changes: paramsText.includes("nope-unknown") ? 0 : 1, lastInsertRowid: 1 }] }
      }
      return { seq: 1, results: [{ changes: 1, lastInsertRowid: 1 }] }
    })
    const thread = { id: "ses_test", title: "Demo", persona: null, folder: null, project: null }
    await t.check("routes require owner auth", async () => {
      t.assertEqual((await t.fetch("/api/notes")).status, 401)
      t.assertEqual((await t.fetch("/api/notes", { auth: "page" })).status, 403)
      t.assertEqual((await t.fetch("/api/notes", { auth: "owner", thread })).status, 200)
    })
    await t.check("note create rejects empty input", async () => {
      const res = await t.fetch("/api/notes", {
        auth: "owner",
        method: "POST",
        body: JSON.stringify({ title: "", body: "" }),
      })
      t.assertEqual(res.status, 400)
    })
    await t.check("note create inserts with author stamp", async () => {
      const res = await t.fetch("/api/notes", {
        auth: "owner",
        method: "POST",
        body: JSON.stringify({ title: "Décision", body: "On garde X." }),
      })
      t.assertEqual(res.status, 201)
    })
    await t.check("thread-scoped list applies the thread filter", async () => {
      const res = await t.fetch("/api/notes?thread=ses_test", { auth: "owner", thread })
      t.assertEqual(res.status, 200)
      const data = (await res.json()) as { notes: { id: string }[] }
      t.assertEqual(data.notes[0]?.id, "n1")
      t.assert(seenSql.some((s) => s.includes("thread_id = ?")), "list query must filter by thread_id")
    })
    await t.check("unknown note id returns 404", async () => {
      const res = await t.fetch("/api/notes/nope-unknown", {
        auth: "owner",
        method: "PATCH",
        body: JSON.stringify({ pinned: 1 }),
      })
      t.assertEqual(res.status, 404)
    })
    await t.check("project delete is guarded then force succeeds", async () => {
      const guarded = await t.fetch("/api/projects/p-guard", { auth: "owner", method: "DELETE" })
      t.assertEqual(guarded.status, 409)
      const errBody = (await guarded.json()) as { code?: string }
      t.assertEqual(errBody.code, "not_empty")
      const forced = await t.fetch("/api/projects/p-guard?force=1", { auth: "owner", method: "DELETE" })
      t.assertEqual(forced.status, 200)
    })
    await t.check("projects list returns counts", async () => {
      const res = await t.fetch("/api/projects", { auth: "owner" })
      t.assertEqual(res.status, 200)
      const data = (await res.json()) as { projects: { id: string; noteCount: number }[] }
      t.assertEqual(data.projects[0]?.id, "p1")
    })
    await t.check("projects listing auto-imports dashboard projects", async () => {
      // Async stub on purpose: the production fetcher is async, so the sync
      // path must await it (a plain-array stub would hide a missing await).
      setExternalFetcher(async () => [
        { id: "ext-clinique", name: "Clinique", folder: "/home/agent/workspace/shared/clinique", shared: true },
      ])
      dismissedMock = { columns: ["key"], rows: [] }
      resetSyncThrottle()
      const before = seenSql.length
      const res = await t.fetch("/api/projects", { auth: "owner" })
      t.assertEqual(res.status, 200)
      const fresh = seenSql.slice(before)
      t.assert(fresh.some((s) => s.includes("SELECT key FROM dismissed")), "sync must consult dismissals first")
      t.assert(fresh.some((s) => s.includes("INSERT INTO projects")), "sync must insert unknown dashboard projects")
    })
    await t.check("auto-sync skips dismissed dashboard projects", async () => {
      dismissedMock = { columns: ["key"], rows: [["/home/agent/workspace/shared/clinique"]] }
      resetSyncThrottle()
      const before = seenSql.length
      const res = await t.fetch("/api/projects", { auth: "owner" })
      t.assertEqual(res.status, 200)
      t.assert(
        !seenSql.slice(before).some((s) => s.includes("INSERT INTO projects")),
        "dismissed folders must never be re-imported",
      )
    })
    await t.check("auto-sync ignores personal dashboard projects", async () => {
      setExternalFetcher(async () => [
        { id: "local-z", name: "Perso", folder: "/home/agent/workspace/perso", shared: false },
      ])
      dismissedMock = { columns: ["key"], rows: [] }
      resetSyncThrottle()
      const before = seenSql.length
      const res = await t.fetch("/api/projects", { auth: "owner" })
      t.assertEqual(res.status, 200)
      t.assert(
        !seenSql.slice(before).some((s) => s.includes("INSERT INTO projects")),
        "personal projects must never auto-import",
      )
    })
    await t.check("project delete records a dismissal", async () => {
      seenStmts.length = 0
      const res = await t.fetch("/api/projects/p-del", { auth: "owner", method: "DELETE" })
      t.assertEqual(res.status, 200)
      const recorded = JSON.stringify(seenStmts)
      t.assert(recorded.includes("INSERT OR REPLACE INTO dismissed"), "delete must record the dismissal")
      t.assert(recorded.includes("/home/agent/workspace/shared/clinique"), "dismissal key must be the project folder")
    })
    await t.check("project create clears a matching dismissal", async () => {
      const before = seenSql.length
      const res = await t.fetch("/api/projects", {
        auth: "owner",
        method: "POST",
        body: JSON.stringify({ name: "Clinique", folder: "/home/agent/workspace/shared/clinique" }),
      })
      t.assertEqual(res.status, 201)
      t.assert(seenSql.slice(before).some((s) => s.includes("DELETE FROM dismissed")), "recreate must clear the dismissal")
    })
    await t.check("thread badge counts notes", async () => {
      const res = await t.fetch("/api/action-badge?action=note-fil", { auth: "owner", thread })
      t.assertEqual(res.status, 200)
      const data = (await res.json()) as { count: number }
      t.assertEqual(data.count, 3)
    })
  },
})

if (import.meta.main) {
  await servePlugin(app)
}
