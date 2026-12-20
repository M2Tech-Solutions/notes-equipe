#!/usr/bin/env bun
// ob-plugin-notes-equipe-notes — shared team notes CLI (plugin notes-equipe).
// Prints exactly one compact JSON line on stdout; diagnostics go to stderr.
// The owner token is read in-process and never printed.

const PLUGIN = "notes-equipe"
const HELP = `ob-plugin-notes-equipe-notes — notes partagées d'équipe (texte libre)

Sortie : une ligne JSON ({ok:true,...} ou {error:"..."}).

Verbes :
  projets [--partagees|--locales]                liste les projets (+ compteurs; partagés d'abord; importe automatiquement les projets open-bot partagés)
  projet-add --nom "..." [--dossier /chemin]     crée un projet lié à un dossier
  projet-import                                  resynchronise les projets open-bot partagés maintenant (sans doublon; ne réimporte pas les projets supprimés)
  projet-rename <id> [--nom ...] [--dossier ...] renomme / relie un projet
  projet-archive <id> on|off                     archive (masque) un projet
  projet-delete <id> [--force]                   supprime (refuse si contenu, sauf --force; un projet supprimé n'est jamais réimporté)
  list [--projet <id>] [--fil <id>] [--general] [--q texte] [--epinglees] [--limite N]
  add --titre "..." [--contenu "..."] [--projet <id>] [--fil <id>]
      [--fichier fichier.md] ; contenu "-" = stdin
  edit <id> [--titre ...] [--contenu ...] [--projet <id>|"" ]
  pin <id> on|off
  delete <id>

Exemples :
  ob-plugin-notes-equipe-notes projets
  ob-plugin-notes-equipe-notes add --titre "Décision" --contenu "On garde **X**." --projet <id>
  ob-plugin-notes-equipe-notes add --titre "CR du fil" --contenu "-" --fil ses_xxx < cr.md
  ob-plugin-notes-equipe-notes list --q "décision"
`

function out(obj: Record<string, unknown>, code = 0): never {
  console.log(JSON.stringify(obj))
  if (code !== 0) process.exitCode = code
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
  // Wake the (lazy) page server, then fetch the owner credentials in-process.
  runCli(["ob-plugin", "page", PLUGIN], 30_000)
  let info: ServerInfo | null = null
  let woke = false
  for (let attempt = 0; attempt < 12; attempt++) {
    const raw = runCli(["ob-plugin", "owner-token", PLUGIN])
    try {
      const parsed = JSON.parse(raw) as { base?: string; port?: number; header?: string; ownerToken?: string }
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
        flags[key] = "1" // boolean flag (--force, --general)
        continue
      }
      flags[key] = value
      i++
    } else pos.push(a)
  }
  return { pos, flags }
}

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
  case "projets": {
    const data = await api<{ projects: { shared?: number }[] }>(info, "/api/projects?archived=1")
    let projets = data.projects
    if (flags.partagees !== undefined) projets = projets.filter((p) => p.shared === 1)
    if (flags.locales !== undefined) projets = projets.filter((p) => p.shared !== 1)
    out({ ok: true, projets })
  }
  case "projet-import": {
    const data = await api<{ created: number; skipped?: number; ignoredPersonal?: number; total: number }>(info, "/api/projects/import", {
      method: "POST",
      body: "{}",
    })
    out({ ok: true, created: data.created, total: data.total, skipped: data.skipped ?? 0, ignoredPersonal: data.ignoredPersonal ?? 0 })
  }
  case "projet-add": {
    if (!flags.nom) fail("--nom est requis — voyez --help")
    const created = await api<{ id: string }>(info, "/api/projects", {
      method: "POST",
      body: JSON.stringify({ name: flags.nom, folder: flags.dossier ?? "" }),
    })
    out({ ok: true, id: created.id })
  }
  case "projet-rename": {
    const id = pos[1]
    if (!id) fail("id requis : projet-rename <id> — voyez --help")
    if (!flags.nom && !flags.dossier) fail("fournissez --nom et/ou --dossier")
    const patch: Record<string, string> = {}
    if (flags.nom !== undefined) patch.name = flags.nom
    if (flags.dossier !== undefined) patch.folder = flags.dossier
    await api(info, `/api/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) })
    out({ ok: true })
  }
  case "projet-archive": {
    const id = pos[1]
    const state = pos[2]
    if (!id || (state !== "on" && state !== "off")) fail("usage : projet-archive <id> on|off")
    await api(info, `/api/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ archived: state === "on" ? 1 : 0 }) })
    out({ ok: true })
  }
  case "projet-delete": {
    const id = pos[1]
    if (!id) fail("id requis : projet-delete <id>")
    await api(info, `/api/projects/${encodeURIComponent(id)}${flags.force !== undefined ? "?force=1" : ""}`, { method: "DELETE" })
    out({ ok: true })
  }
  case "list": {
    const q = new URLSearchParams()
    if (flags.projet !== undefined) q.set("project", flags.projet)
    const fil = flags.fil ?? flags.thread
    if (fil !== undefined) q.set("thread", fil)
    if (flags.general !== undefined) q.set("scope", "general")
    if (flags.q !== undefined) q.set("q", flags.q)
    if (flags.epinglees !== undefined) q.set("pinned", "1")
    const max = Math.min(Math.max(Number(flags.limite ?? "50") || 50, 1), 200)
    q.set("limit", String(max))
    const data = await api<{ notes: unknown[] }>(info, `/api/notes?${q.toString()}`)
    const truncated = data.notes.length >= max
    out({ ok: true, notes: data.notes, ...(truncated ? { truncated: true } : {}) })
  }
  case "add": {
    let content = flags.contenu
    if (content === undefined && flags.fichier !== undefined) {
      try {
        content = await Bun.file(flags.fichier).text()
      } catch {
        fail(`fichier illisible ou introuvable : ${flags.fichier}`)
      }
    }
    if (content === "-" ) content = await new Response(Bun.stdin.stream()).text()
    if (!flags.titre && !content) fail("--titre et/ou --contenu requis — voyez --help")
    const created = await api<{ id: string }>(info, "/api/notes", {
      method: "POST",
      body: JSON.stringify({ title: flags.titre ?? "", body: content ?? "", projectId: flags.projet ?? "", threadId: flags.fil ?? flags.thread ?? "" }),
    })
    out({ ok: true, id: created.id })
  }
  case "edit": {
    const id = pos[1]
    if (!id) fail("id requis : edit <id> — voyez --help")
    let content = flags.contenu
    if (content === "-") content = await new Response(Bun.stdin.stream()).text()
    const patch: Record<string, unknown> = {}
    if (flags.titre !== undefined) patch.title = flags.titre
    if (content !== undefined) patch.body = content
    if (flags.projet !== undefined) patch.projectId = flags.projet
    if (!Object.keys(patch).length) fail("fournissez --titre, --contenu et/ou --projet")
    await api(info, `/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) })
    out({ ok: true })
  }
  case "pin": {
    const id = pos[1]
    const state = pos[2]
    if (!id || (state !== "on" && state !== "off")) fail("usage : pin <id> on|off")
    await api(info, `/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ pinned: state === "on" ? 1 : 0 }) })
    out({ ok: true })
  }
  case "delete": {
    const id = pos[1]
    if (!id) fail("id requis : delete <id>")
    await api(info, `/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" })
    out({ ok: true })
  }
  default:
    fail(`verbe inconnu « ${verb} » — voyez --help`)
}
