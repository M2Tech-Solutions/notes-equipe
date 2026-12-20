#!/usr/bin/env bun
// ob-plugin-notes-equipe-todos — team TODO tasks CLI (plugin notes-equipe).
// Prints exactly one compact JSON line on stdout; diagnostics go to stderr.
// The owner token is read in-process and never printed.

const PLUGIN = "notes-equipe"
const HELP = `ob-plugin-notes-equipe-todos — tâches (TODO) d'équipe par projet

Sortie : une ligne JSON ({ok:true,...} ou {error:"..."}).
Statuts : todo (à faire) | doing (en cours) | done (fait).

Verbes :
  list [--projet <id>] [--statut todo|doing|done] [--limite N]
  add --titre "..." [--projet <id>] [--responsable "Alex"] [--echeance 2026-01-31]
  set <id> [--statut todo|doing|done] [--titre ...] [--responsable ...]
       [--echeance YYYY-MM-DD|none] [--projet <id>]
  delete <id>

Exemples :
  ob-plugin-notes-equipe-todos list --projet <id>
  ob-plugin-notes-equipe-todos add --titre "Corriger le formulaire" --projet <id> --responsable "Alex" --echeance 2026-02-15
  ob-plugin-notes-equipe-todos set <id> --statut done
`

function out(obj: Record<string, unknown>, code = 0): never {
  console.log(JSON.stringify(obj))
  process.exit(code)
}

function fail(error: string, code = 1): never {
  out({ ok: false, error }, code)
}

function runCli(args: string[], timeoutMs = 15_000): string {
  try {
    // Bounded so a hung helper CLI can never hang the agent command.
    const p = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe", timeout: timeoutMs })
    return p.stdout.toString()
  } catch {
    return ""
  }
}

type ServerInfo = { base: string; header: string; token: string }

async function serverInfo(): Promise<ServerInfo> {
  runCli(["ob-plugin", "page", PLUGIN], 30_000)
  let info: ServerInfo | null = null
  let woke = false
  for (let attempt = 0; attempt < 12; attempt++) {
    const raw = runCli(["ob-plugin", "owner-token", PLUGIN])
    try {
      const parsed = JSON.parse(raw) as { base?: string; header?: string; ownerToken?: string }
      if (parsed.base && parsed.header && parsed.ownerToken) {
        info = { base: parsed.base, header: parsed.header, token: parsed.ownerToken }
        break
      }
    } catch {
      // retry below
    }
    // No port yet (cold desktop, fresh enable): start the lazy server once.
    if (!woke && attempt >= 1) {
      runCli(["ob-plugin", "restart", PLUGIN], 30_000)
      woke = true
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  if (!info) return fail("serveur indisponible — réessayez dans quelques secondes")
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${info.base}/healthz`)
      if (res.ok) return info
    } catch {
      // cold start; retry below
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return info
}

async function api<T>(info: ServerInfo, path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${info.base}${path}`, {
      ...init,
      headers: { [info.header]: info.token, "content-type": "application/json", ...(init?.headers ?? {}) },
    })
  } catch (error) {
    fail(`serveur injoignable (${error instanceof Error ? error.message : "réseau"}) — réessayez dans quelques secondes`)
  }
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
        ? (body as { error: string }).error
        : `erreur HTTP ${res.status}`
    fail(`${message} (${res.status})`)
  }
  return body as T
}

function parseArgs(argv: string[]): { pos: string[]; flags: Record<string, string> } {
  const pos: string[] = []
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a.startsWith("--")) {
      const eq = a.indexOf("=")
      if (eq > 2) {
        flags[a.slice(2, eq)] = a.slice(eq + 1)
        continue
      }
      const key = a.slice(2)
      const value = argv[i + 1]
      if (value === undefined || value.startsWith("--")) {
        flags[key] = "1" // boolean flag
        continue
      }
      flags[key] = value
      i++
    } else pos.push(a)
  }
  return { pos, flags }
}

const STATUSES = new Set(["todo", "doing", "done"])

const { pos, flags } = parseArgs(process.argv.slice(2))
if (flags.help !== undefined || flags.h !== undefined) {
  process.stdout.write(HELP)
  process.exit(0)
}
const verb = pos[0]
if (!verb) {
  process.stdout.write(HELP)
  process.exit(1)
}

const info = await serverInfo()

switch (verb) {
  case "list": {
    const q = new URLSearchParams()
    if (flags.projet !== undefined) q.set("project", flags.projet)
    if (flags.statut !== undefined) q.set("status", flags.statut)
    const max = Math.min(Math.max(Number(flags.limite ?? "100") || 100, 1), 500)
    q.set("limit", String(max))
    const data = await api<{ todos: unknown[] }>(info, `/api/todos?${q.toString()}`)
    const truncated = data.todos.length >= max
    out({ ok: true, todos: data.todos, ...(truncated ? { truncated: true } : {}) })
  }
  case "add": {
    if (!flags.titre) fail("--titre est requis — voyez --help")
    if (flags.statut !== undefined && !STATUSES.has(flags.statut)) fail("--statut doit valoir todo, doing ou done")
    const created = await api<{ id: string }>(info, "/api/todos", {
      method: "POST",
      body: JSON.stringify({
        title: flags.titre,
        projectId: flags.projet ?? "",
        assignee: flags.responsable ?? "",
        due: flags.echeance ?? "",
        status: flags.statut ?? "todo",
      }),
    })
    out({ ok: true, id: created.id })
  }
  case "set": {
    const id = pos[1]
    if (!id) fail("id requis : set <id> — voyez --help")
    if (flags.statut !== undefined && !STATUSES.has(flags.statut)) fail("--statut doit valoir todo, doing ou done")
    const patch: Record<string, unknown> = {}
    if (flags.statut !== undefined) patch.status = flags.statut
    if (flags.titre !== undefined) patch.title = flags.titre
    if (flags.responsable !== undefined) patch.assignee = flags.responsable
    if (flags.echeance !== undefined) patch.due = flags.echeance === "none" ? "" : flags.echeance
    if (flags.projet !== undefined) patch.projectId = flags.projet
    if (!Object.keys(patch).length) fail("fournissez au moins une option (--statut, --titre, ...)")
    await api(info, `/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) })
    out({ ok: true })
  }
  case "delete": {
    const id = pos[1]
    if (!id) fail("id requis : delete <id>")
    await api(info, `/api/todos/${encodeURIComponent(id)}`, { method: "DELETE" })
    out({ ok: true })
  }
  default:
    fail(`verbe inconnu « ${verb} » — voyez --help`)
}
